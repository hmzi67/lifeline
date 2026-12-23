import { randomUUID } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import path from 'node:path';
import type { Prisma } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { ApplicantEmail, sendApplicantEmail, sendNewApplicationEmail } from '../services/emailService.js';
import { cursorArgs, cursorPage } from '../utils/pagination.js';
import { APPLICATION_STATUSES, applicationUpdateBody, cleanText, FormField, jobCreateBody, jobUpdateBody } from '../validators/careerSchemas.js';

/**
 * Careers: the public job list and application form, and their admin side. Admin bodies are
 * already checked by validateBody; applications are checked here, against the job's own form.
 */

type FieldError = { field: string; message: string };

const errorCode = (error: unknown) => (error as { code?: string } | null)?.code;

const notFound = (res: Response, what: string) => res.status(404).json({ success: false, message: `${what} not found` });

/** For router.param: Postgres errors on a NUL (%00 in a URL), and no id or slug has one. */
export const rejectNul = (_req: Request, res: Response, next: NextFunction, value: string) =>
  value.includes('\0') ? notFound(res, 'Page') : next();

const serverError = (res: Response, name: string, error: unknown, message: string) => {
  console.error(`${name} error:`, error);
  return res.status(500).json({ success: false, message });
};

// ---- Public ----

/** The only jobs the public can see or apply to. */
const openJobs = () =>
  ({ status: 'published', OR: [{ closesAt: null }, { closesAt: { gt: new Date() } }] }) satisfies Prisma.JobPostingWhereInput;

const publicSummary = {
  id: true,
  title: true,
  slug: true,
  department: true,
  location: true,
  employmentType: true,
  summary: true,
  closesAt: true,
  createdAt: true,
} as const;

export const listOpenJobs = async (_req: Request, res: Response) => {
  try {
    const jobs = await prisma.jobPosting.findMany({ where: openJobs(), orderBy: { createdAt: 'desc' }, select: publicSummary });
    return res.json({ success: true, data: jobs });
  } catch (error) {
    return serverError(res, 'listOpenJobs', error, 'Could not load jobs');
  }
};

export const getOpenJob = async (req: Request, res: Response) => {
  try {
    const job = await prisma.jobPosting.findFirst({
      where: { slug: req.params.slug, ...openJobs() },
      select: { ...publicSummary, description: true, resumeMode: true, formFields: true },
    });
    if (!job) return notFound(res, 'Job');
    return res.json({ success: true, data: job });
  } catch (error) {
    return serverError(res, 'getOpenJob', error, 'Could not load the job');
  }
};

const COUNTING = ['01234567890123456789', '98765432109876543210'];
/** 8 to 15 digits that are not all the same or just counting (1234567890). */
const isPhone = (value: string) => {
  if (!value) return true;
  const digits = value.replace(/\D/g, '');
  return value.length <= 40 && /^\+?[\d\s().-]+$/.test(value) && digits.length >= 8 && digits.length <= 15 && !/^(\d)\1+$/.test(digits)
    && !COUNTING.some((run) => run.includes(digits));
};

