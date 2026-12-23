import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import { APPLICATION_STATUS_LABELS } from '@/lib/careerForm';
import { confirmDialog } from '@/lib/confirmDialog';
import { formatPkDateTime } from '@/lib/pkTime';
import { careerService, type ApplicationAnswer, type ApplicationStatus, type Job, type JobApplication } from '@/services/careerService';
import { handleApiError } from '@/services/crudService';

const BUTTON_CLASS =
    'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50';
const SELECT_CLASS = 'px-3 py-2 rounded-xl border border-gray-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

const STATUS_OPTIONS = Object.entries(APPLICATION_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>);

const isWebLink = (value: string) => {
    try {
        return ['http:', 'https:'].includes(new URL(value).protocol);
    } catch {
        return false;
    }
};

const Answer: React.FC<{ answer: ApplicationAnswer }> = ({ answer: { type, value } }) => {
    const text = Array.isArray(value) ? value.join('\n') : String(value ?? '');
    if (!text) return <span className="text-gray-400">No answer</span>;
    if (type === 'yes_no') return <>{text === 'yes' ? 'Yes' : 'No'}</>;
    if (type === 'url' && isWebLink(text)) {
        return <a href={text} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline break-all">{text}</a>;
    }
    return <>{text}</>;
};

const saveFile = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/** One job's applications, or everyone's when `job` is null. */
export const CareerApplications: React.FC<{ job: Job | null; onBack: () => void }> = ({ job, onBack }) => {
    const [rows, setRows] = useState<JobApplication[] | null>(null);
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [status, setStatus] = useState<ApplicationStatus | ''>('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<Set<string>>(new Set());
    const [progress, setProgress] = useState<Record<string, number>>({});
    const latest = useRef(0);

    const load = useCallback(async (cursor?: string) => {
        // Only the newest request may fill the list: an older filter can answer late.
        const request = ++latest.current;
        setLoading(true);
        setError('');
        try {
            const page = await careerService.applications(job?.id, { status: status || undefined, cursor });
            if (request !== latest.current) return;
            setRows((prev) => (cursor ? [...(prev ?? []), ...page.data] : page.data));
            setNextCursor(page.nextCursor);
        } catch (err) {
            if (request === latest.current) setError(handleApiError(err));
        } finally {
            if (request === latest.current) setLoading(false);
        }
    }, [job?.id, status]);

    useEffect(() => {
        setRows(null);
        setNextCursor(null);
        load();
    }, [load]);

    // The newest `load`, for actions that finish after the filter has changed.
    const reload = useRef(load);
    reload.current = load;

    const run = async (id: string, action: () => Promise<void>) => {
        setBusy((prev) => new Set(prev).add(id));
        setError('');
        try {
            await action();
        } catch (err) {
            setError(handleApiError(err));
        } finally {
            setBusy((prev) => {
                const next = new Set(prev);
                next.delete(id);
                return next;
            });
        }
    };

    const changeStatus = async (row: JobApplication, next: ApplicationStatus) => {
        if (next === 'hired' && !(await confirmDialog({
            title: `Select ${row.fullName}?`,
            description: `An email will go to ${row.email} right away, saying they have been selected for "${row.job.title}".`,
            action: 'Select and send email',
            safe: true,
        }))) return;
        run(row.id, async () => {
            const { data: updated, emailSent } = await careerService.updateApplication(row.id, next);
            setRows((prev) => prev?.map((r) => (r.id === row.id ? { ...r, status: updated.status } : r)) ?? prev);
            // The row may no longer match the filter, and "load more" may be counting from it.
            if (status) await reload.current();
            if (emailSent === false) setError(`${row.fullName} is selected, but the email may not have been sent. Please write to ${row.email} yourself.`);
        });
    };

    const remove = async (row: JobApplication) => {
        const yes = await confirmDialog({
            title: 'Delete this application?',
            description: `${row.fullName}'s application${row.resume ? ' and CV' : ''} will be deleted. This cannot be undone.`,
            action: 'Delete',
        });
        if (!yes) return;
        run(row.id, async () => {
            await careerService.removeApplication(row.id);
            setRows((prev) => prev?.filter((r) => r.id !== row.id) ?? prev);
            await reload.current();
        });
    };

    const download = (row: JobApplication) =>
        run(row.id, async () => {
            const { fileName, size } = row.resume!;
            const show = (loaded: number) => setProgress((prev) => ({ ...prev, [row.id]: Math.min(100, Math.floor((loaded / size) * 100)) }));
            show(0);
            try {
                saveFile(await careerService.resume(row.id, show), fileName);
            } finally {
                setProgress(({ [row.id]: _done, ...rest }) => rest);
            }
        });

    const downloadList = () =>
        run('list', async () =>
            saveFile(await careerService.exportApplications({ jobId: job?.id, status: status || undefined }), `${['applications', job?.slug, status].filter(Boolean).join('-')}.csv`));

    return (
        <div className="space-y-5">
            {/* Fixed: the row whose action failed may be far down the page. */}
            {error && (
                <div className="fixed top-6 right-6 z-50 flex items-center gap-2 max-w-[calc(100vw-3rem)] px-4 py-3 rounded-xl shadow-lg bg-red-500 text-sm font-semibold text-white">
                    <p role="alert">{error}</p>
                    <button type="button" onClick={() => setError('')} aria-label="Dismiss">
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}
            <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900">
                <ArrowLeft className="w-4 h-4" /> All jobs
            </button>

            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
                <h2 className="text-lg font-semibold text-gray-900">{job ? `Applications: ${job.title}` : 'All applications'}</h2>
                <div className="flex flex-wrap items-center gap-2">
                    <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as ApplicationStatus | '')} className={SELECT_CLASS}>
                        <option value="">All statuses</option>
                        {STATUS_OPTIONS}
                    </select>
                    <button type="button" onClick={() => load()} disabled={loading} className={BUTTON_CLASS}>
                        <RefreshCw className="w-4 h-4" /> Refresh
                    </button>
                    <button type="button" onClick={downloadList} disabled={busy.has('list') || !rows?.length} title="Opens in Excel or Google Sheets" className={BUTTON_CLASS}>
                        <Download className="w-4 h-4" /> Download list
                    </button>
                </div>
            </div>

            {rows?.length === 0 && !loading && (
                <p className="bg-white rounded-2xl border border-gray-100 px-5 py-10 text-center text-sm text-gray-500">
                    {status ? 'No applications with this status.' : 'No applications yet.'}
                </p>
            )}

            <ul className="space-y-4">
                {rows?.map((row) => (
                    <li key={row.id} className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 text-sm">
                                <h3 className="font-semibold text-gray-900 break-words">{row.fullName}</h3>
                                <a href={`mailto:${row.email}`} className="text-blue-600 hover:underline break-all">{row.email}</a>
                                {row.phone && <div className="text-gray-700">{row.phone}</div>}
                                {!job && <div className="text-gray-700 break-words">Applied for {row.job.title}</div>}
                                <div className="text-xs text-gray-500">Applied {formatPkDateTime(row.createdAt)} (PKT)</div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <select
                                    aria-label={`Status of ${row.fullName}`}
                                    value={row.status}
                                    disabled={busy.has(row.id)}
                                    onChange={(e) => changeStatus(row, e.target.value as ApplicationStatus)}
                                    className={SELECT_CLASS}
                                >
                                    {STATUS_OPTIONS}
                                </select>
                                {row.resume ? (
                                    <button type="button" disabled={busy.has(row.id)} onClick={() => download(row)} title={row.resume.fileName} aria-label={`Download CV of ${row.fullName}`} className={BUTTON_CLASS}>
                                        {row.id in progress
                                            ? <><Loader2 className="w-4 h-4 animate-spin" /> Downloading {progress[row.id]}%</>
                                            : <><Download className="w-4 h-4" /> CV</>}
                                    </button>
                                ) : (
                                    <span className="text-xs text-gray-500">No CV</span>
                                )}
                                <button type="button" disabled={busy.has(row.id)} onClick={() => remove(row)} title="Delete" aria-label={`Delete application of ${row.fullName}`} className={`${BUTTON_CLASS} text-red-600`}>
                                    <Trash2 className="w-4 h-4" />
                                </button>
                            </div>
                        </div>
                        {row.answers.length > 0 && (
                            <details>
                                <summary className="cursor-pointer text-sm font-medium text-gray-700">Answers ({row.answers.length})</summary>
                                <dl className="mt-3 space-y-3 text-sm">
                                    {row.answers.map((answer) => (
                                        <div key={answer.id}>
                                            <dt className="text-gray-500 break-words">{answer.label}</dt>
                                            <dd className="text-gray-900 whitespace-pre-wrap break-words"><Answer answer={answer} /></dd>
                                        </div>
                                    ))}
                                </dl>
                            </details>
                        )}
                    </li>
                ))}
            </ul>

            {loading ? (
                <div className="flex justify-center py-6" role="status" aria-label="Loading">
                    <Loader2 className="w-6 h-6 animate-spin text-cyan-500" />
                </div>
            ) : (
                nextCursor && <button type="button" onClick={() => load(nextCursor)} className={BUTTON_CLASS}>Load more</button>
            )}
        </div>
    );
};
