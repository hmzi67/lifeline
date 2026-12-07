import { useEffect } from 'react';
import { CheckCircle, Loader2, Upload, X, XCircle } from 'lucide-react';
import { BULK_KINDS, type BulkKind } from '@/lib/bulkMedia';
import { currentRow, runCounts, runProgress, useBulkUploadStore } from '@/store/useBulkUploadStore';

const BAR: Record<BulkKind, string> = {
    meditation: 'bg-purple-500',
    'sleep-sound': 'bg-teal-500',
    'sleep-story': 'bg-indigo-500',
};

interface BulkUploadProgressCardProps {
    /** Opens the Bulk Upload page of that kind. */
    onOpen: (kind: BulkKind) => void;
}

/**
 * A small card in the corner of every admin page while a bulk upload runs (and once it has
 * finished, until closed), so the admin can use other sections meanwhile. Hidden on the Bulk
 * Upload page itself, which shows the full list.
 */
export function BulkUploadProgressCard({ onOpen }: BulkUploadProgressCardProps) {
    const run = useBulkUploadStore(state => state.run);
    const viewing = useBulkUploadStore(state => state.viewing);
    const dismiss = useBulkUploadStore(state => state.dismiss);
    const running = run?.phase === 'running';

    // Closing or reloading the browser tab would stop the upload: ask first.
    useEffect(() => {
        if (!running) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [running]);

    if (!run || viewing === run.kind) return null;

    const { plural } = BULK_KINDS[run.kind];
    const { saved, failed, total } = runCounts(run);
    const percent = Math.round(runProgress(run) * 100);
    const now = running ? currentRow(run) : undefined;

    return (
        <div
            role="status"
            data-testid="bulk-progress-card"
            className="fixed bottom-4 right-4 z-50 w-[min(22rem,calc(100vw-2rem))] bg-white rounded-2xl shadow-xl border border-gray-200 p-4"
        >
            <div className="flex items-start gap-3">
                <div className="mt-0.5">
                    {running
                        ? <Loader2 className="w-5 h-5 animate-spin text-gray-500" />
                        : failed > 0 ? <XCircle className="w-5 h-5 text-red-500" /> : <CheckCircle className="w-5 h-5 text-green-600" />}
                </div>
                <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gray-900">
                        {running ? `Uploading ${plural.toLowerCase()}` : `${plural} upload finished`}
                    </p>
                    <p className="text-xs text-gray-600 mt-0.5" data-testid="bulk-progress-count">
                        {saved} of {total} saved{failed > 0 && `, ${failed} failed`}
                    </p>
                    {now && <p className="text-xs text-gray-500 truncate" title={now.title}>Now: {now.title}</p>}
                    {running && (
                        <div
                            className="h-1.5 w-full bg-gray-200 rounded-full overflow-hidden mt-2"
                            role="progressbar"
                            aria-valuenow={percent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={`Upload ${percent}% done`}
                        >
                            <div className={`h-full ${BAR[run.kind]} transition-all`} style={{ width: `${percent}%` }} />
                        </div>
                    )}
                    <div className="flex items-center gap-3 mt-3">
                        <button
                            type="button"
                            onClick={() => onOpen(run.kind)}
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:text-blue-700"
                        >
                            <Upload className="w-4 h-4" /> View details
                        </button>
                        {running && <span className="text-xs text-gray-400">Keep this browser tab open</span>}
                    </div>
                </div>
                {!running && (
                    <button
                        type="button"
                        onClick={dismiss}
                        aria-label="Close"
                        className="text-gray-400 hover:text-gray-600"
                    >
                        <X className="w-4 h-4" />
                    </button>
                )}
            </div>
        </div>
    );
}
