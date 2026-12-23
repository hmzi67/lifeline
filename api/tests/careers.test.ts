import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

// The two career routers over real HTTP, with a stand-in database.
class mockKnownError extends Error {
  constructor(public code: string) { super(code); }
}
const mockPrisma: any = {
  jobPosting: { findMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
  jobApplication: { findMany: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), delete: jest.fn(), groupBy: jest.fn(), count: jest.fn() },
  applicationResume: { findUnique: jest.fn() },
};
const mockResolveMx = jest.fn();
jest.mock('node:dns/promises', () => ({ Resolver: jest.fn(() => ({ resolveMx: mockResolveMx })) }));
const mockSendEmail = jest.fn();
const mockApplicantEmail = jest.fn();
jest.mock('../src/services/emailService', () => ({ sendNewApplicationEmail: mockSendEmail, sendApplicantEmail: mockApplicantEmail }));
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const mockAuthorize = jest.fn(() => (_req: any, _res: any, next: any) => next());
jest.mock('../src/middleware/authenticate', () => ({
  __esModule: true,
  default: (req: any, res: any, next: any) => (req.headers.authorization ? next() : res.status(401).json({ success: false })),
}));
jest.mock('../src/middleware/authorize', () => ({ __esModule: true, default: mockAuthorize }));

const express = require('express') as typeof import('express');
const careerRoutes = require('../src/routes/careerRoutes').default;
const timeout = require('../src/middleware/timeout').default;
const adminCareerRoutes = require('../src/routes/adminCareerRoutes').default;
// Read now: `clearMocks` empties the calls before each test.
const authorizeCalls = [...mockAuthorize.mock.calls];

let server: Server;
let base: string;
beforeAll(() => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/api/careers', careerRoutes);
  app.use('/api/admin/careers', adminCareerRoutes);
  app.use('/slow', timeout(100), careerRoutes);
  app.use((error: any, _req: any, res: any, _next: any) => res.status(error.statusCode ?? 500).json({ success: false }));
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(() => { server.close(); });

const PDF = Buffer.from('%PDF-1.7 my cv');
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const field = (id: string, type: string, extra: object = {}) => ({ id, label: `Q ${id}`, type, required: false, ...extra });

let job: any;
beforeEach(() => {
  job = { id: 'job-1', title: 'Chef', resumeMode: 'optional', formFields: [] };
  mockPrisma.jobPosting.findFirst.mockImplementation(async () => job);
  mockPrisma.jobApplication.create.mockReset().mockResolvedValue({ id: 'app-1' });
  mockPrisma.jobApplication.groupBy.mockResolvedValue([]);
  mockPrisma.jobApplication.count.mockResolvedValue(0);
  mockResolveMx.mockReset().mockResolvedValue([]);
  mockSendEmail.mockReset().mockResolvedValue(undefined);
  mockApplicantEmail.mockReset().mockResolvedValue(undefined);
  mockPrisma.jobPosting.create.mockReset().mockImplementation(async ({ data }: any) => ({ id: 'job-1', ...data }));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

let ip = 0;
type Form = { answers?: unknown; resume?: { bytes: Buffer; name: string }; from?: string; [key: string]: unknown };
const apply = async ({ answers, resume, from, ...fields }: Form = {}) => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ fullName: 'Ayesha Khan', email: 'ayesha@example.com', confirmed: 'true', ...fields })) form.append(key, String(value));
  if (answers !== undefined) form.append('answers', typeof answers === 'string' ? answers : JSON.stringify(answers));
  if (resume) form.append('resume', new Blob([resume.bytes], { type: 'text/html' }), resume.name);
  // A new address each time, so only the limiter's own test meets the limit.
  const res = await fetch(`${base}/careers/chef/apply`, { method: 'POST', body: form, headers: { 'X-Forwarded-For': from ?? `10.0.0.${++ip}` } });
  return { status: res.status, body: await res.json() };
};
const created = () => mockPrisma.jobApplication.create.mock.calls[0][0].data;
const errorFields = (body: any) => body.errors.map((error: any) => error.field);

