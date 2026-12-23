import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Briefcase, Users } from 'lucide-react';
import { CrudTable, type Column } from '@/components/shared/CrudTable';
import { CareerApplications } from '@/components/pages/CareerApplications';
import { CareerJobEditor } from '@/components/pages/CareerJobEditor';
import { EMPLOYMENT_TYPE_LABELS, JOB_STATUS_LABELS } from '@/lib/careerForm';
import { confirmDialog } from '@/lib/confirmDialog';
import { formatPkDate } from '@/lib/pkTime';
import { careerService, type Job, type JobRow, type JobStatus } from '@/services/careerService';
import { handleApiError } from '@/services/crudService';

const STATUS_STYLES: Record<JobStatus, string> = {
    draft: 'bg-gray-100 text-gray-600',
    published: 'bg-emerald-100 text-emerald-700',
    closed: 'bg-red-100 text-red-700',
};

const ACTION_CLASS = 'px-2.5 py-1 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap';

type View = { name: 'list' } | { name: 'editor'; job: Job | null } | { name: 'applications'; job: Job | null };

const CareersComponent: React.FC = () => {
    const [jobs, setJobs] = useState<JobRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
    const [view, setView] = useState<View>({ name: 'list' });
    const latestOpen = useRef(0);

    const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
        setToast({ msg, type });
        window.setTimeout(() => setToast(null), 3500);
    };

    const fetchJobs = useCallback(async () => {
        setError('');
        try {
            setJobs(await careerService.jobs());
        } catch (err) {
            setError(handleApiError(err));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchJobs();
    }, [fetchJobs]);

    const open = (next: View) => {
        latestOpen.current++;
        setView(next);
    };

    const backToList = () => {
        open({ name: 'list' });
        fetchJobs();
    };

    // Read fresh: saving sends the whole job, so an old copy would undo someone else's edit.
    const handleEdit = async ({ id }: JobRow) => {
        // A late answer must not replace what the admin opened in the meantime.
        const request = ++latestOpen.current;
        try {
            const job = await careerService.job(id);
            if (request === latestOpen.current) open({ name: 'editor', job });
        } catch (err) {
            if (request === latestOpen.current) showToast(handleApiError(err), 'error');
        }
    };

    const handleDelete = async (job: JobRow) => {
        const yes = await confirmDialog({
            title: 'Delete this job?',
            description: `"${job.title}" will be deleted. This cannot be undone.`,
            action: 'Delete',
        });
        if (!yes) return;
        try {
            await careerService.removeJob(job.id);
            showToast('Job deleted.');
            fetchJobs();
        } catch (err) {
            showToast(handleApiError(err), 'error');
        }
    };

    const handleStatus = async (job: JobRow, status: JobStatus) => {
        try {
            await careerService.updateJob(job.id, { status });
            showToast(`"${job.title}" ${status}.`);
            fetchJobs();
        } catch (err) {
            showToast(handleApiError(err), 'error');
        }
    };

    const columns: Column<JobRow>[] = [
        {
            key: 'title',
            label: 'Job',
            render: (value, row) => (
                <div className="min-w-[9rem]">
                    <div className="font-semibold text-gray-900">{value}</div>
                    <div className="text-xs text-gray-500">
                        {[row.department, row.location, EMPLOYMENT_TYPE_LABELS[row.employmentType] ?? row.employmentType].filter(Boolean).join(' · ')}
                    </div>
                </div>
            ),
        },
        {
            key: 'status',
            label: 'Status',
            render: (_value, row) => (
                <div className="flex flex-col items-start gap-1.5">
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${STATUS_STYLES[row.status] ?? ''}`}>{JOB_STATUS_LABELS[row.status] ?? row.status}</span>
                    {row.status === 'published' ? (
                        <button type="button" onClick={() => handleStatus(row, 'closed')} aria-label={`Close ${row.title}`} className={ACTION_CLASS}>Close</button>
                    ) : (
                        <button type="button" onClick={() => handleStatus(row, 'published')} aria-label={`Publish ${row.title}`} className={ACTION_CLASS}>Publish</button>
                    )}
                </div>
            ),
        },
        {
            key: 'closesAt',
            label: 'Closing date',
            render: (_value, row) => (
                <div className="text-sm whitespace-nowrap">
                    {row.closesAt ? formatPkDate(row.closesAt) : 'None'}
                    {row.status === 'published' && row.closesAt && new Date(row.closesAt) <= new Date() && (
                        <div className="text-xs text-red-600">Passed: not on the website</div>
                    )}
                </div>
            ),
        },
        {
            key: 'applicationCount',
            label: 'Applications',
            render: (value, row) => (
                <div className="space-y-1.5 text-sm whitespace-nowrap">
                    <div>
                        <span className="font-semibold text-gray-900">{value}</span>
                        {row.newCount > 0 && <span className="text-xs text-emerald-700"> · {row.newCount} new</span>}
                    </div>
                    <button type="button" onClick={() => open({ name: 'applications', job: row })} aria-label={`View applications for ${row.title}`} className={ACTION_CLASS}>View</button>
                </div>
            ),
        },
    ];

    const stats = [
        { label: 'Published jobs', value: jobs.filter((job) => job.status === 'published').length, gradient: 'bg-gradient-to-br from-green-100 to-emerald-100' },
        { label: 'Applications', value: jobs.reduce((sum, job) => sum + job.applicationCount, 0), gradient: 'bg-gradient-to-br from-blue-100 to-cyan-100' },
        { label: 'New applications', value: jobs.reduce((sum, job) => sum + job.newCount, 0), gradient: 'bg-gradient-to-br from-amber-100 to-orange-100' },
    ];

    return (
        <>
            {toast && (
                <div
                    role="status"
                    className={`fixed top-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-xl shadow-lg text-sm font-semibold text-white ${
                        toast.type === 'success' ? 'bg-teal-500' : 'bg-red-500'
                    }`}
                >
                    {toast.type === 'error' && <AlertCircle className="w-4 h-4" />}
                    {toast.msg}
                </div>
            )}
            {view.name === 'editor' && (
                <CareerJobEditor
                    key={view.job?.id ?? 'new'}
                    job={view.job}
                    onBack={backToList}
                    onSaved={(message) => {
                        showToast(message);
                        backToList();
                    }}
                />
            )}
            {view.name === 'applications' && <CareerApplications job={view.job} onBack={backToList} />}
            {view.name === 'list' && (
                <button
                    type="button"
                    onClick={() => open({ name: 'applications', job: null })}
                    className="mb-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                    <Users className="w-4 h-4" /> All applications
                </button>
            )}
            {view.name === 'list' && (
                <CrudTable
                    data={jobs}
                    columns={columns}
                    loading={loading}
                    error={error}
                    onEdit={handleEdit}
                    onDelete={handleDelete}
                    onAdd={() => open({ name: 'editor', job: null })}
                    title="Careers"
                    description="Jobs on the website's careers page, each with its own application form"
                    icon={Briefcase}
                    searchPlaceholder="Search by title..."
                    emptyMessage="No jobs yet. Add the first one."
                    stats={stats}
                />
            )}
        </>
    );
};

export default CareersComponent;