const applicantSchema = z.object({
  // Any script and single names are fine; digits, links and "aaaa" are not.
  fullName: z.string('Full name is required').transform((value) => cleanText(value).replace(/\s+/g, ' '))
    .pipe(z.string().min(1, 'Full name is required').max(150, 'Full name must be at most 150 characters')
      .refine((name) => !name || (/^(?:[\p{L}\p{M} .,'’‘()-]|\u200c|\u200d)+$/u.test(name) && /\p{L}.*\p{L}/u.test(name) && !/(\p{L})\1{3}/iu.test(name)), 'Enter your real full name, using letters only')),
  email: z.string('Email is required').transform(cleanText)
    .pipe(z.string().toLowerCase().max(255, 'Email must be at most 255 characters').email('Enter a valid email address')),
  phone: z.string('Phone number is not valid').transform(cleanText)
    .pipe(z.string().refine(isPhone, 'Enter a real phone number, like +92 300 1234567')).optional(),
  confirmed: z.literal('true', 'Please confirm that your details are correct'),
});

/** False only when the domain does not exist: a slow or broken lookup must not turn an applicant away. */
const emailDomainExists = async (email: string) => {
  try {
    await new Resolver({ timeout: 2000, tries: 1 }).resolveMx(email.slice(email.lastIndexOf('@') + 1));
    return true;
  } catch (error) {
    return errorCode(error) !== 'ENOTFOUND';
  }
};

/** The `answers` JSON object, or null when it is not one. */
const parseAnswers = (raw: unknown): Record<string, unknown> | null => {
  if (raw === undefined || raw === '') return {};
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const isWebUrl = (value: string) => {
  try {
    const { protocol, hostname, username, password } = new URL(value);
    return ['http:', 'https:'].includes(protocol) && /[^.]\.[^.]/.test(hostname) && !username && !password;
  } catch {
    return false;
  }
};

/** Everything that shows an answer escapes it; this keeps scripts and spam out of the data as well. */
const HTML_TAG = /<[/!?]?[a-z]/i;
const LINK = /https?:|www\./i;

const MAX_ANSWER_LENGTH: Partial<Record<FormField['type'], number>> = { long_text: 5000, url: 2000 };

/** What is wrong with a non-blank answer, or null when it fits its question. */
const answerProblem = (field: FormField, value: unknown): string | null => {
  const options = field.options ?? [];
  if (field.type === 'multi_select') {
    const valid = Array.isArray(value) && new Set(value).size === value.length && value.every((option) => options.includes(option));
    return valid ? null : 'Pick from the listed options';
  }
  if (typeof value !== 'string') return 'This answer is not valid';
  const maxLength = MAX_ANSWER_LENGTH[field.type] ?? 500;
  if (value.length > maxLength) return `Use at most ${maxLength} characters`;
  switch (field.type) {
    case 'number': {
      if (!/^-?\d{1,15}(\.\d{1,10})?$/.test(value)) return 'Enter a number, using digits only';
      const { min = 0, max } = field;
      if (Number(value) >= min && (max === undefined || Number(value) <= max)) return null;
      return max === undefined ? `Enter ${min} or more` : `Enter a number from ${min} to ${max}`;
    }
    case 'url':
      return isWebUrl(value) ? null : 'Enter a link that starts with http:// or https://';
    case 'date':
      return z.iso.date().safeParse(value).success && value >= '1900' && value < '2101' ? null : 'Enter a valid date';
    case 'select':
      return options.includes(value) ? null : 'Pick one of the listed options';
    case 'yes_no':
      return ['yes', 'no'].includes(value) ? null : 'Answer yes or no';
    default:
      if (HTML_TAG.test(value)) return 'Use plain text only, without HTML code';
      if (field.type === 'short_text' && LINK.test(value)) return 'Links are not allowed here';
      return /[\p{L}\p{N}]/u.test(value) && !/^(\p{L})\1{3,}$/iu.test(value) ? null : 'Please write a real answer';
  }
};

/** Checks the answers against the job's current form and keeps each with its question as asked. */
const readAnswers = (fields: FormField[], given: Record<string, unknown>) => {
  const answers: { id: string; label: string; type: string; value: string | string[] }[] = [];
  const errors: FieldError[] = [];
  for (const field of fields) {
    // Not asked on the page. A question that was itself skipped has no answer here, so whatever hangs on it is skipped too.
    const { showIf } = field;
    if (showIf && !answers.some(({ id, value }) => id === showIf.id && value === showIf.value)) continue;
    // hasOwn: a question id may be "constructor" or another key every object inherits.
    let value = Object.hasOwn(given, field.id) ? given[field.id] : undefined;
    if (field.type === 'number' && typeof value === 'number') value = String(value);
    if (typeof value === 'string') value = cleanText(value);
    if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) {
      if (field.required) errors.push({ field: `answers.${field.id}`, message: 'This question is required' });
      continue;
    }
    const problem = answerProblem(field, value);
    if (problem) errors.push({ field: `answers.${field.id}`, message: problem });
    // `href`, not the typed text: "https:evil" passes the check but would be a relative link in the admin panel.
    else answers.push({ id: field.id, label: field.label, type: field.type, value: field.type === 'url' ? new URL(value as string).href : (value as string | string[]) });
  }
  return { answers, errors };
};

/** `contains`: what tells a Word file from any other zip or old Office file. */
const RESUME_TYPES: Record<string, { mimeType: string; signature: Buffer; contains?: Buffer }> = {
  '.pdf': { mimeType: 'application/pdf', signature: Buffer.from('%PDF-') },
  '.doc': { mimeType: 'application/msword', signature: Buffer.from('d0cf11e0a1b11ae1', 'hex'), contains: Buffer.from('WordDocument', 'utf16le') },
  '.docx': {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    signature: Buffer.from('PK\x03\x04', 'latin1'),
    contains: Buffer.from('word/'),
  },
};

/** The CV as it is stored, or null when it is not really a PDF or Word file. */
const readResume = (file: Express.Multer.File) => {
  // multer decodes file names as latin1; browsers send UTF-8. win32: cuts both / and \ paths.
  const name = path.win32.basename(Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/\p{C}/gu, '').trim());
  const extension = path.extname(name);
  const type = Object.hasOwn(RESUME_TYPES, extension.toLowerCase()) ? RESUME_TYPES[extension.toLowerCase()] : null;
  if (!type || !file.buffer.subarray(0, type.signature.length).equals(type.signature)) return null;
  if (type.contains && !file.buffer.includes(type.contains)) return null;
  // A .docx never holds macros: this is a renamed .docm.
  if (file.buffer.includes('vbaProject.bin')) return null;
  const stem = [...path.basename(name, extension)].slice(0, 255 - extension.length).join('');
  return { fileName: `${stem}${extension}`, mimeType: type.mimeType, size: file.size, data: file.buffer };
};

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PER_EMAIL_PER_DAY = 10;

// A flood of applications must not use up the mail quota that password resets need.
// shortcut: counted in this process, move to a shared store once the API runs as several.
const hourlyLimit = (max: number) => {
  let times: number[] = [];
  return () => {
    const now = Date.now();
    times = times.filter((time) => now - time < DAY_MS / 24);
    return times.length < max && times.push(now) > 0;
  };
};
const mayAlertCompany = hourlyLimit(30);
// Higher: the company sees every application in the panel, the applicant has only this email.
const mayConfirm = hourlyLimit(100);

const logEmailFailure = (what: string) => (error: any) => console.error(`${what} email failed:`, errorCode(error) ?? error?.message);

/** Tells the company and the applicant about a new application. Never waited for: the application is already saved. */
const announceApplication = (applicant: ApplicantEmail) => {
  if (mayAlertCompany()) sendNewApplicationEmail(applicant.jobTitle, applicant.fullName).catch(logEmailFailure('New application'));
  if (mayConfirm()) sendApplicantEmail('received', applicant).catch(logEmailFailure('Application received'));
  else console.error('Application received email skipped: over the hourly limit');
};

export const applyToJob = async (req: Request, res: Response) => {
  try {
    const job = await prisma.jobPosting.findFirst({
      where: { slug: req.params.slug, ...openJobs() },
      select: { id: true, title: true, resumeMode: true, formFields: true },
    });
    if (!job) return res.status(404).json({ success: false, message: 'This job is no longer open' });

    const body = req.body ?? {};
    // Hidden on the page, so only a bot fills it. Told openly, in case a browser filled it for a real person.
    if (body.leaveBlank) return res.status(400).json({ success: false, message: 'Your application looked automated. Reload the page and try again.' });

    const errors: FieldError[] = [];
    const applicant = applicantSchema.safeParse(body);
    if (!applicant.success) errors.push(...applicant.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })));

    const given = parseAnswers(body.answers);
    const { answers, errors: answerErrors } = given
      ? readAnswers(job.formFields as unknown as FormField[], given)
      : { answers: [], errors: [{ field: 'answers', message: 'The answers could not be read' }] };
    errors.push(...answerErrors);

    const file = job.resumeMode === 'hidden' ? undefined : req.file;
    const resume = file && readResume(file);
    if (file && !resume) errors.push({ field: 'resume', message: 'Upload your CV as a PDF or Word file (.pdf, .doc, .docx)' });
    if (!file && job.resumeMode === 'required') errors.push({ field: 'resume', message: 'Your CV is required' });

    if (!applicant.success || errors.length) {
      return res.status(400).json({ success: false, message: 'Please check the form and try again', errors });
    }

    const { fullName, email, phone } = applicant.data;
    if (!(await emailDomainExists(email))) {
      return res.status(400).json({
        success: false,
        message: 'Please check the form and try again',
        errors: [{ field: 'email', message: 'This email address does not exist. Check the part after the @.' }],
      });
    }
    const recent = await prisma.jobApplication.count({ where: { email, createdAt: { gt: new Date(Date.now() - DAY_MS) } } });
    if (recent >= MAX_PER_EMAIL_PER_DAY) {
      return res.status(429).json({ success: false, message: 'Too many applications from this email address today. Please try again tomorrow.' });
    }
    // Answered by the timeout during the lookups above: saving now would make the retry a duplicate.
    if (res.headersSent) return;

    await prisma.jobApplication.create({
      data: { jobId: job.id, fullName, email, phone: phone || null, answers, ...(resume ? { resume: { create: resume } } : {}) },
      select: { id: true },
    });
    announceApplication({ email, fullName, jobTitle: job.title, hasResume: Boolean(resume) });
    // The global timeout answered during a slow save. Keep the row: a retry may already have been told it exists.
    if (res.headersSent) return;
    return res.status(201).json({ success: true, message: 'Your application has been sent' });
  } catch (error) {
    if (res.headersSent) return console.error('applyToJob error after the timeout:', error);
    if (errorCode(error) === 'P2002') {
      return res.status(409).json({ success: false, message: 'You have already applied for this job with this email address' });
    }
    // The job was deleted while the form was being sent.
    if (errorCode(error) === 'P2003') return res.status(404).json({ success: false, message: 'This job is no longer open' });
    return serverError(res, 'applyToJob', error, 'Could not send your application');
  }
};

// ---- Admin ----

export const listJobs = async (_req: Request, res: Response) => {
  try {
    const [jobs, groups] = await Promise.all([
      prisma.jobPosting.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.jobApplication.groupBy({ by: ['jobId', 'status'], _count: { _all: true } }),
    ]);
    const data = jobs.map((job) => {
      const own = groups.filter((group) => group.jobId === job.id);
      return {
        ...job,
        applicationCount: own.reduce((sum, group) => sum + group._count._all, 0),
        newCount: own.find((group) => group.status === 'new')?._count._all ?? 0,
      };
    });
    return res.json({ success: true, data });
  } catch (error) {
    return serverError(res, 'listJobs', error, 'Could not load jobs');
  }
};

export const getJob = async (req: Request, res: Response) => {
  try {
    const job = await prisma.jobPosting.findUnique({ where: { id: req.params.id } });
    if (!job) return notFound(res, 'Job');
    return res.json({ success: true, data: job });
  } catch (error) {
    return serverError(res, 'getJob', error, 'Could not load the job');
  }
};

/** "Senior Café Chef" -> "senior-cafe-chef"; "job" for a title with no Latin letters or digits. */
const slugify = (title: string) =>
  title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 160).replace(/^-|-$/g, '') || 'job';