const admin = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${base}/admin/careers${path}`, {
    method,
    headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

describe('public jobs', () => {
  const open = { status: 'published', OR: [{ closesAt: null }, { closesAt: { gt: expect.any(Date) } }] };

  it('list, detail and apply only see open jobs', async () => {
    mockPrisma.jobPosting.findMany.mockResolvedValue([]);
    job = null;
    expect((await fetch(`${base}/careers`)).status).toBe(200);
    expect((await fetch(`${base}/careers/chef`)).status).toBe(404);
    expect((await apply()).status).toBe(404);

    expect(mockPrisma.jobPosting.findMany.mock.calls[0][0].where).toEqual(open);
    const wheres = mockPrisma.jobPosting.findFirst.mock.calls.map(([args]: any) => args.where);
    expect(wheres).toEqual([{ slug: 'chef', ...open }, { slug: 'chef', ...open }]);
    expect(mockPrisma.jobApplication.create).not.toHaveBeenCalled();
  });

  it('never send the status or application data', async () => {
    mockPrisma.jobPosting.findMany.mockResolvedValue([]);
    await fetch(`${base}/careers`);
    await fetch(`${base}/careers/chef`);
    const summary = ['id', 'title', 'slug', 'department', 'location', 'employmentType', 'summary', 'closesAt', 'createdAt'];
    expect(Object.keys(mockPrisma.jobPosting.findMany.mock.calls[0][0].select)).toEqual(summary);
    expect(Object.keys(mockPrisma.jobPosting.findFirst.mock.calls[0][0].select)).toEqual([...summary, 'description', 'resumeMode', 'formFields']);
  });
});

describe('applying', () => {
  it('saves the applicant, the answered questions as asked, and the CV', async () => {
    job.formFields = [
      field('why', 'long_text'),
      field('years', 'number'),
      field('site', 'url'),
      field('start', 'date'),
      field('shift', 'select', { options: ['Day', 'Night'] }),
      field('days', 'multi_select', { options: ['Mon', 'Tue', 'Wed'] }),
      field('visa', 'yes_no'),
      field('skipped', 'short_text'),
    ];
    const { status, body } = await apply({
      email: ' Ayesha@Example.com ',
      phone: ' ',
      answers: { why: 'I cook\n\u0000well \ud800', years: 0, site: 'https://me.example/cv', start: '2028-02-29', shift: 'Day', days: ['Mon', 'Wed'], visa: 'no', skipped: '  ', unknown: 'x' },
      resume: { bytes: PDF, name: 'سیرت résumé.PDF' },
    });
    expect(status).toBe(201);
    expect(body).toEqual({ success: true, message: expect.any(String) });
    expect(created()).toEqual({
      jobId: 'job-1',
      fullName: 'Ayesha Khan',
      email: 'ayesha@example.com',
      phone: null,
      answers: [
        { id: 'why', label: 'Q why', type: 'long_text', value: 'I cook\nwell' },
        { id: 'years', label: 'Q years', type: 'number', value: '0' },
        { id: 'site', label: 'Q site', type: 'url', value: 'https://me.example/cv' },
        { id: 'start', label: 'Q start', type: 'date', value: '2028-02-29' },
        { id: 'shift', label: 'Q shift', type: 'select', value: 'Day' },
        { id: 'days', label: 'Q days', type: 'multi_select', value: ['Mon', 'Wed'] },
        { id: 'visa', label: 'Q visa', type: 'yes_no', value: 'no' },
      ],
      // The type follows the extension, not the text/html the client claimed.
      resume: { create: { fileName: 'سیرت résumé.PDF', mimeType: 'application/pdf', size: PDF.length, data: PDF } },
    });
  });

  it('reports every problem at once', async () => {
    job.resumeMode = 'required';
    job.formFields = [field('why', 'short_text', { required: true })];
    const { status, body } = await apply({ fullName: ' ', email: 'nope', phone: '1'.repeat(41) });
    expect(status).toBe(400);
    expect(errorFields(body)).toEqual(['fullName', 'email', 'phone', 'answers.why', 'resume']);
    expect(mockPrisma.jobApplication.create).not.toHaveBeenCalled();
  });

  it.each([
    ['short_text', 'a'.repeat(501)],
    ['short_text', { a: 1 }],
    ['long_text', 'a'.repeat(5001)],
    ['number', 'ten'],
    ['number', 'Infinity'],
    ['number', true],
    ['number', '0x10'],
    ['number', '1e5'],
    ['number', '-1'],
    ['short_text', '???'],
    ['short_text', 'aaaaaa'],
    ['short_text', '<script>alert(1)</script>'],
    ['short_text', 'see www.spam.example'],
    ['long_text', 'Hello <img src=x onerror=alert(1)>'],
    ['url', 'http://localhost/cv'],
    ['url', 'https://me:pw@example.com'],
    ['date', '0001-01-01'],
    ['url', 'javascript:alert(1)'],
    ['url', 'java\nscript:alert(1)'],
    ['url', 'example.com'],
    ['date', '2026-02-30'],
    ['date', '30/01/2026'],
    ['select', 'Other'],
    ['multi_select', ['A', 'A']],
    ['multi_select', ['A', 'Other']],
    ['multi_select', 'A'],
    ['yes_no', 'maybe'],
  ])('refuses a %s answer of %j', async (type, value) => {
    job.formFields = [field('q', type, { options: ['A', 'B'] })];
    const { status, body } = await apply({ answers: { q: value } });
    expect(status).toBe(400);
    expect(errorFields(body)).toEqual(['answers.q']);
  });

  it.each([['0', 201], ['50', 201], ['3.5', 201], ['51', 400], ['999', 400]])('checks a number against its limits: %s', async (value, expected) => {
    job.formFields = [field('years', 'number', { max: 50 })];
    const { status, body } = await apply({ answers: { years: value } });
    expect(status).toBe(expected);
    if (expected === 400) expect(body.errors[0].message).toBe('Enter a number from 0 to 50');
  });

  it.each(['Ali', 'محمد علی', "Siobhán O'Neil-Khan", 'Dr. Sara Khan'])('takes the name %s', async (fullName) => {
    expect((await apply({ fullName })).status).toBe(201);
  });

  it.each([
    ['fullName', 'A'], ['fullName', '12345'], ['fullName', 'aaaa'], ['fullName', 'Ali 123'], ['fullName', 'http://spam.example'], ['fullName', '...'],
    ['phone', '123'], ['phone', '00000000000'], ['phone', '1234567890'], ['phone', 'call me 03001234567'], ['phone', '1234567890123456'],
    ['confirmed', 'false'], ['confirmed', ''],
  ])('refuses a %s of "%s"', async (name, value) => {
    const { status, body } = await apply({ [name]: value });
    expect(status).toBe(400);
    expect(errorFields(body)).toEqual([name]);
  });

  it('takes a phone number however it is written', async () => {
    for (const phone of ['+92 300 1234567', '0300-1234567', '(042) 3571.2345']) expect((await apply({ phone })).status).toBe(201);
  });

  it('refuses an email domain that does not exist, but not one it could not look up', async () => {
    mockResolveMx.mockRejectedValue({ code: 'ENOTFOUND' });
    const { status, body } = await apply();
    expect(status).toBe(400);
    expect(errorFields(body)).toEqual(['email']);
    expect(mockResolveMx).toHaveBeenCalledWith('example.com');
    for (const code of ['ENODATA', 'ETIMEOUT', 'ECONNREFUSED']) {
      mockResolveMx.mockRejectedValue({ code });
      expect((await apply()).status).toBe(201);
    }
  });

  it('refuses a bot that fills the hidden field, and says so', async () => {
    const { status, body } = await apply({ leaveBlank: 'x' });
    expect(status).toBe(400);
    expect(body.message).toMatch(/automated/);
    expect(mockPrisma.jobApplication.create).not.toHaveBeenCalled();
  });

  it('stops one email address after 10 applications in a day', async () => {
    mockPrisma.jobApplication.count.mockResolvedValue(10);
    expect((await apply()).status).toBe(429);
    expect(mockPrisma.jobApplication.count).toHaveBeenCalledWith({ where: { email: 'ayesha@example.com', createdAt: { gt: expect.any(Date) } } });
    expect(mockPrisma.jobApplication.create).not.toHaveBeenCalled();
  });

  it('emails the company and the applicant, and still succeeds when that fails', async () => {
    mockSendEmail.mockRejectedValue(new Error('SMTP is down'));
    mockApplicantEmail.mockRejectedValue(new Error('SMTP is down'));
    expect((await apply()).status).toBe(201);
    expect(mockSendEmail).toHaveBeenCalledWith('Chef', 'Ayesha Khan');
    expect(mockApplicantEmail.mock.calls).toEqual([['received', { email: 'ayesha@example.com', fullName: 'Ayesha Khan', jobTitle: 'Chef', hasResume: false }]]);
    mockSendEmail.mockClear();
    mockApplicantEmail.mockClear();
    await apply({ fullName: '1' });
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockApplicantEmail).not.toHaveBeenCalled();
  });

  it.each(['{', '[]', 'null', '"text"'])('refuses answers sent as %s', async (answers) => {
    const { status, body } = await apply({ answers });
    expect(status).toBe(400);
    expect(errorFields(body)).toEqual(['answers']);
  });

  it('keeps an answer to a question called __proto__', async () => {
    job.formFields = [field('__proto__', 'short_text', { required: true })];
    expect((await apply({ answers: '{"__proto__":"a"}' })).status).toBe(201);
    expect(created().answers).toEqual([{ id: '__proto__', label: 'Q __proto__', type: 'short_text', value: 'a' }]);
    expect((await apply({ answers: '{}' })).status).toBe(400);
  });

  it('does not take an inherited key for an answer', async () => {
    job.formFields = [field('constructor', 'short_text', { required: true })];
    const { body } = await apply({ answers: {} });
    expect(body.errors).toEqual([{ field: 'answers.constructor', message: 'This question is required' }]);
  });

  it.each(['finishes', 'breaks off'])('saves nothing when the upload %s after the request timed out', async (ending) => {
    const part = (name: string, value: string) => `--x\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const req = request(`${base.replace('/api', '')}/slow/chef/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'X-Forwarded-For': `10.0.1.${++ip}` },
    });
    req.on('error', () => undefined);
    const status = new Promise((resolve) => req.on('response', (res) => { res.resume(); resolve(res.statusCode); }));
    req.write(part('fullName', 'Ayesha Khan'));
    expect(await status).toBe(408);
    if (ending === 'finishes') req.end(`${part('email', 'a@example.com')}--x--\r\n`);
    else req.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mockPrisma.jobPosting.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.jobApplication.create).not.toHaveBeenCalled();
  });

  it('keeps an application whose save outlasted the timeout', async () => {
    mockPrisma.jobApplication.create.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ id: 'late' }), 200)));
    mockPrisma.jobApplication.delete.mockReset();
    const form = new FormData();
    form.append('fullName', 'Ayesha Khan');
    form.append('email', 'late@example.com');
    form.append('confirmed', 'true');
    const res = await fetch(`${base.replace('/api', '/slow')}/chef/apply`, { method: 'POST', body: form, headers: { 'X-Forwarded-For': '192.0.2.9' } });
    expect(res.status).toBe(408);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mockPrisma.jobApplication.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.jobApplication.delete).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('answers 404 to a NUL in the address, without asking the database', async () => {
    expect((await fetch(`${base}/careers/%00`)).status).toBe(404);
    expect((await admin('GET', '/jobs/%00')).status).toBe(404);
    expect(mockPrisma.jobPosting.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.jobPosting.findUnique).not.toHaveBeenCalled();
  });

  it('says so when this email already applied', async () => {
    mockPrisma.jobApplication.create.mockRejectedValue(new mockKnownError('P2002'));
    const { status, body } = await apply();
    expect(status).toBe(409);
    expect(body.message).toMatch(/already applied/);
  });

  it('stops one address after 20 tries in an hour', async () => {
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push(await apply({ from: '192.0.2.1' }));
    expect(statuses.filter(({ status }) => status === 201)).toHaveLength(20);
    expect(statuses[20]).toMatchObject({ status: 429, body: { success: false, message: expect.any(String) } });
  });
});

describe('the CV', () => {
  it.each([
    ['cv.doc', Buffer.from('d0cf11e0a1b11ae157006f007200640044006f00630075006d0065006e007400', 'hex'), 'application/msword'],
    ['cv.docx', Buffer.from('PK\x03\x04word/document.xml', 'latin1'), DOCX_TYPE],
  ])('can be %s', async (name, bytes, mimeType) => {
    expect((await apply({ resume: { name, bytes } })).status).toBe(201);
    expect(created().resume.create).toMatchObject({ fileName: name, mimeType });
  });

  it.each([
    ['cv.pdf', Buffer.from('<script>alert(1)</script>')],
    ['cv.html', PDF],
    ['cv', PDF],
    ['cv.docx', PDF],
    ['cv.pdf', Buffer.alloc(0)],
    ['cv.docx', Buffer.from('PK\x03\x04xl/workbook.xml', 'latin1')],
    ['cv.docx', Buffer.from('PK\x03\x04word/vbaProject.bin', 'latin1')],
    ['cv.doc', Buffer.from('d0cf11e0a1b11ae100', 'hex')],
  ])('is refused when %s is not a real PDF or Word file', async (name, bytes) => {
    const { status, body } = await apply({ resume: { name, bytes } });
    expect(status).toBe(400);
    expect(errorFields(body)).toEqual(['resume']);
  });

  it('loses any path and an overlong name, but keeps its extension', async () => {
    await apply({ resume: { name: `..\\..\\${'é'.repeat(300)}.pdf`, bytes: PDF } });
    expect(created().resume.create.fileName).toBe(`${'é'.repeat(251)}.pdf`);
  });

  it('can be at most 5 MB', async () => {
    const { status, body } = await apply({ resume: { name: 'cv.pdf', bytes: Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]) } });
    expect(status).toBe(413);
    expect(body).toMatchObject({ success: false, errors: [{ field: 'resume', message: expect.stringMatching(/5 MB/) }] });
  });

  it('can be exactly 5 MB', async () => {
    const bytes = Buffer.alloc(5 * 1024 * 1024);
    PDF.copy(bytes);
    expect((await apply({ resume: { name: 'cv.pdf', bytes } })).status).toBe(201);
    expect(created().resume.create.size).toBe(bytes.length);
  });

  it.each([
    ['two files', ['resume', 'resume']],
    ['a file under another name', ['cv']],
  ])('refuses %s', async (_what, names) => {
    const form = new FormData();
    form.append('fullName', 'Ayesha Khan');
    form.append('email', 'ayesha@example.com');
    for (const name of names) form.append(name, new Blob([PDF]), 'cv.pdf');
    const res = await fetch(`${base}/careers/chef/apply`, { method: 'POST', body: form, headers: { 'X-Forwarded-For': `10.0.2.${++ip}` } });
    expect(res.status).toBe(400);
    expect(errorFields(await res.json())).toEqual(['resume']);
    expect(mockPrisma.jobApplication.create).not.toHaveBeenCalled();
  });

  it('gives a 400, not a 500, for a broken upload', async () => {
    const res = await fetch(`${base}/careers/chef/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'X-Forwarded-For': '192.0.2.2' },
      body: '--x\r\nContent-Disposition: form-data; name="fullName"\r\n\r\nA',
    });
    expect(res.status).toBe(400);
    expect(errorFields(await res.json())).toEqual(['resume']);
  });

  it('is ignored when the job does not ask for one', async () => {
    job.resumeMode = 'hidden';
    expect((await apply({ resume: { name: 'x.exe', bytes: Buffer.from('MZ') } })).status).toBe(201);
    expect(created()).not.toHaveProperty('resume');
  });
});

