import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    AlertCircle,
    ArrowLeft,
    Award,
    Clock,
    FileText,
    Loader2,
    MapPin,
    RefreshCw,
    Search,
    Send,
    ToggleLeft,
    ToggleRight,
} from 'lucide-react';
import { CrudTable, type Column } from '@/components/shared/CrudTable';
import { FormModal, type FormField } from '@/components/shared/FormModal';
import { handleApiError } from '@/services/crudService';
import {
    certificateEventService,
    type CertificateEvent,
    type CertificateStatus,
    type EventCertificate,
} from '@/services/certificateEventService';
import { formatPkDate, formatPkDateTime, formatPkWindow, isoToPk, isWithinWindow, pkToIso } from '@/lib/pkTime';
import { confirmDialog } from '@/lib/confirmDialog';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const DEFAULT_GRACE_MINUTES = 120;
const MAX_GRACE_MINUTES = 720;
const MAX_SHARE_MESSAGE = 280;

type Phase = 'off' | 'upcoming' | 'live' | 'grace' | 'ended';

/** Where an event stands right now. Certificates go out only in "live" and "grace". */
const eventPhase = (event: CertificateEvent, now = new Date()): Phase => {
    if (!event.isActive) return 'off';
    if (isWithinWindow(event.startsAt, event.endsAt, now)) return 'live';
    const t = now.getTime();
    if (t < new Date(event.startsAt).getTime()) return 'upcoming';
    if (t <= new Date(event.endsAt).getTime() + event.graceMinutes * 60_000) return 'grace';
    return 'ended';
};

const PHASE_NOTES: Record<Exclude<Phase, 'off'>, { text: string; className: string }> = {
    live: { text: 'Live now', className: 'text-emerald-600' },
    grace: { text: 'Grace period', className: 'text-amber-600' },
    upcoming: { text: 'Not started yet', className: 'text-gray-500' },
    ended: { text: 'Ended: switch it off', className: 'text-red-600' },
};

const STATUS_STYLES: Record<CertificateStatus, string> = {
    sent: 'bg-emerald-100 text-emerald-700',
    pending: 'bg-amber-100 text-amber-700',
    failed: 'bg-red-100 text-red-700',
};

/** The code printed on the certificate: LL-<year of the event in PKT>-<number, 6 digits>. */
export const certificateCode = (number: number, eventStartsAt: string) =>
    `LL-${isoToPk(eventStartsAt).date.slice(0, 4)}-${String(number).padStart(6, '0')}`;

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** Opens the sample certificate in a new tab. The tab is opened before the download so popup blockers allow it. */
const openPreview = async (eventId: string) => {
    const tab = window.open('', '_blank');
    try {
        const blob = await certificateEventService.previewPdf(eventId);
        const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        if (tab) tab.location.href = url;
        else window.open(url, '_blank');
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
        tab?.close();
        throw err;
    }
};

// ─── Certificates of one event ────────────────────────────────────────────────