const SLUG_ATTEMPTS = 5;

export const createJob = async (req: Request, res: Response) => {
  const { closesAt, ...rest } = req.body as z.infer<typeof jobCreateBody>;
  const base = slugify(rest.title);
  try {
    for (let attempt = 1; ; attempt++) {
      const slug = attempt === 1 ? base : `${base}-${randomUUID().slice(0, 8)}`;
      try {
        const job = await prisma.jobPosting.create({ data: { ...rest, slug, closesAt: closesAt && new Date(closesAt) } });
        return res.status(201).json({ success: true, data: job });
      } catch (error) {
        if (errorCode(error) !== 'P2002' || attempt === SLUG_ATTEMPTS) throw error;
      }
    }
  } catch (error) {
    return serverError(res, 'createJob', error, 'Could not create the job');
  }
};

/** The slug stays as it was made, so links to the job keep working after a new title. */
export const updateJob = async (req: Request, res: Response) => {
  const { closesAt, ...rest } = req.body as z.infer<typeof jobUpdateBody>;
  try {
    const job = await prisma.jobPosting.update({
      where: { id: req.params.id },
      data: { ...rest, closesAt: closesAt && new Date(closesAt) },
    });
    return res.json({ success: true, data: job });
  } catch (error) {
    if (errorCode(error) === 'P2025') return notFound(res, 'Job');
    return serverError(res, 'updateJob', error, 'Could not update the job');
  }
};

