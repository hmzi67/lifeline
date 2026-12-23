import { z } from 'zod';

// Careers: job postings, each with its own application form (controllers/careerController.ts).

export const JOB_STATUSES = ['draft', 'published', 'closed'] as const;
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship', 'temporary'] as const;
export const RESUME_MODES = ['required', 'optional', 'hidden'] as const;
export const APPLICATION_STATUSES = ['new', 'reviewing', 'shortlisted', 'rejected', 'hired'] as const;
export const FIELD_TYPES = ['short_text', 'long_text', 'number', 'url', 'date', 'select', 'multi_select', 'yes_no'] as const;

/** Trimmed, without lone surrogates and control characters (Postgres refuses NUL), or the overrides that make text read backwards. */
export const cleanText = (value: string) => value.replace(/\p{Cs}|[^\P{Cc}\t\n\r]|[\u202d\u202e]/gu, '').trim();
const cleaned = (rules: z.ZodString) => z.string().transform(cleanText).pipe(rules);

const OPTION_TYPES: readonly string[] = ['select', 'multi_select'];
const numberLimit = z.number('A limit must be a number').min(-1e12, 'A limit is too low').max(1e12, 'A limit is too high').optional();

const formField = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Question id is not valid'),
    label: cleaned(z.string().min(1, 'Every question needs a label').max(200, 'A question can be at most 200 characters')),
    type: z.enum(FIELD_TYPES),
    required: z.boolean(),
    helpText: cleaned(z.string().max(300, 'Help text can be at most 300 characters')).optional(),
    options: z.array(cleaned(z.string().min(1, 'Options cannot be blank').max(150, 'An option can be at most 150 characters'))).max(500, 'A question can have at most 500 options').optional(),
    /** Number questions only. Without a `min` the lowest answer is 0. */
    min: numberLimit,
    max: numberLimit,
    /** Asked only when the earlier question `id` was answered with `value`. */
    showIf: z.object({ id: z.string().max(64), value: cleaned(z.string().min(1).max(150)) }).optional(),
  })
  .superRefine((field, ctx) => {
    if (field.type === 'number' && field.max !== undefined && (field.min ?? 0) > field.max) {
      ctx.addIssue({ code: 'custom', path: ['max'], message: `"${field.label}": the highest number must not be below the lowest` });
    }
    if (!OPTION_TYPES.includes(field.type)) return;
    const options = field.options ?? [];
    if (options.length < 2) ctx.addIssue({ code: 'custom', path: ['options'], message: `"${field.label}" needs at least 2 options` });
    if (new Set(options).size !== options.length) ctx.addIssue({ code: 'custom', path: ['options'], message: `"${field.label}" has the same option twice` });
  });

export type FormField = z.infer<typeof formField>;

export const formFieldsSchema = z
  .array(formField)
  .max(40, 'A form can have at most 40 questions')
  .refine((fields) => new Set(fields.map((field) => field.id)).size === fields.length, 'Two questions have the same id')
  .superRefine((fields, ctx) => {
    fields.forEach(({ label, showIf }, index) => {
      if (!showIf) return;
      const parent = fields.slice(0, index).find((field) => field.id === showIf.id);
      const values = parent?.type === 'yes_no' ? ['yes', 'no'] : parent?.type === 'select' ? parent.options ?? [] : [];
      if (!values.includes(showIf.value)) {
        ctx.addIssue({ code: 'custom', path: [index, 'showIf'], message: `"${label}": "Show only when" must use an answer of an earlier yes/no or choose-one question` });
      }
    });
  });

const jobFields = {
  title: cleaned(z.string().min(1, 'Title is required').max(150, 'Title must be at most 150 characters')),
  // Blank clears it.
  department: cleaned(z.string().max(100, 'Department must be at most 100 characters')).nullable().transform((value) => value || null),
  location: cleaned(z.string().min(1, 'Location is required').max(150, 'Location must be at most 150 characters')),
  employmentType: z.enum(EMPLOYMENT_TYPES, 'Pick an employment type'),
  summary: cleaned(z.string().min(1, 'Summary is required').max(300, 'Summary must be at most 300 characters')),
  description: cleaned(z.string().min(1, 'Description is required').max(20000, 'Description must be at most 20000 characters')),
  status: z.enum(JOB_STATUSES),
  closesAt: z.string().datetime({ offset: true, message: 'Closing date is not a valid date' })
    .refine((value) => /^2\d{3}-/.test(value) && new Date(value).getUTCFullYear() < 3000, 'Closing date is not a valid date')
    .nullable(),
  resumeMode: z.enum(RESUME_MODES),
  formFields: formFieldsSchema,
};

// Defaults only here: on an update they would reset whatever the request left out.
export const jobCreateBody = z.object({
  ...jobFields,
  department: jobFields.department.default(null),
  status: jobFields.status.default('draft'),
  closesAt: jobFields.closesAt.default(null),
  resumeMode: jobFields.resumeMode.default('required'),
  formFields: jobFields.formFields.default([]),
});
export const jobUpdateBody = z.object(jobFields).partial();
export const applicationUpdateBody = z.object({ status: z.enum(APPLICATION_STATUSES) });
