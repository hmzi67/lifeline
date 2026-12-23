import React, { useMemo, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { Button } from '@/components/ui/button';
import { CareerFormBuilder, FIELD_CLASS, LABEL_CLASS } from '@/components/pages/CareerFormBuilder';
import { confirmLeave, useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { EMPLOYMENT_TYPE_LABELS, JOB_STATUS_LABELS, RESUME_MODE_LABELS, jobProblems, toForm, toPayload, type JobForm } from '@/lib/careerForm';
import { careerErrors, careerService, type Job } from '@/services/careerService';

const CARD_CLASS = 'bg-white rounded-2xl shadow-sm border border-gray-100 p-4 sm:p-6 space-y-4';

const PREVIEW_CLASS =
    'mt-1 max-h-[30rem] overflow-auto rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-800 break-words space-y-3 ' +
    '[&_h1]:text-xl [&_h1]:font-bold [&_h2]:text-lg [&_h2]:font-bold [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:text-blue-600 [&_a]:underline';

const optionsOf = (labels: Record<string, string>) =>
    Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>);

export const CareerJobEditor: React.FC<{ job: Job | null; onBack: () => void; onSaved: (message: string) => void }> = ({ job, onBack, onSaved }) => {
    const [initial] = useState(() => toForm(job));
    const [form, setForm] = useState(initial);
    const [errors, setErrors] = useState<string[]>([]);
    const [saving, setSaving] = useState(false);

    useUnsavedChanges(JSON.stringify(form) !== JSON.stringify(initial));

    const previewHtml = useMemo(() => DOMPurify.sanitize(marked.parse(form.description, { async: false })), [form.description]);

    const set = (changes: Partial<JobForm>) => setForm((prev) => ({ ...prev, ...changes }));
    const bind = (key: Exclude<keyof JobForm, 'formFields'>) => ({
        value: form[key],
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => set({ [key]: e.target.value }),
        className: FIELD_CLASS,
    });

    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        setErrors([]);
        setSaving(true);
        try {
            const payload = toPayload(form);
            const problems = jobProblems(payload);
            if (problems.length) {
                setErrors(problems);
                return;
            }
            if (job) await careerService.updateJob(job.id, payload);
            else await careerService.createJob(payload);
            onSaved(job ? 'Job saved.' : 'Job created.');
        } catch (err) {
            setErrors(careerErrors(err));
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={save} noValidate>
            <fieldset disabled={saving} className="min-w-0 space-y-5">
                <button type="button" onClick={async () => (await confirmLeave()) && onBack()} className="inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900">
                    <ArrowLeft className="w-4 h-4" /> All jobs
                </button>

                <section className={CARD_CLASS}>
                    <h2 className="text-lg font-semibold text-gray-900">{job ? `Edit job: ${job.title}` : 'New job'}</h2>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <label className={LABEL_CLASS}>Title<input type="text" {...bind('title')} /></label>
                        <label className={LABEL_CLASS}>Department (optional)<input type="text" {...bind('department')} /></label>
                        <label className={LABEL_CLASS}>Location<input type="text" {...bind('location')} /></label>
                        <label className={LABEL_CLASS}>Employment type<select {...bind('employmentType')}>{optionsOf(EMPLOYMENT_TYPE_LABELS)}</select></label>
                        <label className={LABEL_CLASS}>Status<select {...bind('status')}>{optionsOf(JOB_STATUS_LABELS)}</select></label>
                        <label className={LABEL_CLASS}>
                            Closing date (optional)
                            <input type="date" {...bind('closingDate')} />
                            <span className="text-xs font-normal text-gray-500">Applications close at the end of this day, Pakistan time.</span>
                        </label>
                    </div>
                    <label className={LABEL_CLASS}>
                        Summary
                        <textarea rows={2} {...bind('summary')} />
                        <span className="text-xs font-normal text-gray-500">Shown in the job list. {form.summary.trim().length}/300</span>
                    </label>
                    <div className="grid gap-4 lg:grid-cols-2">
                        <label className={LABEL_CLASS}>
                            Description (Markdown)
                            <textarea rows={16} placeholder={'## About the role\n\n- What you will do'} {...bind('description')} />
                        </label>
                        <div className="min-w-0">
                            <span className={LABEL_CLASS}>Preview</span>
                            <div className={PREVIEW_CLASS} dangerouslySetInnerHTML={{ __html: previewHtml }} />
                        </div>
                    </div>
                </section>

                <section className={CARD_CLASS}>
                    <h2 className="text-lg font-semibold text-gray-900">Application form</h2>
                    <label className={`${LABEL_CLASS} sm:max-w-xs`}>CV upload<select {...bind('resumeMode')}>{optionsOf(RESUME_MODE_LABELS)}</select></label>
                    <CareerFormBuilder questions={form.formFields} onChange={(formFields) => set({ formFields })} />
                </section>

                {errors.length > 0 && (
                    <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">
                        <p className="font-medium">The job was not saved:</p>
                        <ul className="list-disc pl-5">
                            {errors.map((message) => <li key={message}>{message}</li>)}
                        </ul>
                    </div>
                )}

                <Button type="submit" className="bg-gradient-to-r from-blue-500 to-cyan-500 text-white hover:from-blue-600 hover:to-cyan-600">
                    {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    {job ? 'Save changes' : 'Create job'}
                </Button>
            </fieldset>
        </form>
    );
};