export const deleteJob = async (req: Request, res: Response) => {
  const hasApplications = () =>
    res.status(409).json({ success: false, message: 'People have applied for this job. Close it instead of deleting it.' });
  try {
    const job = await prisma.jobPosting.findUnique({
      where: { id: req.params.id },
      select: { id: true, _count: { select: { applications: true } } },
    });
    if (!job) return notFound(res, 'Job');
    if (job._count.applications > 0) return hasApplications();
    await prisma.jobPosting.delete({ where: { id: job.id } });
    return res.json({ success: true, message: 'Job deleted' });
  } catch (error) {
    // Someone applied after the count.
    if (errorCode(error) === 'P2003') return hasApplications();
    if (errorCode(error) === 'P2025') return notFound(res, 'Job');
    return serverError(res, 'deleteJob', error, 'Could not delete the job');
  }
};

/** Everything but the CV's bytes, which only downloadResume loads. */
const applicationFields = {
  id: true,
  jobId: true,
  job: { select: { title: true } },
  fullName: true,
  email: true,
  phone: true,
  answers: true,
  status: true,
  createdAt: true,
  resume: { select: { fileName: true, mimeType: true, size: true } },
} as const;

/** One job's applications, or everyone's when the route has no :id. */
export const listApplications = async (req: Request, res: Response) => {
  const status = z.enum(APPLICATION_STATUSES).optional().safeParse(req.query.status || undefined);
  if (!status.success) return res.status(400).json({ success: false, message: 'Unknown application status' });
  try {
    const { id } = req.params;
    if (id && !(await prisma.jobPosting.findUnique({ where: { id }, select: { id: true } }))) return notFound(res, 'Job');
    const rows = await prisma.jobApplication.findMany({
      where: { jobId: id, status: status.data },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: applicationFields,
      ...cursorArgs(req.query),
    });
    const { items, nextCursor } = cursorPage(rows, req.query);
    return res.json({ success: true, data: items, nextCursor });
  } catch (error) {
    return serverError(res, 'listApplications', error, 'Could not load applications');
  }
};

