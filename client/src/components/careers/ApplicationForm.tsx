import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import api from '@/lib/axios';
import { Button } from '@/components/ui/button';
import type { FormField, Job } from '@/types/career.types';

type Errors = Record<string, string>;
type Answer = string | string[];

const MAX_RESUME_BYTES = 5 * 1024 * 1024;

// scroll-mt keeps a focused field clear of the fixed header.
const INPUT_CLASS =
  'w-full px-4 py-3 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-colors scroll-mt-40 aria-[invalid=true]:border-red-500';
const CHOICE_CLASS = 'mt-1 w-4 h-4 shrink-0 accent-primary-600 scroll-mt-40';

// The same rules as api/src/controllers/careerController.ts, so most mistakes show without a request.
const nameError = (name: string): string | undefined => {
  if (!name) return 'Please enter your full name.';
  const real = /^(?:[\p{L}\p{M}\s.,'’‘()-]|\u200c|\u200d)+$/u.test(name) && /\p{L}.*\p{L}/u.test(name) && !/(\p{L})\1{3}/iu.test(name);
  return real ? undefined : 'Please enter your real full name, using letters only.';
};

const COUNTING = ['01234567890123456789', '98765432109876543210'];
const phoneError = (phone: string): string | undefined => {
  const digits = phone.replace(/\D/g, '');
  const real = phone.length <= 40 && /^\+?[\d\s().-]+$/.test(phone) && digits.length >= 8 && digits.length <= 15 && !/^(\d)\1+$/.test(digits)
    && !COUNTING.some(run => run.includes(digits));
  return !phone || real ? undefined : 'Please enter a real phone number, like +92 300 1234567.';
};

const numberError = (value: string, { min = 0, max }: FormField): string | undefined => {
  if (!/^-?\d{1,15}(\.\d{1,10})?$/.test(value)) return 'Please enter a number, using digits only.';
  if (Number(value) >= min && (max === undefined || Number(value) <= max)) return undefined;
  return max === undefined ? `Please enter ${min} or more.` : `Please enter a number from ${min} to ${max}.`;
};

const answerError = (field: FormField, value: Answer): string | undefined => {
  if (value.length === 0) {
    if (!field.required) return undefined;
    return field.type === 'multi_select' ? 'Please pick at least one option.' : 'Please answer this question.';
  }
  if (field.type === 'number') return numberError(value as string, field);
  if (field.type === 'url' && !/^https?:\/\/\S+\.\S+$/i.test(value as string)) return 'Please enter a full link starting with https://';
  if (/_text$/.test(field.type) && /<[/!?]?[a-z]/i.test(value as string)) return 'Please use plain text only, without HTML code.';
  if (field.type === 'short_text' && /https?:|www\./i.test(value as string)) return 'Links are not allowed here.';
  if (/_text$/.test(field.type) && (!/[\p{L}\p{N}]/u.test(value as string) || /^(\p{L})\1{3,}$/iu.test(value as string))) return 'Please write a real answer.';
  return undefined;
};

/** The questions to ask, given the answers so far. One that hangs on a hidden question is hidden too. */
const visibleFields = (fields: FormField[], form: FormData): FormField[] => {
  const visible: FormField[] = [];
  for (const field of fields) {
    const { showIf } = field;
    if (!showIf || (visible.some(({ id }) => id === showIf.id) && form.get(`answers.${showIf.id}`) === showIf.value)) visible.push(field);
  }
  return visible;
};

const resumeError = (file: File | undefined, required: boolean): string | undefined => {
  if (!file) return required ? 'Please attach your CV.' : undefined;
  if (!/\.(pdf|docx?)$/i.test(file.name)) return 'Your CV must be a PDF, DOC or DOCX file.';
  if (file.size > MAX_RESUME_BYTES) return 'Your CV must be 5 MB or smaller.';
  return undefined;
};

const FALLBACK_MESSAGES: Record<number, string> = {
  404: 'This position is closed or no longer available.',
  409: 'You have already applied for this position with this email address.',
  413: 'Your CV is too big. It must be 5 MB or smaller.',
  429: 'Too many attempts. Please wait a while and try again.',
};

interface FieldProps {
  name: string;
  label: string;
  required?: boolean;
  helpText?: string;
  error?: string;
  /** Radios and checkboxes: a fieldset with a legend instead of a label. */
  group?: boolean;
  children: (aria: { 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
}

const Field = ({ name, label, required, helpText, error, group, children }: FieldProps) => {
  const describedBy = [helpText && `${name}-help`, error && `${name}-error`].filter(Boolean).join(' ') || undefined;
  const Wrapper = group ? 'fieldset' : 'div';
  const Label = group ? 'legend' : 'label';
  return (
    <Wrapper className="min-w-0" aria-describedby={group ? describedBy : undefined}>
      <Label htmlFor={group ? undefined : name} className="block text-sm font-medium text-gray-900 mb-2 break-words">
        {label}
        {required ? (
          <span className="text-red-600"><span aria-hidden="true"> *</span><span className="sr-only"> (required)</span></span>
        ) : (
          <span className="text-gray-700 font-normal"> (optional)</span>
        )}
      </Label>
      {helpText && <p id={`${name}-help`} className="text-sm text-gray-700 mb-2 break-words">{helpText}</p>}
      {children({ 'aria-invalid': !!error, 'aria-describedby': describedBy })}
      {error && <p id={`${name}-error`} className="text-sm text-red-600 mt-2">{error}</p>}
    </Wrapper>
  );
};

const INPUT_PROPS: Partial<Record<FormField['type'], React.ComponentProps<'input'>>> = {
  short_text: { maxLength: 500 },
  number: { type: 'text', inputMode: 'decimal' },
  url: { type: 'url', placeholder: 'https://', maxLength: 2000 },
  date: { type: 'date' },
};

const Question = ({ field, error }: { field: FormField; error?: string }) => {
  const name = `answers.${field.id}`;
  const { type, label, required, helpText } = field;
  const choices =
    type === 'yes_no'
      ? [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }]
      : (field.options ?? []).map(option => ({ value: option, text: option }));

  return (
    <Field
      name={name} label={label} required={required} helpText={helpText} error={error}
      group={type === 'yes_no' || type === 'multi_select'}
    >
      {aria => {
        if (type === 'long_text') return <textarea id={name} name={name} rows={5} maxLength={5000} required={required} className={INPUT_CLASS} {...aria} />;
        if (type === 'select') {
          return (
            <select id={name} name={name} required={required} defaultValue="" className={INPUT_CLASS} {...aria}>
              <option value="">Select an option</option>
              {choices.map(({ value, text }) => <option key={value} value={value}>{text}</option>)}
            </select>
          );
        }
        if (type === 'yes_no' || type === 'multi_select') {
          return (
            <div className={type === 'yes_no' ? 'flex gap-6' : 'space-y-2'}>
              {choices.map(({ value, text }) => (
                <label key={value} className="flex items-start gap-3 text-gray-800 cursor-pointer">
                  <input type={type === 'yes_no' ? 'radio' : 'checkbox'} name={name} value={value} className={CHOICE_CLASS} {...aria} />
                  <span className="min-w-0 break-words">{text}</span>
                </label>
              ))}
            </div>
          );
        }
        return <input type="text" id={name} name={name} required={required} className={INPUT_CLASS} {...INPUT_PROPS[type]} {...aria} />;
      }}
    </Field>
  );
};

export const ApplicationForm = ({ job }: { job: Job }) => {
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [questions, setQuestions] = useState(() => visibleFields(job.formFields, new FormData()));
  const formRef = useRef<HTMLFormElement>(null);
  const successRef = useRef<HTMLDivElement>(null);

  const showResume = job.resumeMode !== 'hidden';
  const fieldNames = [
    'fullName', 'email', 'phone',
    ...questions.map(field => `answers.${field.id}`),
    ...(showResume ? ['resume'] : []),
    'confirmed',
  ];

  useEffect(() => {
    if (sent) successRef.current?.focus();
  }, [sent]);

  const showErrors = (next: Errors, message: string) => {
    // Rendered before focusing, so a screen reader reads the error along with the field.
    flushSync(() => {
      setErrors(next);
      setFormError(message);
    });
    const first = fieldNames.find(name => next[name]);
    if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sending) return;

    const form = new FormData(e.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const resume = e.currentTarget.querySelector<HTMLInputElement>('[name="resume"]')?.files?.[0];
    const next: Errors = {};

    const badName = nameError(text('fullName'));
    if (badName) next.fullName = badName;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text('email'))) next.email = 'Please enter a valid email address.';
    const badPhone = phoneError(text('phone'));
    if (badPhone) next.phone = badPhone;

    const answers: Record<string, Answer> = {};
    for (const field of questions) {
      const name = `answers.${field.id}`;
      const value = field.type === 'multi_select' ? form.getAll(name).map(String) : text(name);
      const error = answerError(field, value);
      if (error) next[name] = error;
      else if (value.length > 0) answers[field.id] = value;
    }

    const cvError = showResume && resumeError(resume, job.resumeMode === 'required');
    if (cvError) next.resume = cvError;
    if (!form.has('confirmed')) next.confirmed = 'Please confirm that your details are correct.';

    if (Object.keys(next).length > 0) {
      showErrors(next, 'Please check the highlighted fields.');
      return;
    }

    const body = new FormData();
    body.append('fullName', text('fullName'));
    body.append('email', text('email'));
    if (text('phone')) body.append('phone', text('phone'));
    body.append('answers', JSON.stringify(answers));
    if (resume) body.append('resume', resume);
    body.append('confirmed', 'true');
    if (text('leaveBlank')) body.append('leaveBlank', text('leaveBlank'));

    setErrors({});
    setFormError('');
    setSending(true);
    try {
      await api.post(`/careers/${job.slug}/apply`, body);
      setSent(true);
    } catch (err) {
      const response = (err as { response?: { status: number; data?: { message?: string; error?: { message?: string }; errors?: { field: string; message: string }[] } } }).response;
      if (!response) {
        showErrors({}, "We couldn't reach the server. Check your connection and try again. Your answers are still here.");
        return;
      }
      const serverErrors = Array.isArray(response.data?.errors) ? response.data.errors : [];
      const known = serverErrors.filter(error => fieldNames.includes(error.field));
      // The form may have been edited since this page loaded, so an error can be about a field that isn't shown.
      const formChanged = known.length < serverErrors.length;
      showErrors(
        Object.fromEntries(known.map(error => [error.field, error.message])),
        (formChanged && 'This form has changed since you opened it. Copy any long answers, then reload the page and apply again.') ||
          (known.length > 0 && 'Please check the highlighted fields.') ||
          response.data?.message ||
          response.data?.error?.message ||
          FALLBACK_MESSAGES[response.status] ||
          'Something went wrong and your application was not sent. Please try again.',
      );
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div ref={successRef} tabIndex={-1} role="status" className="text-center py-8 outline-none scroll-mt-40">
        <CheckCircle2 className="w-14 h-14 text-primary-500 mx-auto mb-4" aria-hidden="true" />
        <h2 className="text-2xl font-bold text-gray-900 mb-2">Application sent</h2>
        <p className="text-gray-700 break-words">
          Thank you for applying for {job.title}. We'll contact you by email if we'd like to take it further.
        </p>
        <Link to="/careers" className="inline-block mt-6 text-primary-700 font-medium hover:underline">See other open positions</Link>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={handleSubmit}
      onChange={e => {
        const { name } = e.target as unknown as HTMLInputElement;
        if (errors[name]) setErrors({ ...errors, [name]: '' });
        if (job.formFields.some(({ showIf }) => showIf && name === `answers.${showIf.id}`)) {
          setQuestions(visibleFields(job.formFields, new FormData(e.currentTarget)));
        }
      }}
      className="relative space-y-6"
    >
      <h2 className="text-2xl sm:text-3xl font-bold text-gray-900">
        <span className="text-primary-500">Apply</span> for this position
      </h2>

      <Field name="fullName" label="Full name" required error={errors.fullName}>
        {aria => <input type="text" id="fullName" name="fullName" autoComplete="name" maxLength={150} required className={INPUT_CLASS} {...aria} />}
      </Field>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Field name="email" label="Email address" required error={errors.email}>
          {aria => <input type="email" id="email" name="email" autoComplete="email" maxLength={255} required className={INPUT_CLASS} {...aria} />}
        </Field>
        <Field name="phone" label="Phone" error={errors.phone}>
          {aria => <input type="tel" id="phone" name="phone" autoComplete="tel" maxLength={40} className={INPUT_CLASS} {...aria} />}
        </Field>
      </div>

      {questions.map(field => (
        <Question key={field.id} field={field} error={errors[`answers.${field.id}`]} />
      ))}

      {showResume && (
        <Field
          name="resume" label="CV" required={job.resumeMode === 'required'}
          helpText="PDF, DOC or DOCX, up to 5 MB." error={errors.resume}
        >
          {aria => (
            <input
              type="file" id="resume" name="resume" accept=".pdf,.doc,.docx" required={job.resumeMode === 'required'}
              className={`${INPUT_CLASS} text-sm text-gray-700 file:mr-4 file:rounded-full file:border-0 file:bg-primary-50 file:px-4 file:py-2 file:font-medium file:text-primary-800`}
              {...aria}
            />
          )}
        </Field>
      )}

      <div>
        <label className="flex items-start gap-3 text-gray-800 cursor-pointer">
          <input
            type="checkbox" name="confirmed" required className={CHOICE_CLASS}
            aria-invalid={!!errors.confirmed} aria-describedby={errors.confirmed ? 'confirmed-error' : undefined}
          />
          <span>
            I confirm that all the details above are true and correct. I understand that false information can end my application.
            <span className="text-red-600" aria-hidden="true"> *</span>
          </span>
        </label>
        {errors.confirmed && <p id="confirmed-error" className="text-sm text-red-600 mt-2">{errors.confirmed}</p>}
      </div>

      {/* Bots fill every field; people never see this one. The API refuses the form when it is filled. */}
      <div aria-hidden="true" className="absolute -left-[9999px]">
        <input type="text" name="leaveBlank" tabIndex={-1} autoComplete="off" />
      </div>

      <p className="text-sm text-gray-700">
        We use these details only to review your application. See our{' '}
        <Link to="/privacy" target="_blank" className="text-primary-700 font-medium underline">Privacy Policy</Link>.
      </p>

      {formError && <p role="alert" className="text-red-600">{formError}</p>}

      <Button
        type="submit"
        // Not `disabled`: that would drop keyboard focus. handleSubmit ignores a second submit.
        aria-disabled={sending}
        className="aria-disabled:opacity-50 aria-disabled:cursor-not-allowed w-full sm:w-auto rounded-full bg-gradient-to-r from-primary-400 to-primary-500 hover:from-primary-500 hover:to-primary-600 text-white font-semibold px-8 py-3 h-auto text-base"
      >
        {sending ? 'Sending...' : 'Send application'}
      </Button>
    </form>
  );
};
