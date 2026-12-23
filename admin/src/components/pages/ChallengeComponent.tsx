import React, { useState, useEffect, useCallback } from 'react';
import {
    Target, CheckCircle, XCircle, Clock, AlertCircle,
    User, ChevronDown, ChevronUp, Loader2, Flag,
} from 'lucide-react';
import { CrudTable, type Column } from '@/components/shared/CrudTable';
import { FormModal, type FormField } from '@/components/shared/FormModal';
import { CrudService, handleApiError } from '@/services/crudService';
import api from '@/lib/axios';
import { Button } from '@/components/ui/button';
import { confirmDialog } from '@/lib/confirmDialog';

// What a paid challenge can cost, in USD. Each price is an App Store product (challenge_usd_<price>),
// so only these can be sold on iOS; keep in step with CHALLENGE_PRICES in the API.
const CHALLENGE_PRICES = [1, 2, 3, 5, 7, 10, 14, 15, 20, 21, 25, 30, 40, 50, 60, 75, 90, 100];

const ENTRY_FEE_OPTIONS = [
    { value: '0', label: 'Free' },
    ...CHALLENGE_PRICES.map(usd => ({ value: String(usd), label: `$${usd}` })),
];

interface Challenge {
    id: string;
    name: string | null;
    purpose: string | null;
    description: string | null;
    status: string | null;
    approvalStatus: string;
    rejectionReason: string | null;
    submittedById: string | null;
    image: string | null;
    videoUrl: string | null;
    startDate: string | null;
    endDate: string | null;
    durationDays?: number | null;
    dailyFee?: string | number | null;
    entryFee?: string | number | null;
    challengeExercises?: { exerciseId: string }[];
    challengeDiets?: { dietId: string }[];
    submittedBy?: {
        id: string;
        username: string | null;
        email: string;
        profileImage: string | null;
    } | null;
}

const challengeService = new CrudService<Challenge>('/challenges');