/** Quoted for CSV. The leading ' stops a spreadsheet running an answer as a formula, or changing a phone number (03…, 923…). */
const csvCell = (value: string) => `"${(/^([=+\-@\t\r]|0\d|\d{12,}$)/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;

const exportQuery = z.object({
  jobId: z.string().regex(/^[\w-]{1,64}$/).optional(),
  status: z.enum(APPLICATION_STATUSES).optional(),
});

const pkTime = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Karachi', dateStyle: 'short', timeStyle: 'short' });

/** The applications as a spreadsheet (CSV), with one column for each question. */
export const exportApplications = async (req: Request, res: Response) => {
  const query = exportQuery.safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: 'Unknown job or application status' });
  try {
    // shortcut: every row at once, page through them once there are tens of thousands.
    const rows = await prisma.jobApplication.findMany({
      where: query.data,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: applicationFields,
    });
    const answers = rows.map((row) => {
      const byLabel = new Map<string, string>();
      for (const { label, value } of row.answers as { label: string; value: string | string[] }[]) {
        const text = Array.isArray(value) ? value.join('; ') : String(value);
        byLabel.set(label, byLabel.has(label) ? `${byLabel.get(label)}; ${text}` : text);
      }
      return byLabel;
    });
    const labels = [...new Set(answers.flatMap((byLabel) => [...byLabel.keys()]))];
    const lines = [
      ['Job', 'Name', 'Email', 'Phone', 'Status', 'Applied (PKT)', 'CV file', ...labels],
      ...rows.map((row, i) => [
        row.job.title, row.fullName, row.email, row.phone ?? '', row.status === 'hired' ? 'selected' : row.status, pkTime.format(row.createdAt), row.resume?.fileName ?? '',
        ...labels.map((label) => answers[i].get(label) ?? ''),
      ]),
    ];
    res.attachment('job-applications.csv');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    // The byte order mark makes Excel read it as UTF-8.
    return res.send(`\uFEFF${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`);
  } catch (error) {
    return serverError(res, 'exportApplications', error, 'Could not download the applications');
  }
};

export const updateApplication = async (req: Request, res: Response) => {
  const { status } = req.body as z.infer<typeof applicationUpdateBody>;
  const { id } = req.params;
  try {
    // Selecting tells the applicant, so only the request that really changed the status may send the email.
    const selected = status === 'hired' && (await prisma.jobApplication.updateMany({ where: { id, status: { not: status } }, data: { status } })).count > 0;
    const application = await prisma.jobApplication.update({ where: { id }, data: { status }, select: applicationFields });
    if (!selected) return res.json({ success: true, data: application });

    const { email, fullName, job, resume } = application;
    const emailSent = await sendApplicantEmail('selected', { email, fullName, jobTitle: job.title, hasResume: Boolean(resume) })
      .then(() => true, (error) => (logEmailFailure('Selected')(error), false));
    if (res.headersSent) return;
    return res.json({ success: true, data: application, emailSent });
  } catch (error) {
    if (errorCode(error) === 'P2025') return notFound(res, 'Application');
    return serverError(res, 'updateApplication', error, 'Could not update the application');
  }
};

export const deleteApplication = async (req: Request, res: Response) => {
  try {
    await prisma.jobApplication.delete({ where: { id: req.params.id }, select: { id: true } });
    return res.json({ success: true, message: 'Application deleted' });
  } catch (error) {
    if (errorCode(error) === 'P2025') return notFound(res, 'Application');
    return serverError(res, 'deleteApplication', error, 'Could not delete the application');
  }
};

export const downloadResume = async (req: Request, res: Response) => {
  try {
    const resume = await prisma.applicationResume.findUnique({ where: { applicationId: req.params.id } });
    if (!resume) return notFound(res, 'CV');
    res.attachment(resume.fileName);
    res.setHeader('Content-Type', resume.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(resume.data);
  } catch (error) {
    return serverError(res, 'downloadResume', error, 'Could not download the CV');
  }
};
