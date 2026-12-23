import type {
    ApplicationStatus,
    EmploymentType,
    Job,
    JobInput,
    JobQuestion,
    JobStatus,
    QuestionType,
    ResumeMode,
} from '@/services/careerService';
import { isoToPk, pkToIso } from '@/lib/pkTime';

export const JOB_STATUS_LABELS: Record<JobStatus, string> = { draft: 'Draft', published: 'Published', closed: 'Closed' };

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
    full_time: 'Full-time',
    part_time: 'Part-time',
    contract: 'Contract',
    internship: 'Internship',
    temporary: 'Temporary',
};

export const RESUME_MODE_LABELS: Record<ResumeMode, string> = { required: 'Required', optional: 'Optional', hidden: 'Hidden (not asked)' };

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
    new: 'New',
    reviewing: 'Reviewing',
    shortlisted: 'Shortlisted',
    rejected: 'Rejected',
    hired: 'Selected',
};

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
    short_text: 'Short text',
    long_text: 'Long text',
    number: 'Number',
    url: 'Link (URL)',
    date: 'Date',
    select: 'Choose one',
    multi_select: 'Choose several',
    yes_no: 'Yes / No',
};

export const hasOptions = (type: QuestionType) => type === 'select' || type === 'multi_select';

/** The answers another question can wait for; none for the types that cannot be waited on. */
export const conditionValues = ({ type, options = [] }: JobQuestion): string[] =>
    type === 'yes_no' ? ['yes', 'no'] : type === 'select' ? options.map((option) => option.trim()).filter(Boolean) : [];

/** What the editor holds: text as typed, and the closing day instead of an instant. */
export interface JobForm extends Omit<JobInput, 'department' | 'closesAt'> {
    department: string;
    closingDate: string;
}

export const toForm = (job: Job | null): JobForm => ({
    title: job?.title ?? '',
    department: job?.department ?? '',
    location: job?.location ?? '',
    employmentType: job?.employmentType ?? 'full_time',
    summary: job?.summary ?? '',
    description: job?.description ?? '',
    status: job?.status ?? 'draft',
    closingDate: job?.closesAt ? isoToPk(job.closesAt).date : '',
    resumeMode: job?.resumeMode ?? 'required',
    formFields: job?.formFields ?? [],
});

const toQuestion = ({ id, label, type, required, helpText, options, min, max, showIf }: JobQuestion): JobQuestion => ({
    id,
    label: label.trim(),
    type,
    required,
    ...(helpText?.trim() && { helpText: helpText.trim() }),
    ...(hasOptions(type) && { options: (options ?? []).map((option) => option.trim()).filter(Boolean) }),
    ...(type === 'number' && min !== undefined && { min }),
    ...(type === 'number' && max !== undefined && { max }),
    ...(showIf && { showIf }),
});

/** The request body. The job stays open until the end of the closing day in Pakistan. */
export const toPayload = ({ closingDate, ...form }: JobForm): JobInput => ({
    ...form,
    title: form.title.trim(),
    department: form.department.trim() || null,
    location: form.location.trim(),
    summary: form.summary.trim(),
    description: form.description.trim(),
    closesAt: closingDate ? pkToIso(closingDate, '23:59') : null,
    formFields: form.formFields.map(toQuestion),
});

export const MAX_QUESTIONS = 40;

/** Same limits as api/src/validators/careerSchemas.ts. */
export const jobProblems = (job: JobInput): string[] => {
    const problems: string[] = [];
    const text = (name: string, value: string | null | undefined, max: number, required = true) => {
        if (required && !value) problems.push(`${name} is required.`);
        else if (value && value.length > max) problems.push(`${name} can be at most ${max} characters (now ${value.length}).`);
    };

    text('Title', job.title, 150);
    text('Department', job.department, 100, false);
    text('Location', job.location, 150);
    text('Summary', job.summary, 300);
    text('Description', job.description, 20000);
    if (job.formFields.length > MAX_QUESTIONS) problems.push(`A form can have at most ${MAX_QUESTIONS} questions.`);

    job.formFields.forEach(({ label, type, helpText, options = [], min = 0, max, showIf }, index) => {
        const name = `Question ${index + 1}`;
        text(`${name}: the question text`, label, 200);
        text(`${name}: the help text`, helpText, 300, false);
        if (type === 'number' && max !== undefined && min > max) problems.push(`${name}: the highest number must not be below the lowest (${min}).`);
        const parent = showIf && job.formFields.slice(0, index).find(({ id }) => id === showIf.id);
        if (showIf && !(parent && conditionValues(parent).includes(showIf.value))) {
            problems.push(`${name}: "Show only when" needs an answer of a question above it. Pick it again, or choose "Always".`);
        }
        if (!hasOptions(type)) return;
        if (options.length < 2) problems.push(`${name} needs at least 2 options.`);
        if (options.length > 500) problems.push(`${name} can have at most 500 options.`);
        if (new Set(options).size !== options.length) problems.push(`${name} has the same option twice.`);
        if (options.some((option) => option.length > 150)) problems.push(`${name}: an option can be at most 150 characters.`);
    });
    return problems;
};