export const EventCertificatesView: React.FC<{ event: CertificateEvent; onBack: () => void }> = ({ event, onBack }) => {
    const [rows, setRows] = useState<EventCertificate[] | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [resending, setResending] = useState<Set<string>>(new Set());
    const [query, setQuery] = useState('');

    const load = useCallback(async () => {
        try {
            setRows(await certificateEventService.certificates(event.id));
            setError('');
        } catch (err) {
            setError(handleApiError(err));
        }
    }, [event.id]);

    useEffect(() => {
        load();
    }, [load]);

    // Emails still waiting go out in the background: follow them until they settle.
    const waiting = !!rows?.some((row) => row.status === 'pending');
    useEffect(() => {
        if (!waiting) return;
        const timer = window.setInterval(load, 10_000);
        return () => window.clearInterval(timer);
    }, [waiting, load]);

    const resend = async (row: EventCertificate) => {
        if (row.status === 'sent') {
            const yes = await confirmDialog({
                title: 'Send this certificate again?',
                description: `${row.name}'s certificate will be sent to ${row.email} again.`,
                action: 'Send again',
                safe: true,
            });
            if (!yes) return;
        }
        setResending((prev) => new Set(prev).add(row.id));
        setError('');
        setNotice('');
        try {
            const updated = await certificateEventService.resend(event.id, row.id);
            if (updated) setRows((prev) => prev?.map((r) => (r.id === row.id ? updated : r)) ?? prev);
            if (updated?.status === 'failed') setError(`Could not send to ${row.email}: ${updated.lastError ?? 'unknown error'}`);
            else setNotice(updated?.status === 'pending' ? `Queued again for ${row.email}.` : `Certificate sent to ${row.email}.`);
        } catch (err) {
            setError(handleApiError(err));
        } finally {
            setResending((prev) => {
                const next = new Set(prev);
                next.delete(row.id);
                return next;
            });
        }
    };

    const preview = async () => {
        setError('');
        try {
            await openPreview(event.id);
        } catch (err) {
            setError(handleApiError(err));
        }
    };

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!rows || !q) return rows ?? [];
        return rows.filter((row) =>
            [row.name, row.email, certificateCode(row.number, event.startsAt)].some((v) => String(v ?? '').toLowerCase().includes(q)),
        );
    }, [rows, query, event.startsAt]);

    const counts = useMemo(
        () => ({
            sent: rows?.filter((r) => r.status === 'sent').length ?? event.sentCount,
            pending: rows?.filter((r) => r.status === 'pending').length ?? event.pendingCount,
            failed: rows?.filter((r) => r.status === 'failed').length ?? event.failedCount,
        }),
        [rows, event],
    );

    return (
        <div className="space-y-5">
            <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900">
                <ArrowLeft className="w-4 h-4" /> All events
            </button>

            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
                <div className="min-w-0">
                    <h2 className="text-lg font-semibold text-gray-900">{event.name}</h2>
                    <p className="text-sm text-gray-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{event.venue}</span>
                        <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {formatPkDate(event.startsAt)} · {formatPkWindow(event.startsAt, event.endsAt)}
                        </span>
                    </p>
                </div>

                <div className="flex flex-wrap gap-6 text-sm">
                    <div>
                        <div className="text-gray-500 text-xs">Certificates</div>
                        <div className="font-medium">{rows?.length ?? event.certificateCount}</div>
                    </div>
                    <div>
                        <div className="text-gray-500 text-xs">Sent</div>
                        <div className="font-medium text-emerald-700">{counts.sent}</div>
                    </div>
                    <div>
                        <div className="text-gray-500 text-xs">Waiting</div>
                        <div className="font-medium text-amber-700">{counts.pending}</div>
                    </div>
                    <div>
                        <div className="text-gray-500 text-xs">Failed</div>
                        <div className="font-medium text-red-700">{counts.failed}</div>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 text-sm text-gray-700 hover:bg-gray-50">
                        <RefreshCw className="w-4 h-4" /> Refresh
                    </button>
                    <button type="button" onClick={preview} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 text-sm text-gray-700 hover:bg-gray-50">
                        <FileText className="w-4 h-4" /> Preview PDF
                    </button>
                    <div className="relative ml-auto">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search name or email..."
                            className="pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                    </div>
                </div>

                {notice && <p className="text-sm text-emerald-700">{notice}</p>}
                {error && <p className="text-sm text-red-600">{error}</p>}
            </div>

            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-x-auto">
                {!rows ? (
                    <div className="flex justify-center py-10">
                        {error ? null : <Loader2 className="w-6 h-6 animate-spin text-cyan-500" />}
                    </div>
                ) : shown.length === 0 ? (
                    <p className="px-5 py-10 text-center text-sm text-gray-500">
                        {rows.length === 0 ? 'No certificates yet. They appear here as people finish onboarding during the event.' : 'No one matches that search.'}
                    </p>
                ) : (
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                            <tr>
                                <th className="px-5 py-3">Name</th>
                                <th className="px-5 py-3">Email</th>
                                <th className="px-5 py-3">Issued (PKT)</th>
                                <th className="px-5 py-3">Status</th>
                                <th className="px-5 py-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {shown.map((row) => {
                                const busy = resending.has(row.id);
                                return (
                                    <tr key={row.id} className="align-top">
                                        <td className="px-5 py-3">
                                            <div className="font-medium text-gray-900 break-words">{row.name}</div>
                                            <div className="font-mono text-xs text-gray-400">{certificateCode(row.number, event.startsAt)}</div>
                                        </td>
                                        <td className="px-5 py-3 text-gray-700 break-all">{row.email}</td>
                                        <td className="px-5 py-3 text-gray-600 whitespace-nowrap">
                                            {formatPkDateTime(row.createdAt)}
                                            {row.sentAt && <div className="text-xs text-gray-400">Sent {formatPkDateTime(row.sentAt)}</div>}
                                        </td>
                                        <td className="px-5 py-3 max-w-xs">
                                            <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium capitalize ${STATUS_STYLES[row.status] ?? 'bg-gray-100 text-gray-600'}`}>
                                                {row.status}
                                            </span>
                                            {row.attempts > 1 && <span className="ml-2 text-xs text-gray-400">{plural(row.attempts, 'try', 'tries')}</span>}
                                            {row.status === 'failed' && row.lastError && (
                                                <p className="mt-1 text-xs text-red-600 break-words">{row.lastError}</p>
                                            )}
                                        </td>
                                        <td className="px-5 py-3 text-right">
                                            <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() => resend(row)}
                                                aria-label={`Resend to ${row.email}`}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                                            >
                                                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                                                {busy ? 'Sending...' : 'Resend'}
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
};

// ─── Events list ──────────────────────────────────────────────────────────────

const CertificateEventComponent: React.FC = () => {
    const [events, setEvents] = useState<CertificateEvent[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingEvent, setEditingEvent] = useState<CertificateEvent | null>(null);
    const [openEvent, setOpenEvent] = useState<CertificateEvent | null>(null);
    const [previewing, setPreviewing] = useState<string | null>(null);

    const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
        setToast({ msg, type });
        window.setTimeout(() => setToast(null), 3500);
    };

    const fetchEvents = useCallback(async () => {
        setError('');
        try {
            setEvents(await certificateEventService.list());
        } catch (err) {
            setError(handleApiError(err));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchEvents();
    }, [fetchEvents]);

    const handleCreate = () => {
        setEditingEvent(null);
        setIsModalOpen(true);
    };

    const handleEdit = (event: CertificateEvent) => {
        setEditingEvent(event);
        setIsModalOpen(true);
    };

    const handleDelete = async (event: CertificateEvent) => {
        const yes = await confirmDialog({
            title: 'Delete this event?',
            description: `"${event.name}" will be deleted. This cannot be undone.`,
            action: 'Delete',
        });
        if (!yes) return;
        try {
            await certificateEventService.remove(event.id);
            showToast('Event deleted.');
            fetchEvents();
        } catch (err: any) {
            const message = handleApiError(err);
            // Events that already issued certificates are kept; switching them off is the way out.
            showToast(
                err?.response?.status === 409 && !/switch|turn/i.test(message)
                    ? `${message} Switch the event off instead.`
                    : message,
                'error',
            );
        }
    };

    const handleToggleActive = async (event: CertificateEvent) => {
        try {
            await certificateEventService.update(event.id, { isActive: !event.isActive });
            showToast(event.isActive ? `"${event.name}" switched off.` : `"${event.name}" switched on.`);
            fetchEvents();
        } catch (err) {
            showToast(handleApiError(err), 'error');
        }
    };

    const handlePreview = async (event: CertificateEvent) => {
        setPreviewing(event.id);
        try {
            await openPreview(event.id);
        } catch (err) {
            showToast(handleApiError(err), 'error');
        } finally {
            setPreviewing(null);
        }
    };

    const handleSubmit = async (data: Record<string, any>) => {
        const name = String(data.name ?? '').trim();
        const venue = String(data.venue ?? '').trim();
        if (!name || !venue) throw new Error('Enter the event name and venue.');
        if (!data.date || !data.startTime || !data.endTime) throw new Error('Pick the date, start time and end time.');

        const startsAt = pkToIso(data.date, data.startTime);
        const endsAt = pkToIso(data.date, data.endTime);
        if (new Date(endsAt) <= new Date(startsAt)) throw new Error('The end time must be after the start time.');

        const grace = Number(data.graceMinutes);
        const graceMinutes = Number.isFinite(grace) ? Math.round(grace) : 0;
        if (graceMinutes < 0 || graceMinutes > MAX_GRACE_MINUTES) {
            throw new Error(`Grace minutes must be between 0 and ${MAX_GRACE_MINUTES}.`);
        }

        const shareMessage = String(data.shareMessage ?? '').trim();
        if (shareMessage.length > MAX_SHARE_MESSAGE) {
            throw new Error(`The share message can be at most ${MAX_SHARE_MESSAGE} characters (now ${shareMessage.length}).`);
        }

        const payload = {
            name,
            venue,
            startsAt,
            endsAt,
            graceMinutes,
            isActive: data.isActive !== 'false',
            shareMessage: shareMessage || null,
        };

        try {
            if (editingEvent) await certificateEventService.update(editingEvent.id, payload);
            else await certificateEventService.create(payload);
        } catch (err) {
            // Show the server's reason (e.g. "endsAt must be after startsAt"), not "status code 400".
            throw new Error(handleApiError(err));
        }
        showToast(editingEvent ? 'Event saved.' : 'Event created.');
        fetchEvents();
    };

    // ─── Table Columns ────────────────────────────────────────────────────────

    const columns: Column<CertificateEvent>[] = [
        {
            key: 'name',
            label: 'Event',
            render: (value) => (
                <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center flex-shrink-0">
                        <Award className="w-4 h-4 text-white" />
                    </div>
                    <span className="font-semibold text-gray-900 inline-block min-w-[9rem]">{value}</span>
                </div>
            ),
        },
        {
            key: 'venue',
            label: 'Venue',
            render: (value) => <div className="text-sm text-gray-700 min-w-[7rem]">{value}</div>,
        },
        {
            key: 'startsAt',
            label: 'When (PKT)',
            render: (_value, row) => (
                <div className="text-sm">
                    <div className="font-medium text-gray-900 whitespace-nowrap">{formatPkDate(row.startsAt)}</div>
                    <div className="text-xs text-gray-500 whitespace-nowrap">{formatPkWindow(row.startsAt, row.endsAt)}</div>
                    {row.graceMinutes > 0 && <div className="text-xs text-gray-400 whitespace-nowrap">+{row.graceMinutes} min grace</div>}
                </div>
            ),
        },
        {
            key: 'isActive',
            label: 'Status',
            render: (value, row) => {
                const phase = eventPhase(row);
                const note = phase === 'off' ? null : PHASE_NOTES[phase];
                return (
                    <div className="flex flex-col items-start gap-1">
                        <button
                            type="button"
                            onClick={() => handleToggleActive(row)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                                value ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                            }`}
                        >
                            {value ? <ToggleRight className="w-3.5 h-3.5" /> : <ToggleLeft className="w-3.5 h-3.5" />}
                            {value ? 'On' : 'Off'}
                        </button>
                        {note && (
                            <span className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${note.className}`}>
                                {phase === 'live' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
                                {note.text}
                            </span>
                        )}
                    </div>
                );
            },
        },
        {
            key: 'certificateCount',
            label: 'Certificates',
            render: (value, row) => (
                <div className="text-sm space-y-1.5">
                    <div>
                        <span className="font-semibold text-gray-900">{value}</span>
                        <span className="text-xs text-gray-500 whitespace-nowrap">
                            {' '}· {row.sentCount} sent
                            {row.failedCount > 0 && <span className="text-red-600"> · {row.failedCount} failed</span>}
                            {row.pendingCount > 0 && <span className="text-amber-600"> · {row.pendingCount} waiting</span>}
                        </span>
                    </div>
                    <div className="flex gap-1.5">
                        <button
                            type="button"
                            onClick={() => setOpenEvent(row)}
                            className="px-2.5 py-1 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50"
                        >
                            View
                        </button>
                        <button
                            type="button"
                            disabled={previewing === row.id}
                            onClick={() => handlePreview(row)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 whitespace-nowrap"
                        >
                            {previewing === row.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                            Preview PDF
                        </button>
                    </div>
                </div>
            ),
        },
    ];

    // ─── Form ─────────────────────────────────────────────────────────────────

    const formFields = useMemo<FormField[]>(
        () => [
            { name: 'name', label: 'Event name', type: 'text', required: true, placeholder: 'e.g. LifeLine Health Drive – FAST Lahore' },
            { name: 'venue', label: 'Venue', type: 'text', required: true, placeholder: 'e.g. FAST NUCES, Lahore campus' },
            { name: 'date', label: 'Date', type: 'date', required: true, hint: 'All times are Pakistan time (PKT).' },
            { name: 'startTime', label: 'Start time (PKT)', type: 'time', required: true },
            { name: 'endTime', label: 'End time (PKT)', type: 'time', required: true },
            {
                name: 'graceMinutes',
                label: 'Grace minutes',
                type: 'number',
                required: false,
                min: 0,
                max: MAX_GRACE_MINUTES,
                placeholder: String(DEFAULT_GRACE_MINUTES),
                hint: 'How long after the end people can still finish onboarding and get a certificate. Empty means 0.',
            },
            {
                name: 'shareMessage',
                label: 'Share message (optional)',
                type: 'textarea',
                required: false,
                rows: 3,
                placeholder: 'e.g. Share your photo and tag @lifeline',
                hint: `Shown with the certificate. Up to ${MAX_SHARE_MESSAGE} characters.`,
            },
            {
                name: 'isActive',
                label: 'Status',
                type: 'select',
                required: false,
                options: [
                    { value: 'true', label: 'On' },
                    { value: 'false', label: 'Off' },
                ],
                hint: 'Certificates are sent only while the event is on and inside its time window (plus grace).',
            },
        ],
        [],
    );

    // Memoized: the form resets whenever this changes, so it must not be rebuilt on every render.
    const initialData = useMemo(() => {
        if (!editingEvent) {
            return {
                date: isoToPk(new Date().toISOString()).date,
                startTime: '13:00',
                endTime: '15:00',
                graceMinutes: DEFAULT_GRACE_MINUTES,
                isActive: 'true',
            };
        }
        const start = isoToPk(editingEvent.startsAt);
        return {
            name: editingEvent.name,
            venue: editingEvent.venue,
            date: start.date,
            startTime: start.time,
            endTime: isoToPk(editingEvent.endsAt).time,
            graceMinutes: editingEvent.graceMinutes,
            shareMessage: editingEvent.shareMessage ?? '',
            isActive: String(editingEvent.isActive),
        };
    }, [editingEvent]);

    // ─── Stats ────────────────────────────────────────────────────────────────

    const stats = [
        { label: 'Events', value: events.length, gradient: 'bg-gradient-to-br from-amber-100 to-orange-100' },
        { label: 'Live now', value: events.filter((e) => eventPhase(e) === 'live').length, gradient: 'bg-gradient-to-br from-green-100 to-emerald-100' },
        { label: 'Certificates sent', value: events.reduce((sum, e) => sum + e.sentCount, 0), gradient: 'bg-gradient-to-br from-blue-100 to-cyan-100' },
        { label: 'Failed', value: events.reduce((sum, e) => sum + e.failedCount, 0), gradient: 'bg-gradient-to-br from-red-100 to-rose-100' },
    ];

    const renderToast = () =>
        toast && (
            <div
                role="status"
                className={`fixed top-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-xl shadow-lg text-sm font-semibold text-white ${
                    toast.type === 'success' ? 'bg-teal-500' : 'bg-red-500'
                }`}
            >
                {toast.type === 'error' && <AlertCircle className="w-4 h-4" />}
                {toast.msg}
            </div>
        );

    if (openEvent) {
        return (
            <>
                {renderToast()}
                <EventCertificatesView
                    event={openEvent}
                    onBack={() => {
                        setOpenEvent(null);
                        fetchEvents();
                    }}
                />
            </>
        );
    }

    return (
        <>
            {renderToast()}
            <CrudTable
                data={events}
                columns={columns}
                loading={loading}
                error={error}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onAdd={handleCreate}
                title="Event Certificates"
                description="Campus sign-up events: everyone who signs up and finishes onboarding during the event gets a Certificate of Participation by email"
                icon={Award}
                searchPlaceholder="Search events..."
                emptyMessage="No events yet. Create one for the next campus visit."
                stats={stats}
            />

            <FormModal
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                onSubmit={handleSubmit}
                title={editingEvent ? `Edit Event: ${editingEvent.name}` : 'Create Event'}
                fields={formFields}
                initialData={initialData}
                submitLabel={editingEvent ? 'Save Changes' : 'Create Event'}
            />
        </>
    );
};

export default CertificateEventComponent;
