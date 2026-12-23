import React from 'react';
import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MAX_QUESTIONS, QUESTION_TYPE_LABELS, conditionValues, hasOptions } from '@/lib/careerForm';
import type { JobQuestion, QuestionType } from '@/services/careerService';

export const FIELD_CLASS =
    'mt-1 w-full px-4 py-2 border border-gray-300 rounded-lg bg-white text-sm font-normal text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:bg-gray-100';
export const LABEL_CLASS = 'block text-sm font-medium text-gray-700';

const STANDARD_FIELDS = [
    ['Full name', 'Required'],
    ['Email', 'Required'],
    ['Phone', 'Optional'],
    ['“My details are correct” checkbox', 'Required'],
];

const newQuestion = (): JobQuestion => ({
    // Not crypto.randomUUID: it is missing when the panel is opened over plain http on the network.
    id: `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
    label: '',
    type: 'short_text',
    required: false,
});

const Condition: React.FC<{ question: JobQuestion; earlier: JobQuestion[]; onChange: (showIf: JobQuestion['showIf']) => void }> = ({ question: { showIf }, earlier, onChange }) => {
    const parents = earlier.filter((question) => conditionValues(question).length > 0);
    if (!parents.length && !showIf) return null;
    const parent = parents.find(({ id }) => id === showIf?.id);
    const values = parent ? conditionValues(parent) : [];
    return (
        <div className="grid gap-3 sm:grid-cols-2">
            <label className={LABEL_CLASS}>
                Show only when
                <select
                    value={showIf?.id ?? ''}
                    onChange={(e) => {
                        const next = parents.find(({ id }) => id === e.target.value);
                        onChange(next && { id: next.id, value: conditionValues(next)[0] });
                    }}
                    className={FIELD_CLASS}
                >
                    <option value="">Always</option>
                    {showIf && !parent && <option value={showIf.id}>(question no longer above)</option>}
                    {parents.map(({ id, label }) => <option key={id} value={id}>{label || '(no text yet)'}</option>)}
                </select>
            </label>
            {showIf && parent && (
                <label className={LABEL_CLASS}>
                    is answered with
                    <select value={showIf.value} onChange={(e) => onChange({ id: parent.id, value: e.target.value })} className={FIELD_CLASS}>
                        {!values.includes(showIf.value) && <option value={showIf.value}>(answer no longer there)</option>}
                        {values.map((value) => <option key={value} value={value}>{parent.type === 'yes_no' ? { yes: 'Yes', no: 'No' }[value] : value}</option>)}
                    </select>
                </label>
            )}
        </div>
    );
};

export const CareerFormBuilder: React.FC<{ questions: JobQuestion[]; onChange: (questions: JobQuestion[]) => void }> = ({ questions, onChange }) => {
    const update = (index: number, changes: Partial<JobQuestion>) =>
        onChange(questions.map((question, i) => (i === index ? { ...question, ...changes } : question)));

    const move = (index: number, to: number) => {
        const next = [...questions];
        next.splice(to, 0, ...next.splice(index, 1));
        onChange(next);
    };

    return (
        <div className="space-y-4">
            <ul className="grid gap-2 sm:grid-cols-2">
                {STANDARD_FIELDS.map(([label, note]) => (
                    <li key={label} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm text-gray-700">
                        <Lock className="w-3.5 h-3.5 text-gray-400" aria-hidden="true" />
                        {label}
                        <span className="ml-auto text-xs text-gray-500">{note}</span>
                    </li>
                ))}
            </ul>
            <p className="text-xs text-gray-500">These are asked on every form and cannot be changed. Add your own questions below.</p>

            <ol className="space-y-4">
                {questions.map((question, index) => (
                    <li key={question.id} className="rounded-xl border border-gray-200 p-4 space-y-3" aria-label={`Question ${index + 1}`}>
                        <div className="flex items-center gap-1">
                            <span className="mr-auto text-sm font-semibold text-gray-900">Question {index + 1}</span>
                            <Button type="button" variant="ghost" size="sm" disabled={index === 0} onClick={() => move(index, index - 1)} aria-label={`Move question ${index + 1} up`} title="Move up">
                                <ArrowUp className="w-4 h-4" />
                            </Button>
                            <Button type="button" variant="ghost" size="sm" disabled={index === questions.length - 1} onClick={() => move(index, index + 1)} aria-label={`Move question ${index + 1} down`} title="Move down">
                                <ArrowDown className="w-4 h-4" />
                            </Button>
                            <Button type="button" variant="ghost" size="sm" className="text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => onChange(questions.filter((_, i) => i !== index))} aria-label={`Remove question ${index + 1}`} title="Remove">
                                <Trash2 className="w-4 h-4" />
                            </Button>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-3">
                            <label className={`${LABEL_CLASS} sm:col-span-2`}>
                                Question text
                                <input type="text" value={question.label} onChange={(e) => update(index, { label: e.target.value })} className={FIELD_CLASS} />
                            </label>
                            <label className={LABEL_CLASS}>
                                Answer type
                                <select value={question.type} onChange={(e) => update(index, { type: e.target.value as QuestionType })} className={FIELD_CLASS}>
                                    {Object.entries(QUESTION_TYPE_LABELS).map(([value, label]) => (
                                        <option key={value} value={value}>{label}</option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        {hasOptions(question.type) && (
                            <label className={LABEL_CLASS}>
                                Options (one per line)
                                <textarea
                                    rows={4}
                                    value={(question.options ?? []).join('\n')}
                                    onChange={(e) => update(index, { options: e.target.value.split('\n') })}
                                    className={FIELD_CLASS}
                                />
                            </label>
                        )}
                        {question.type === 'number' && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                {([['min', 'Lowest answer allowed', '0'], ['max', 'Highest answer allowed', 'No limit']] as const).map(([key, label, placeholder]) => (
                                    <label key={key} className={LABEL_CLASS}>
                                        {label}
                                        <input
                                            type="number"
                                            step="any"
                                            placeholder={placeholder}
                                            value={question[key] ?? ''}
                                            onChange={(e) => update(index, { [key]: e.target.value === '' ? undefined : Number(e.target.value) })}
                                            className={FIELD_CLASS}
                                        />
                                    </label>
                                ))}
                                <p className="text-xs text-gray-500 sm:col-span-2">For example 0 to 50 for years of experience. Answers outside these limits are refused.</p>
                            </div>
                        )}
                        <label className={LABEL_CLASS}>
                            Help text (optional)
                            <input type="text" value={question.helpText ?? ''} onChange={(e) => update(index, { helpText: e.target.value })} className={FIELD_CLASS} />
                        </label>
                        <Condition question={question} earlier={questions.slice(0, index)} onChange={(showIf) => update(index, { showIf })} />
                        <label className="inline-flex items-center gap-2 text-sm text-gray-700">
                            <input type="checkbox" checked={question.required} onChange={(e) => update(index, { required: e.target.checked })} />
                            Required
                        </label>
                    </li>
                ))}
            </ol>

            <Button type="button" variant="outline" disabled={questions.length >= MAX_QUESTIONS} onClick={() => onChange([...questions, newQuestion()])}>
                <Plus className="w-4 h-4 mr-2" /> Add question
            </Button>
        </div>
    );
};