// ── Approval badge ────────────────────────────────────────────────────────────
const ApprovalBadge: React.FC<{ status: string }> = ({ status }) => {
    const map: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
        PENDING: { label: 'Pending', cls: 'bg-yellow-100 text-yellow-800', icon: <Clock className="w-3 h-3" /> },
        APPROVED: { label: 'Approved', cls: 'bg-green-100 text-green-800', icon: <CheckCircle className="w-3 h-3" /> },
        REJECTED: { label: 'Rejected', cls: 'bg-red-100 text-red-800', icon: <XCircle className="w-3 h-3" /> },
    };
    const cfg = map[status] ?? map['PENDING'];
    return (
        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${cfg.cls}`}>
            {cfg.icon}{cfg.label}
        </span>
    );
};

// ── Reject modal ──────────────────────────────────────────────────────────────
const RejectModal: React.FC<{
    /** What is being rejected, shown in quotes unless `subject` is given. */
    challenge?: Challenge;
    title?: string;
    subject?: string;
    onConfirm: (reason: string) => void;
    onCancel: () => void;
    loading: boolean;
}> = ({ challenge, title = 'Reject Challenge', subject, onConfirm, onCancel, loading }) => {
    const [reason, setReason] = useState('');
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
            <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-md mx-4">
                <div className="flex items-center gap-3 mb-4">
                    <div className="p-2 bg-red-100 rounded-xl"><XCircle className="w-5 h-5 text-red-600" /></div>
                    <h3 className="text-xl font-bold text-gray-900">{title}</h3>
                </div>
                <p className="text-sm text-gray-600 mb-4">
                    Rejecting <span className="font-semibold">{subject ?? <>&ldquo;{challenge?.name}&rdquo;</>}</span>. Optionally provide a reason.
                </p>
                <textarea
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                    rows={3}
                    placeholder="Reason for rejection (optional)…"
                    className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-red-400 focus:border-transparent outline-none resize-none text-sm"
                />
                <div className="flex justify-end gap-3 mt-5">
                    <Button variant="outline" onClick={onCancel} disabled={loading}>Cancel</Button>
                    <Button onClick={() => onConfirm(reason)} disabled={loading} className="bg-red-600 hover:bg-red-700 text-white">
                        {loading && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                        Reject
                    </Button>
                </div>
            </div>
        </div>
    );
};

// ── Approval Requests Tab ─────────────────────────────────────────────────────
const ApprovalRequestsTab: React.FC = () => {
    const [pending, setPending] = useState<Challenge[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [actionLoading, setActionLoading] = useState<string | null>(null);
    const [rejectingChallenge, setRejectingChallenge] = useState<Challenge | null>(null);
    const [expandedId, setExpandedId] = useState<string | null>(null);

    const fetchPending = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/challenges/approvals/pending');
            const data = res.data?.data;
            setPending(Array.isArray(data?.challenges) ? data.challenges : []);
        } catch (err: any) {
            setError(handleApiError(err));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchPending(); }, [fetchPending]);

    const handleApprove = async (challenge: Challenge) => {
        setActionLoading(challenge.id);
        try {
            await api.patch(`/challenges/${challenge.id}/approval`, { action: 'approve' });
            fetchPending();
        } catch (err: any) {
            alert(handleApiError(err));
        } finally {
            setActionLoading(null);
        }
    };

    const handleRejectConfirm = async (reason: string) => {
        if (!rejectingChallenge) return;
        setActionLoading(rejectingChallenge.id);
        try {
            await api.patch(`/challenges/${rejectingChallenge.id}/approval`, { action: 'reject', rejectionReason: reason });
            setRejectingChallenge(null);
            fetchPending();
        } catch (err: any) {
            alert(handleApiError(err));
        } finally {
            setActionLoading(null);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[300px]">
                <div className="text-center space-y-3">
                    <Loader2 className="w-10 h-10 animate-spin text-yellow-500 mx-auto" />
                    <p className="text-gray-500">Loading approval requests…</p>
                </div>
            </div>
        );
    }

    return (
        <>
            {rejectingChallenge && (
                <RejectModal
                    challenge={rejectingChallenge}
                    onConfirm={handleRejectConfirm}
                    onCancel={() => setRejectingChallenge(null)}
                    loading={actionLoading === rejectingChallenge.id}
                />
            )}

            {error && (
                <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl flex items-center gap-3">
                    <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
                    <p className="text-sm font-medium text-red-600">{error}</p>
                </div>
            )}

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-8">
                <div className="bg-gradient-to-br from-yellow-100 to-orange-100 rounded-xl p-5">
                    <p className="text-sm font-medium text-gray-600 mb-1">Pending Requests</p>
                    <p className="text-3xl font-bold text-gray-900">{pending.length}</p>
                </div>
                <div className="bg-gradient-to-br from-blue-100 to-cyan-100 rounded-xl p-5">
                    <p className="text-sm font-medium text-gray-600 mb-1">User Submitted</p>
                    <p className="text-3xl font-bold text-gray-900">{pending.filter(c => c.submittedById).length}</p>
                </div>
                <div className="bg-gradient-to-br from-purple-100 to-pink-100 rounded-xl p-5">
                    <p className="text-sm font-medium text-gray-600 mb-1">Awaiting Review</p>
                    <p className="text-3xl font-bold text-gray-900">{pending.length}</p>
                </div>
            </div>

            {pending.length === 0 ? (
                <div className="bg-gradient-to-br from-green-50 to-emerald-50 border border-green-200 rounded-2xl p-12 text-center">
                    <CheckCircle className="w-16 h-16 text-green-400 mx-auto mb-4" />
                    <p className="text-gray-700 text-lg font-semibold">All caught up!</p>
                    <p className="text-gray-500 text-sm mt-1">No pending approval requests right now.</p>
                </div>
            ) : (
                <div className="space-y-4">
                    {pending.map(challenge => {
                        const isExpanded = expandedId === challenge.id;
                        const isActioning = actionLoading === challenge.id;
                        return (
                            <div key={challenge.id} className="bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md transition-shadow duration-200">
                                <div className="flex items-start justify-between p-5 gap-4">
                                    <div className="flex items-start gap-4 flex-1 min-w-0">
                                        <div className="p-2.5 bg-gradient-to-br from-yellow-100 to-orange-100 rounded-xl flex-shrink-0">
                                            <Target className="w-5 h-5 text-yellow-600" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <p className="font-semibold text-gray-900">{challenge.name || '—'}</p>
                                                <ApprovalBadge status={challenge.approvalStatus} />
                                            </div>
                                            {challenge.purpose && (
                                                <p className="text-sm text-gray-500 mt-0.5 truncate">{challenge.purpose}</p>
                                            )}
                                            {challenge.submittedBy && (
                                                <div className="flex items-center gap-1.5 mt-1.5">
                                                    {challenge.submittedBy.profileImage ? (
                                                        <img
                                                            src={challenge.submittedBy.profileImage}
                                                            alt={challenge.submittedBy.username ?? ''}
                                                            className="w-5 h-5 rounded-full object-cover"
                                                            onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                                        />
                                                    ) : (
                                                        <div className="w-5 h-5 rounded-full bg-gray-200 flex items-center justify-center">
                                                            <User className="w-3 h-3 text-gray-500" />
                                                        </div>
                                                    )}
                                                    <span className="text-xs text-gray-500">
                                                        Submitted by{' '}
                                                        <span className="font-medium text-gray-700">
                                                            {challenge.submittedBy.username ?? challenge.submittedBy.email}
                                                        </span>
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2 flex-shrink-0">
                                        <Button
                                            size="sm"
                                            onClick={() => handleApprove(challenge)}
                                            disabled={isActioning}
                                            className="bg-green-600 hover:bg-green-700 text-white gap-1.5"
                                        >
                                            {isActioning
                                                ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                : <CheckCircle className="w-3.5 h-3.5" />
                                            }
                                            Approve
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => setRejectingChallenge(challenge)}
                                            disabled={isActioning}
                                            className="border-red-300 text-red-600 hover:bg-red-50 gap-1.5"
                                        >
                                            <XCircle className="w-3.5 h-3.5" />
                                            Reject
                                        </Button>
                                        <button
                                            onClick={() => setExpandedId(isExpanded ? null : challenge.id)}
                                            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                                        >
                                            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                        </button>
                                    </div>
                                </div>

                                {isExpanded && (
                                    <div className="px-5 pb-5 border-t border-gray-100 pt-4 space-y-3">
                                        {challenge.description && (
                                            <div>
                                                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Description</p>
                                                <p className="text-sm text-gray-700 leading-relaxed">{challenge.description}</p>
                                            </div>
                                        )}
                                        {challenge.submittedBy && (
                                            <div>
                                                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Submitted By</p>
                                                <p className="text-sm text-gray-700">{challenge.submittedBy.email}</p>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </>
    );
};

// ── Join Requests Tab ─────────────────────────────────────────────────────────
interface JoinRequest {
    id: string;
    requestedAt: string | null;
    user: { id: string; username: string | null; displayName: string | null; email: string; profileImage: string | null } | null;
    challenge: { id: string; name: string | null; purpose: string | null; image: string | null; isPaid: boolean; price: number } | null;
}

const JoinRequestsTab: React.FC<{ onChange: () => void }> = ({ onChange }) => {
    const [requests, setRequests] = useState<JoinRequest[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [actionLoading, setActionLoading] = useState<string | null>(null);
    const [rejecting, setRejecting] = useState<JoinRequest | null>(null);

    const fetchRequests = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/challenges/join-requests/pending', { params: { limit: 100 } });
            const data = res.data?.data;
            setRequests(Array.isArray(data?.requests) ? data.requests : []);
        } catch (err: any) {
            setError(handleApiError(err));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchRequests(); }, [fetchRequests]);

    const review = async (request: JoinRequest, action: 'approve' | 'reject', rejectionReason?: string) => {
        setActionLoading(request.id);
        try {
            await api.patch(`/challenges/join-requests/${request.id}`, { action, rejectionReason });
            setRejecting(null);
            fetchRequests();
            onChange();
        } catch (err: any) {
            alert(handleApiError(err));
        } finally {
            setActionLoading(null);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[300px]">
                <div className="text-center space-y-3">
                    <Loader2 className="w-10 h-10 animate-spin text-yellow-500 mx-auto" />
                    <p className="text-gray-500">Loading join requests…</p>
                </div>
            </div>
        );
    }

    return (
        <>
            {rejecting && (
                <RejectModal
                    title="Decline Join Request"
                    subject={`${rejecting.user?.displayName || rejecting.user?.username || rejecting.user?.email || 'This user'} joining “${rejecting.challenge?.name ?? 'this challenge'}”`}
                    onConfirm={(reason) => review(rejecting, 'reject', reason)}
                    onCancel={() => setRejecting(null)}
                    loading={actionLoading === rejecting.id}
                />
            )}

            {error && (
                <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl flex items-center gap-3">
                    <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
                    <p className="text-sm font-medium text-red-600">{error}</p>
                </div>
            )}

            {requests.length === 0 ? (
                <div className="bg-gradient-to-br from-green-50 to-emerald-50 border border-green-200 rounded-2xl p-12 text-center">
                    <CheckCircle className="w-16 h-16 text-green-400 mx-auto mb-4" />
                    <p className="text-gray-700 text-lg font-semibold">All caught up!</p>
                    <p className="text-gray-500 text-sm mt-1">No one is waiting to join a challenge right now.</p>
                </div>
            ) : (
                <div className="space-y-3">
                    {requests.map(request => {
                        const isActioning = actionLoading === request.id;
                        const who = request.user?.displayName || request.user?.username || request.user?.email || 'Deleted user';
                        return (
                            <div key={request.id} className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5 flex items-center justify-between gap-4">
                                <div className="flex items-center gap-4 min-w-0 flex-1">
                                    {request.user?.profileImage ? (
                                        <img src={request.user.profileImage} alt="" className="w-11 h-11 rounded-full object-cover flex-shrink-0" />
                                    ) : (
                                        <div className="w-11 h-11 rounded-full bg-gradient-to-br from-yellow-100 to-orange-100 flex items-center justify-center flex-shrink-0">
                                            <User className="w-5 h-5 text-orange-600" />
                                        </div>
                                    )}
                                    <div className="min-w-0">
                                        <p className="font-semibold text-gray-900 truncate">
                                            {who}
                                            {request.user?.email && who !== request.user.email && (
                                                <span className="font-normal text-gray-500 text-sm"> · {request.user.email}</span>
                                            )}
                                        </p>
                                        <p className="text-sm text-gray-600 truncate">
                                            wants to join <span className="font-medium text-gray-900">{request.challenge?.name ?? '—'}</span>
                                            {request.challenge && (
                                                <span className={`ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium
                                                    ${request.challenge.isPaid ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-700'}`}>
                                                    {request.challenge.isPaid ? `$${request.challenge.price} · pays after approval` : 'Free'}
                                                </span>
                                            )}
                                        </p>
                                        {request.requestedAt && (
                                            <p className="text-xs text-gray-400 mt-0.5">Requested {new Date(request.requestedAt).toLocaleString()}</p>
                                        )}
                                    </div>
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0">
                                    <Button
                                        size="sm"
                                        onClick={() => review(request, 'approve')}
                                        disabled={isActioning}
                                        className="bg-green-600 hover:bg-green-700 text-white gap-1.5"
                                    >
                                        {isActioning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                                        Approve
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => setRejecting(request)}
                                        disabled={isActioning}
                                        className="border-red-300 text-red-600 hover:bg-red-50 gap-1.5"
                                    >
                                        <XCircle className="w-3.5 h-3.5" />
                                        Decline
                                    </Button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </>
    );
};