describe('admin', () => {
  const input = { title: 'Senior Café Chef', location: 'Lahore', employmentType: 'full_time', summary: 'Cook', description: '# Cook' };

  it('is for signed-in admins only', async () => {
    expect(authorizeCalls).toEqual([[['admin']]]);
    expect((await fetch(`${base}/admin/careers/jobs`)).status).toBe(401);
  });

  it('lists jobs with their counts from one query', async () => {
    mockPrisma.jobPosting.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    mockPrisma.jobApplication.groupBy.mockResolvedValue([
      { jobId: 'a', status: 'new', _count: { _all: 2 } },
      { jobId: 'a', status: 'hired', _count: { _all: 1 } },
    ]);
    const { body } = await admin('GET', '/jobs');
    expect(body.data).toEqual([{ id: 'a', applicationCount: 3, newCount: 2 }, { id: 'b', applicationCount: 0, newCount: 0 }]);
    expect(mockPrisma.jobApplication.groupBy).toHaveBeenCalledTimes(1);
  });

  it('makes the slug from the title, with a suffix when it is taken', async () => {
    const first = await admin('POST', '/jobs', input);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ slug: 'senior-cafe-chef', status: 'draft', resumeMode: 'required', formFields: [] });

    mockPrisma.jobPosting.create.mockRejectedValueOnce(new mockKnownError('P2002'));
    expect((await admin('POST', '/jobs', input)).body.data.slug).toMatch(/^senior-cafe-chef-[0-9a-f]{8}$/);
    expect((await admin('POST', '/jobs', { ...input, title: 'باورچی' })).body.data.slug).toBe('job');
  });

  it('keeps the slug and whatever an update leaves out', async () => {
    mockPrisma.jobPosting.update.mockResolvedValue({ id: 'job-1' });
    await admin('PUT', '/jobs/job-1', { title: 'New title', slug: 'mine' });
    await admin('PUT', '/jobs/job-1', { closesAt: null });
    const [first, second] = mockPrisma.jobPosting.update.mock.calls.map(([args]: any) => args.data);
    expect(first).toEqual({ title: 'New title', closesAt: undefined });
    expect(second).toEqual({ closesAt: null });

    mockPrisma.jobPosting.update.mockRejectedValue(new mockKnownError('P2025'));
    expect((await admin('PUT', '/jobs/gone', { title: 'x' })).status).toBe(404);
  });

  it('does not delete a job people applied for', async () => {
    mockPrisma.jobPosting.findUnique.mockResolvedValue({ id: 'job-1', _count: { applications: 1 } });
    expect((await admin('DELETE', '/jobs/job-1')).status).toBe(409);
    expect(mockPrisma.jobPosting.delete).not.toHaveBeenCalled();

    // Someone applies between the count and the delete.
    mockPrisma.jobPosting.findUnique.mockResolvedValue({ id: 'job-1', _count: { applications: 0 } });
    mockPrisma.jobPosting.delete.mockRejectedValueOnce(new mockKnownError('P2003'));
    expect((await admin('DELETE', '/jobs/job-1')).status).toBe(409);

    mockPrisma.jobPosting.delete.mockResolvedValue({});
    expect((await admin('DELETE', '/jobs/job-1')).status).toBe(200);
  });

  it('pages applications without loading any CV', async () => {
    mockPrisma.jobPosting.findUnique.mockResolvedValue({ id: 'job-1' });
    mockPrisma.jobApplication.findMany.mockResolvedValue([{ id: '3' }, { id: '2' }, { id: '1' }]);
    const { body } = await admin('GET', '/jobs/job-1/applications?limit=2&status=new');
    expect(body).toEqual({ success: true, data: [{ id: '3' }, { id: '2' }], nextCursor: '2' });
    const query = mockPrisma.jobApplication.findMany.mock.calls[0][0];
    expect(query).toMatchObject({ where: { jobId: 'job-1', status: 'new' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 3 });
    expect(query.select.resume).toEqual({ select: { fileName: true, mimeType: true, size: true } });

    expect((await admin('GET', '/jobs/job-1/applications?status=nope')).status).toBe(400);
  });

  it("lists everyone's applications with the job of each", async () => {
    mockPrisma.jobApplication.findMany.mockResolvedValue([]);
    expect((await admin('GET', '/applications?status=new')).status).toBe(200);
    expect(mockPrisma.jobPosting.findUnique).not.toHaveBeenCalled();
    const query = mockPrisma.jobApplication.findMany.mock.calls[0][0];
    expect(query.where).toEqual({ jobId: undefined, status: 'new' });
    expect(query.select.job).toEqual({ select: { title: true } });
  });

  it('downloads the applications as a CSV that is safe to open', async () => {
    const row = { job: { title: 'Chef' }, email: 'a@example.com', phone: null, status: 'new', createdAt: new Date('2026-12-23T11:34:00Z'), resume: null };
    mockPrisma.jobApplication.findMany.mockResolvedValue([
      { ...row, fullName: 'سارہ', phone: '03001234567', resume: { fileName: 'cv.pdf' }, answers: [{ label: 'Why "us"?', value: '=HYPERLINK("x")' }, { label: 'Days', value: ['Mon', 'Tue'] }] },
      { ...row, fullName: 'Ali', phone: '923001234567', answers: [{ label: 'City', value: 'Lahore,\nPakistan' }, { label: 'City', value: 'Karachi' }] },
    ]);
    const res = await fetch(`${base}/admin/careers/applications/export?jobId=job-1&status=new`, { headers: { Authorization: 'Bearer x' } });
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="job-applications.csv"');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await res.arrayBuffer()).toString('utf8')).toBe([
      '\uFEFF"Job","Name","Email","Phone","Status","Applied (PKT)","CV file","Why ""us""?","Days","City"',
      '"Chef","سارہ","a@example.com","\'03001234567","new","2026-12-23 16:34","cv.pdf","\'=HYPERLINK(""x"")","Mon; Tue",""',
      '"Chef","Ali","a@example.com","\'923001234567","new","2026-12-23 16:34","","","","Lahore,\nPakistan; Karachi"',
      '',
    ].join('\r\n'));
    const query = mockPrisma.jobApplication.findMany.mock.calls[0][0];
    expect(query.where).toEqual({ jobId: 'job-1', status: 'new' });
    expect(query.select.resume.select).not.toHaveProperty('data');

    expect((await admin('GET', '/applications/export?status=nope')).status).toBe(400);
    expect((await admin('GET', '/applications/export?jobId=%00')).status).toBe(400);
  });

  it('asks a question only when the one it hangs on has the right answer', async () => {
    job.formFields = [
      field('student', 'yes_no', { required: true }),
      field('uni', 'select', { required: true, options: ['NUST', 'Other'], showIf: { id: 'student', value: 'yes' } }),
      field('uniName', 'short_text', { required: true, showIf: { id: 'uni', value: 'Other' } }),
    ];
    // Answers to questions that were not asked are dropped, down the whole chain.
    expect((await apply({ answers: { student: 'no', uni: 'Other', uniName: 'X' } })).status).toBe(201);
    expect(created().answers.map((answer: any) => answer.id)).toEqual(['student']);
    expect((await apply({ answers: { student: 'yes', uni: 'NUST' } })).status).toBe(201);
    expect(errorFields((await apply({ answers: { student: 'yes' } })).body)).toEqual(['answers.uni']);
    expect(errorFields((await apply({ answers: { student: 'yes', uni: 'Other' } })).body)).toEqual(['answers.uniName']);
  });

  it('refuses a condition on anything but an answer of an earlier question', async () => {
    const save = (...formFields: object[]) => admin('POST', '/jobs', { ...input, formFields });
    const student = field('student', 'yes_no');
    const uni = (id: string, value: string) => field('uni', 'short_text', { showIf: { id, value } });
    expect((await save(student, uni('student', 'yes'))).body.data.formFields[1].showIf).toEqual({ id: 'student', value: 'yes' });
    expect((await save(student, uni('student', 'maybe'))).status).toBe(400);
    expect((await save(student, uni('gone', 'yes'))).status).toBe(400);
    expect((await save(student, uni('uni', 'yes'))).status).toBe(400);
    expect((await save(uni('student', 'yes'), student)).status).toBe(400);
  });

  it('takes long option lists, up to 500', async () => {
    const save = (count: number) =>
      admin('POST', '/jobs', { ...input, formFields: [field('uni', 'select', { options: Array.from({ length: count }, (_, i) => `University ${i}`) })] });
    expect((await save(500)).status).toBe(201);
    expect((await save(501)).status).toBe(400);
  });

  it('keeps plain text that only looks like code, and drops hidden characters', async () => {
    job.formFields = [field('why', 'long_text')];
    expect((await apply({ answers: { why: 'I <3 health, 5 < 6, see https://me.example\u0007 \u202eabc' } })).status).toBe(201);
    expect(created().answers[0].value).toBe('I <3 health, 5 < 6, see https://me.example abc');
  });

  it('refuses number limits the wrong way round', async () => {
    const save = (limits: object) => admin('POST', '/jobs', { ...input, formFields: [field('n', 'number', limits)] });
    expect((await save({ min: 5, max: 1 })).status).toBe(400);
    expect((await save({ max: -1 })).status).toBe(400);
    expect((await save({ min: 0, max: 50 })).body.data.formFields[0]).toMatchObject({ min: 0, max: 50 });
  });

  it('emails an applicant once when they are selected, and says when that failed', async () => {
    const select = async () => (await admin('PUT', '/applications/app-1', { status: 'hired' })).body;
    mockPrisma.jobApplication.update.mockResolvedValue({ status: 'hired', email: 'a@example.com', fullName: 'Ali', job: { title: 'Chef' }, resume: null });
    mockPrisma.jobApplication.updateMany.mockResolvedValue({ count: 1 });
    expect((await select()).emailSent).toBe(true);
    expect(mockPrisma.jobApplication.updateMany).toHaveBeenCalledWith({ where: { id: 'app-1', status: { not: 'hired' } }, data: { status: 'hired' } });
    expect(mockApplicantEmail.mock.calls).toEqual([['selected', { email: 'a@example.com', fullName: 'Ali', jobTitle: 'Chef', hasResume: false }]]);

    mockApplicantEmail.mockRejectedValue(new Error('SMTP is down'));
    expect(await select()).toMatchObject({ success: true, data: { status: 'hired' }, emailSent: false });

    // Already selected, by a second click or another admin.
    mockApplicantEmail.mockClear();
    mockPrisma.jobApplication.updateMany.mockResolvedValue({ count: 0 });
    expect((await select()).emailSent).toBeUndefined();
    expect(mockApplicantEmail).not.toHaveBeenCalled();
  });

  it('changes and deletes an application, 404 when it is gone', async () => {
    mockPrisma.jobApplication.update.mockResolvedValue({ id: 'app-1', status: 'rejected' });
    expect((await admin('PUT', '/applications/app-1', { status: 'rejected' })).body).toEqual({ success: true, data: { id: 'app-1', status: 'rejected' } });
    expect(mockApplicantEmail).not.toHaveBeenCalled();
    expect((await admin('PUT', '/applications/app-1', { status: 'nope' })).status).toBe(400);

    mockPrisma.jobApplication.delete.mockRejectedValue(new mockKnownError('P2025'));
    expect((await admin('DELETE', '/applications/gone')).status).toBe(404);
  });

  it('downloads the CV as an attachment that is not sniffed or cached', async () => {
    mockPrisma.applicationResume.findUnique.mockResolvedValue({ fileName: 'سیرت "1".pdf', mimeType: 'application/pdf', data: PDF });
    const res = await fetch(`${base}/admin/careers/applications/app-1/resume`, { headers: { Authorization: 'Bearer x' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toContain(`attachment; filename=`);
    expect(res.headers.get('content-disposition')).toContain(`filename*=UTF-8''${encodeURIComponent('سیرت "1".pdf')}`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PDF);

    mockPrisma.applicationResume.findUnique.mockResolvedValue(null);
    expect((await admin('GET', '/applications/app-1/resume')).status).toBe(404);
  });
});