// ── Reports Tab ───────────────────────────────────────────────────────────────
interface ReportedChallenge {
    challenge: {
        id: string;
        name: string | null;
        purpose: string | null;
        description: string | null;
        approvalStatus: string;
        submittedBy: { id: string; username: string | null; email: string } | null;
    };
    reports: {
        id: string;
        reason: string;
        details: string | null;
        createdAt: string;
        reporter: { id: string; username: string | null; email: string };
    }[];
}

const REPORT_REASON_LABELS: Record<string, string> = {
    INAPPROPRIATE: 'Inappropriate or offensive',
    SPAM: 'Spam or misleading',
    UNSAFE: 'Unsafe activity',
    OTHER: 'Something else',
};

const ReportsTab: React.FC<{ onChange: () => void }> = ({ onChange }) => {
    const [items, setItems] = useState<ReportedChallenge[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [actionLoading, setActionLoading] = useState<string | null>(null);

    const fetchReports = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/challenges/reports');
            const data = res.data?.data;
            setItems(Array.isArray(data?.challenges) ? data.challenges : []);
        } catch (err: any) {
            setError(handleApiError(err));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchReports(); }, [fetchReports]);

    const resolve = async (item: ReportedChallenge, action: 'remove' | 'dismiss') => {
        if (action === 'remove') {
            const yes = await confirmDialog({
                title: 'Remove this challenge?',
                description: `Users will no longer see "${item.challenge.name}".`,
                action: 'Remove',
            });
            if (!yes) return;
        }
        setActionLoading(item.challenge.id);
        try {
            await api.patch(`/challenges/${item.challenge.id}/reports`, { action });
            fetchReports();
            onChange();
        } catch (err: any) {
            alert(handleApiError(err));
        } finally {
            setActionLoading(null);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[300px]">
                <div className="text-center space-y-3">
                    <Loader2 className="w-10 h-10 animate-spin text-yellow-500 mx-auto" />
                    <p className="text-gray-500">Loading reports…</p>
                </div>
            </div>
        );
    }

    return (
        <>
            {error && (
                <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl flex items-center gap-3">
                    <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
                    <p className="text-sm font-medium text-red-600">{error}</p>
                </div>
            )}

            {items.length === 0 ? (
                <div className="bg-gradient-to-br from-green-50 to-emerald-50 border border-green-200 rounded-2xl p-12 text-center">
                    <CheckCircle className="w-16 h-16 text-green-400 mx-auto mb-4" />
                    <p className="text-gray-700 text-lg font-semibold">No open reports</p>
                    <p className="text-gray-500 text-sm mt-1">Challenges users flag in the app will appear here.</p>
                </div>
            ) : (
                <div className="space-y-4">
                    {items.map(item => {
                        const isActioning = actionLoading === item.challenge.id;
                        return (
                            <div key={item.challenge.id} className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5">
                                <div className="flex items-start justify-between gap-4">
                                    <div className="flex items-start gap-4 flex-1 min-w-0">
                                        <div className="p-2.5 bg-gradient-to-br from-red-100 to-orange-100 rounded-xl flex-shrink-0">
                                            <Flag className="w-5 h-5 text-red-600" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <p className="font-semibold text-gray-900">{item.challenge.name || '—'}</p>
                                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800">
                                                    {item.reports.length} {item.reports.length === 1 ? 'report' : 'reports'}
                                                </span>
                                            </div>
                                            {item.challenge.purpose && (
                                                <p className="text-sm text-gray-500 mt-0.5">{item.challenge.purpose}</p>
                                            )}
                                            {item.challenge.description && (
                                                <p className="text-sm text-gray-700 mt-2 leading-relaxed">{item.challenge.description}</p>
                                            )}
                                            {item.challenge.submittedBy && (
                                                <p className="text-xs text-gray-500 mt-2">
                                                    Host: <span className="font-medium text-gray-700">{item.challenge.submittedBy.email}</span>
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2 flex-shrink-0">
                                        <Button
                                            size="sm"
                                            onClick={() => resolve(item, 'remove')}
                                            disabled={isActioning}
                                            className="bg-red-600 hover:bg-red-700 text-white gap-1.5"
                                        >
                                            {isActioning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <XCircle className="w-3.5 h-3.5" />}
                                            Remove challenge
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => resolve(item, 'dismiss')}
                                            disabled={isActioning}
                                            className="gap-1.5"
                                        >
                                            <CheckCircle className="w-3.5 h-3.5" />
                                            Dismiss
                                        </Button>
                                    </div>
                                </div>
                                <div className="mt-4 border-t border-gray-100 pt-3 space-y-2">
                                    {item.reports.map(report => (
                                        <div key={report.id} className="text-sm text-gray-700 flex flex-wrap gap-x-2">
                                            <span className="font-medium">{REPORT_REASON_LABELS[report.reason] ?? report.reason}</span>
                                            {report.details && <span className="text-gray-600">&ldquo;{report.details}&rdquo;</span>}
                                            <span className="text-gray-400">
                                                by {report.reporter.username ?? report.reporter.email}, {new Date(report.createdAt).toLocaleString()}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </>
    );
};

// ── Main Component ────────────────────────────────────────────────────────────
const ChallengeComponent: React.FC = () => {
    const [activeTab, setActiveTab] = useState<'challenges' | 'approvals' | 'joins' | 'reports'>('challenges');
    const [challenges, setChallenges] = useState<Challenge[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingChallenge, setEditingChallenge] = useState<Challenge | null>(null);
    const [pendingCount, setPendingCount] = useState(0);
    const [reportCount, setReportCount] = useState(0);
    const [joinRequestCount, setJoinRequestCount] = useState(0);

    useEffect(() => {
        fetchChallenges();
        fetchPendingCount();
        fetchReportCount();
        fetchJoinRequestCount();
    }, []);

    const fetchChallenges = async () => {
        setLoading(true);
        setError('');
        try {
            // The API returns 10 by default and at most 100.
            const response = await challengeService.getAll({ limit: 100 });
            if (response.success) {
                const data = response.data as any;
                if (Array.isArray(data)) {
                    setChallenges(data);
                } else if (data && Array.isArray(data.challenges)) {
                    setChallenges(data.challenges);
                } else {
                    setChallenges([]);
                }
            }
        } catch (err: any) {
            setError(handleApiError(err));
        } finally {
            setLoading(false);
        }
    };

    const fetchPendingCount = async () => {
        try {
            const res = await api.get('/challenges/approvals/pending');
            const data = res.data?.data;
            if (data) setPendingCount(data.total ?? data.challenges?.length ?? 0);
        } catch { /* silent */ }
    };

    const fetchJoinRequestCount = async () => {
        try {
            const res = await api.get('/challenges/join-requests/pending', { params: { limit: 1 } });
            const data = res.data?.data;
            if (data) setJoinRequestCount(data.total ?? data.requests?.length ?? 0);
        } catch { /* silent */ }
    };

    const fetchReportCount = async () => {
        try {
            const res = await api.get('/challenges/reports');
            const data = res.data?.data;
            if (data) setReportCount(data.total ?? data.challenges?.length ?? 0);
        } catch { /* silent */ }
    };

    // Exercises (shown on the app's Join Challenge screen) and diet plans that can be attached.
    const [exerciseOptions, setExerciseOptions] = useState<{ value: string; label: string }[]>([]);
    const [dietOptions, setDietOptions] = useState<{ value: string; label: string }[]>([]);
    useEffect(() => {
        api.get('/exercises')
            .then(res => setExerciseOptions((res.data?.data || []).map((e: any) => ({ value: e.id, label: e.name || 'Exercise' }))))
            .catch(() => setExerciseOptions([]));
        api.get('/diet-plans')
            .then(res => setDietOptions((res.data?.data || []).map((d: any) => ({ value: d.id, label: d.name || 'Diet plan' }))))
            .catch(() => setDietOptions([]));
    }, []);

    const handleAdd = () => { setEditingChallenge(null); setIsModalOpen(true); };
    const handleEdit = (challenge: Challenge) => { setEditingChallenge(challenge); setIsModalOpen(true); };

    const handleDelete = async (challenge: Challenge) => {
        const yes = await confirmDialog({
            title: 'Delete this challenge?',
            description: `"${challenge.name}" will be deleted. This cannot be undone.`,
            action: 'Delete',
        });
        if (!yes) return;
        try {
            await challengeService.delete(challenge.id);
            fetchChallenges();
        } catch (err: any) {
            alert(handleApiError(err));
        }
    };

    const handleSubmit = async (data: Record<string, any>) => {
        // The challenge itself, then which exercises and diet plans belong to it.
        const { exerciseIds = [], dietIds = [], challengeExercises: _e, challengeDiets: _d, ...challenge } = data;
        try {
            let id = editingChallenge?.id;
            if (editingChallenge) {
                await challengeService.update(editingChallenge.id, challenge);
            } else {
                const created = await challengeService.create(challenge);
                id = created.data?.id;
            }
            if (id) await api.put(`/challenges/${id}/content`, { exerciseIds, dietIds });
            fetchChallenges();
        } catch (err: any) {
            throw new Error(handleApiError(err));
        }
    };

    const columns: Column<Challenge>[] = [
        {
            key: 'name',
            label: 'Challenge Name',
            render: (value, row) => (
                <div className="flex items-center gap-3">
                    {row.image ? (
                        <img
                            src={row.image}
                            alt={row.name || 'challenge'}
                            className="w-10 h-10 rounded-lg object-cover flex-shrink-0 border border-gray-200"
                            onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                        />
                    ) : (
                        <div className="p-2 bg-yellow-100 rounded-lg flex-shrink-0">
                            <Target className="w-4 h-4 text-yellow-600" />
                        </div>
                    )}
                    <span className="font-medium text-gray-900">{value || '-'}</span>
                </div>
            ),
        },
        {
            key: 'purpose',
            label: 'Purpose',
            render: (value) => (
                <span className="text-gray-600 max-w-xs truncate block">{value || '-'}</span>
            ),
        },
        {
            key: 'status',
            label: 'Status',
            render: (value) => {
                const statusColors: Record<string, string> = {
                    active: 'bg-green-100 text-green-800',
                    inactive: 'bg-gray-100 text-gray-800',
                    draft: 'bg-blue-100 text-blue-800',
                    completed: 'bg-purple-100 text-purple-800',
                };
                const colorClass = statusColors[value?.toLowerCase() || ''] || 'bg-gray-100 text-gray-800';
                return (
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${colorClass}`}>
                        {value || 'N/A'}
                    </span>
                );
            },
        },
        {
            key: 'startDate',
            label: 'Start Date',
            render: (value) => (
                <span className="text-sm text-gray-600">
                    {value ? new Date(value).toLocaleDateString() : '-'}
                </span>
            ),
        },
        {
            key: 'endDate',
            label: 'End Date',
            render: (value) => (
                <span className="text-sm text-gray-600">
                    {value ? new Date(value).toLocaleDateString() : '-'}
                </span>
            ),
        },
        {
            key: 'approvalStatus',
            label: 'Approval',
            render: (value) => <ApprovalBadge status={value ?? 'APPROVED'} />,
        },
    ];

    const formFields: FormField[] = [
        { name: 'name', label: 'Challenge Name', type: 'text', required: true, placeholder: 'e.g., 30-Day Fitness Challenge' },
        { name: 'purpose', label: 'Purpose', type: 'textarea', placeholder: 'What is the goal of this challenge?', rows: 2 },
        // Required by the API's challenge schema.
        { name: 'description', label: 'Description', type: 'textarea', required: true, placeholder: 'Detailed description of the challenge', rows: 4 },
        {
            name: 'status', label: 'Status', type: 'select',
            options: [
                { value: 'ACTIVE', label: 'Active' },
                { value: 'INACTIVE', label: 'Inactive' },
                { value: 'DRAFT', label: 'Draft' },
                { value: 'COMPLETED', label: 'Completed' },
            ],
        },
        { name: 'startDate', label: 'Start Date', type: 'date' },
        { name: 'endDate', label: 'End Date', type: 'date' },
        { name: 'durationDays', label: 'Duration (days)', type: 'number', min: 1, max: 365, placeholder: 'e.g., 7' },
        {
            name: 'entryFee', label: 'Entry Fee', type: 'select', options: ENTRY_FEE_OPTIONS,
            hint: 'What joining costs for the whole challenge, whatever its length.',
        },
        { name: 'image', label: 'Cover Image', type: 'file', accept: 'image/*' },
        { name: 'videoUrl', label: 'Challenge Video', type: 'file', accept: 'video/*' },
        {
            name: 'exerciseIds', label: 'Exercises', type: 'multiselect', options: exerciseOptions,
            placeholder: 'Search exercises...', hint: 'Shown to users on the Join Challenge screen.',
        },
        {
            name: 'dietIds', label: 'Diet Plans', type: 'multiselect', options: dietOptions,
            placeholder: 'Search diet plans...',
        },
    ];

    // Pre-select the challenge's current exercises and diet plans when editing.
    const modalInitialData = React.useMemo(() => (editingChallenge
        ? {
            ...editingChallenge,
            // Decimals arrive as strings ("25.00" or "25"); match the select's option values.
            entryFee: editingChallenge.entryFee == null ? '' : String(Number(editingChallenge.entryFee)),
            exerciseIds: (editingChallenge.challengeExercises || []).map(e => e.exerciseId),
            dietIds: (editingChallenge.challengeDiets || []).map(d => d.dietId),
        }
        : {}), [editingChallenge]);

    const stats = [
        {
            label: 'Total Challenges',
            value: Array.isArray(challenges) ? challenges.length : 0,
            gradient: 'bg-gradient-to-br from-yellow-100 to-orange-100',
        },
        {
            label: 'Active',
            value: Array.isArray(challenges) ? challenges.filter(c => c.status?.toLowerCase() === 'active').length : 0,
            gradient: 'bg-gradient-to-br from-green-100 to-emerald-100',
        },
    ];

    return (
        <div className="space-y-6">
            {/* Tab bar */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-1.5 flex flex-wrap gap-1 w-fit max-w-full">
                <button
                    onClick={() => setActiveTab('challenges')}
                    className={`px-5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 flex items-center gap-2
                        ${activeTab === 'challenges'
                            ? 'bg-gradient-to-r from-yellow-400 to-orange-400 text-white shadow-md'
                            : 'text-gray-600 hover:bg-gray-50'
                        }`}
                >
                    <Target className="w-4 h-4" />
                    All Challenges
                </button>
                <button
                    onClick={() => { setActiveTab('approvals'); fetchPendingCount(); }}
                    className={`px-5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 flex items-center gap-2 relative
                        ${activeTab === 'approvals'
                            ? 'bg-gradient-to-r from-yellow-400 to-orange-400 text-white shadow-md'
                            : 'text-gray-600 hover:bg-gray-50'
                        }`}
                >
                    <Clock className="w-4 h-4" />
                    Approval Requests
                    {pendingCount > 0 && (
                        <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-xs font-bold
                            ${activeTab === 'approvals' ? 'bg-white text-orange-500' : 'bg-orange-500 text-white'}`}>
                            {pendingCount}
                        </span>
                    )}
                </button>
                <button
                    onClick={() => { setActiveTab('joins'); fetchJoinRequestCount(); }}
                    className={`px-5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 flex items-center gap-2 relative
                        ${activeTab === 'joins'
                            ? 'bg-gradient-to-r from-yellow-400 to-orange-400 text-white shadow-md'
                            : 'text-gray-600 hover:bg-gray-50'
                        }`}
                >
                    <User className="w-4 h-4" />
                    Join Requests
                    {joinRequestCount > 0 && (
                        <span className={`inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full text-xs font-bold
                            ${activeTab === 'joins' ? 'bg-white text-orange-500' : 'bg-orange-500 text-white'}`}>
                            {joinRequestCount}
                        </span>
                    )}
                </button>
                <button
                    onClick={() => { setActiveTab('reports'); fetchReportCount(); }}
                    className={`px-5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 flex items-center gap-2 relative
                        ${activeTab === 'reports'
                            ? 'bg-gradient-to-r from-yellow-400 to-orange-400 text-white shadow-md'
                            : 'text-gray-600 hover:bg-gray-50'
                        }`}
                >
                    <Flag className="w-4 h-4" />
                    Reports
                    {reportCount > 0 && (
                        <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-xs font-bold
                            ${activeTab === 'reports' ? 'bg-white text-red-500' : 'bg-red-500 text-white'}`}>
                            {reportCount}
                        </span>
                    )}
                </button>
            </div>

            {/* Tab content */}
            {activeTab === 'challenges' ? (
                <>
                    <CrudTable
                        data={challenges}
                        columns={columns}
                        loading={loading}
                        error={error}
                        onAdd={handleAdd}
                        onEdit={handleEdit}
                        onDelete={handleDelete}
                        title="Challenge Management"
                        description="Manage fitness and health challenges"
                        icon={Target}
                        searchPlaceholder="Search challenges..."
                        emptyMessage="No challenges found"
                        stats={stats}
                    />
                    <FormModal
                        isOpen={isModalOpen}
                        onClose={() => setIsModalOpen(false)}
                        onSubmit={handleSubmit}
                        title={editingChallenge ? 'Edit Challenge' : 'Add New Challenge'}
                        fields={formFields}
                        initialData={modalInitialData}
                        submitLabel={editingChallenge ? 'Update' : 'Create'}
                    />
                </>
            ) : activeTab === 'joins' ? (
                <div className="bg-white rounded-2xl shadow-lg p-8">
                    <div className="flex items-center gap-4 mb-8">
                        <div className="p-3 bg-gradient-to-r from-yellow-100 to-orange-100 rounded-xl">
                            <User className="w-6 h-6 text-orange-600" />
                        </div>
                        <div>
                            <h2 className="text-3xl font-bold text-gray-900">Join Requests</h2>
                            <p className="text-gray-500">Users who asked to join a challenge. Paid challenges are paid for after you approve.</p>
                        </div>
                    </div>
                    <JoinRequestsTab onChange={() => { fetchJoinRequestCount(); fetchChallenges(); }} />
                </div>
            ) : activeTab === 'reports' ? (
                <div className="bg-white rounded-2xl shadow-lg p-8">
                    <div className="flex items-center gap-4 mb-8">
                        <div className="p-3 bg-gradient-to-r from-red-100 to-orange-100 rounded-xl">
                            <Flag className="w-6 h-6 text-red-600" />
                        </div>
                        <div>
                            <h2 className="text-3xl font-bold text-gray-900">Reported Challenges</h2>
                            <p className="text-gray-500">Challenges users flagged in the app. Remove them or dismiss the reports.</p>
                        </div>
                    </div>
                    <ReportsTab onChange={() => { fetchReportCount(); fetchChallenges(); }} />
                </div>
            ) : (
                <div className="bg-white rounded-2xl shadow-lg p-8">
                    <div className="flex items-center gap-4 mb-8">
                        <div className="p-3 bg-gradient-to-r from-yellow-100 to-orange-100 rounded-xl">
                            <Clock className="w-6 h-6 text-yellow-600" />
                        </div>
                        <div>
                            <h2 className="text-3xl font-bold text-gray-900">Approval Requests</h2>
                            <p className="text-gray-500">Review and approve user-submitted challenges</p>
                        </div>
                    </div>
                    <ApprovalRequestsTab />
                </div>
            )}
        </div>
    );
};

export default ChallengeComponent;
