import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    AlertCircle, ArrowLeft, CheckCircle, FolderOpen, Files, Image as ImageIcon, Link2, Loader2,
    Music, RotateCcw, Trash2, Upload, XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import api from '@/lib/axios';
import { handleApiError } from '@/services/crudService';
import { MEDITATION_TYPES } from '@/lib/meditationTypes';
import {
    BULK_KINDS, type BulkKind, type ExistingItem, type PickedFile, type PreviewRow,
    driveThumbnailUrl, groupFiles, isDriveFile, matchGroups, meditationTypeFor, normalizeTitle,
} from '@/lib/bulkMedia';
import { listDriveLink } from '@/services/driveImport';
import { type FileRun, loadExistingItems, runCounts, useBulkUploadStore } from '@/store/useBulkUploadStore';
import { confirmDialog } from '@/lib/confirmDialog';

export { loadExistingItems };

// ── Reading the pick ─────────────────────────────────────────────────────────

/** Files from a folder picker carry their path inside the picked folder. */
export const pickedFromInput = (files: FileList | File[]): PickedFile[] =>
    Array.from(files).map(file => {
        const parts = (file.webkitRelativePath || '').split('/').filter(Boolean);
        return { file, folders: parts.slice(0, -1) };
    });

const readEntry = async (entry: FileSystemEntry, folders: string[], out: PickedFile[]): Promise<void> => {
    if (entry.isFile) {
        const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
        out.push({ file, folders });
        return;
    }
    if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        // readEntries hands over at most ~100 entries per call; keep asking until it returns none.
        for (;;) {
            const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
            if (!batch.length) break;
            for (const child of batch) await readEntry(child, [...folders, entry.name], out);
        }
    }
};

/** Dropped files and folders, folders walked to the bottom. */
const pickedFromDrop = async (dataTransfer: DataTransfer): Promise<PickedFile[]> => {
    // The entries must be taken before the first await: the browser empties the drop afterwards.
    const entries = Array.from(dataTransfer.items ?? [])
        .map(item => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
        .filter((entry): entry is FileSystemEntry => Boolean(entry));
    if (!entries.length) return pickedFromInput(dataTransfer.files);
    const out: PickedFile[] = [];
    for (const entry of entries) await readEntry(entry, [], out);
    return out;
};

/** The audio's length in seconds, read by the browser; null when it can't tell. */
const readAudioSeconds = (file: File): Promise<number | null> =>
    new Promise(resolve => {
        if (typeof URL.createObjectURL !== 'function') return resolve(null);
        const url = URL.createObjectURL(file);
        const audio = new Audio();
        const finish = (seconds: number | null) => {
            URL.revokeObjectURL(url);
            resolve(seconds);
        };
        audio.preload = 'metadata';
        audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) ? audio.duration : null);
        audio.onerror = () => finish(null);
        audio.src = url;
    });

const formatLength = (seconds: number | null | undefined) => {
    if (seconds === undefined) return '…';
    if (seconds === null) return 'length unknown';
    const total = Math.round(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

const formatSize = (bytes: number) =>
    bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

// ── Showing the upload ───────────────────────────────────────────────────────
// The upload itself runs in useBulkUploadStore, so it carries on on other admin pages.

export const ACCENTS: Record<BulkKind, { button: string; soft: string; head: string; icon: string; bar: string }> = {
    meditation: {
        button: 'from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600',
        soft: 'from-purple-50 to-pink-50', head: 'from-purple-100 to-pink-100', icon: 'text-purple-600', bar: 'bg-purple-500',
    },
    'sleep-sound': {
        button: 'from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600',
        soft: 'from-teal-50 to-cyan-50', head: 'from-teal-100 to-cyan-100', icon: 'text-teal-600', bar: 'bg-teal-500',
    },
    'sleep-story': {
        button: 'from-indigo-500 to-purple-500 hover:from-indigo-600 hover:to-purple-600',
        soft: 'from-indigo-50 to-purple-50', head: 'from-indigo-100 to-purple-100', icon: 'text-indigo-600', bar: 'bg-indigo-500',
    },
};

const FileProgress: React.FC<{ run?: FileRun; bar: string }> = ({ run, bar }) => {
    if (!run) return null;
    if (run.state === 'failed') return <p className="text-xs text-red-600 mt-1">Upload failed: {run.error}</p>;
    if (run.state === 'uploading' && run.copying) {
        return <p className="text-xs text-gray-500 mt-1 inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Copying from Google Drive…</p>;
    }
    if (run.state === 'done') {
        return <p className="text-xs text-green-700 mt-1 inline-flex items-center gap-1"><CheckCircle className="w-3 h-3" /> Uploaded</p>;
    }
    const percent = Math.round(run.fraction * 100);
    return (
        <div className="mt-1.5" aria-label={run.state === 'waiting' ? 'Waiting' : `Uploading ${percent}%`}>
            <div className="h-1.5 w-full max-w-[10rem] bg-gray-200 rounded-full overflow-hidden">
                <div className={`h-full ${bar} transition-all`} style={{ width: `${run.state === 'waiting' ? 0 : percent}%` }} />
            </div>
            <p className="text-xs text-gray-500 mt-0.5">{run.state === 'waiting' ? 'Waiting' : `${percent}%`}</p>
        </div>
    );
};

interface BulkMediaUploadProps {
    kind: BulkKind;
    /** Back to the list, which reloads. */
    onDone: () => void;
    /** For tests: reads an audio file's length in seconds. */
    readDuration?: (file: File) => Promise<number | null>;
}

const BulkMediaUpload: React.FC<BulkMediaUploadProps> = ({ kind, onDone, readDuration = readAudioSeconds }) => {
    const { label, plural } = BULK_KINDS[kind];
    const accent = ACCENTS[kind];

    const [existing, setExisting] = useState<ExistingItem[] | null>(null);
    const [loadError, setLoadError] = useState('');
    const [picked, setPicked] = useState<PickedFile[]>([]);
    const [reading, setReading] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [titles, setTitles] = useState<Record<string, string>>({});
    const [skipped, setSkipped] = useState<Set<string>>(new Set());
    const [seconds, setSeconds] = useState<Record<string, number | null>>({});
    const [meditationType, setMeditationType] = useState('Guided');
    const [driveUrl, setDriveUrl] = useState('');
    const [driveLoading, setDriveLoading] = useState(false);
    const [driveError, setDriveError] = useState('');
    const [driveNote, setDriveNote] = useState('');

    // The upload of this kind, running or finished, comes from the store (also after the admin
    // went to another page and came back). Only one upload runs at a time.
    const run = useBulkUploadStore(state => state.run);
    const startRun = useBulkUploadStore(state => state.start);
    const retryFailed = useBulkUploadStore(state => state.retryFailed);
    const dismissRun = useBulkUploadStore(state => state.dismiss);
    const setViewing = useBulkUploadStore(state => state.setViewing);
    const ownRun = run?.kind === kind ? run : null;
    const otherRunning = run && run.kind !== kind && run.phase === 'running' ? run : null;
    const phase: 'pick' | 'running' | 'done' = ownRun ? ownRun.phase : 'pick';
    const runRows = ownRun?.rows ?? [];
    const runs = ownRun?.runs ?? {};

    // While this page shows, the floating progress card stays out of the way.
    useEffect(() => {
        setViewing(kind);
        return () => setViewing(null);
    }, [kind, setViewing]);

    const fetchExisting = useCallback(() => {
        setLoadError('');
        loadExistingItems(kind)
            .then(setExisting)
            .catch(error => setLoadError(handleApiError(error)));
    }, [kind]);
    useEffect(fetchExisting, [fetchExisting]);

    const { groups, ignored } = useMemo(() => groupFiles(picked, kind), [picked, kind]);

    // Audio lengths, read in the background once the files are picked.
    useEffect(() => {
        let cancelled = false;
        for (const group of groups) {
            // A Drive file's length is read once the API has copied it in.
            if (!group.audio || isDriveFile(group.audio)) continue;
            const key = group.key;
            readDuration(group.audio).then(value => {
                if (!cancelled) setSeconds(prev => ({ ...prev, [key]: value }));
            });
        }
        return () => { cancelled = true; };
    }, [groups, readDuration]);

    // Local previews of the pictures shown, released when they change or the page closes.
    const pictureRows = ownRun ? ownRun.rows : groups;
    const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
    useEffect(() => {
        const local: Record<string, string> = {};
        const shown: Record<string, string> = {};
        for (const group of pictureRows) {
            if (!group.image) continue;
            if (isDriveFile(group.image)) shown[group.key] = driveThumbnailUrl(group.image);
            else if (typeof URL.createObjectURL === 'function') shown[group.key] = local[group.key] = URL.createObjectURL(group.image);
        }
        setThumbnails(shown);
        return () => Object.values(local).forEach(url => URL.revokeObjectURL(url));
    }, [pictureRows]);

    const rows = useMemo(
        () => (existing ? matchGroups(groups.map(g => ({ ...g, title: titles[g.key] ?? g.title })), existing, kind) : []),
        [groups, titles, existing, kind],
    );
    const selected = rows.filter(row => row.status.state !== 'blocked' && !skipped.has(row.key));
    const counts = {
        update: selected.filter(r => r.status.state === 'update').length,
        create: selected.filter(r => r.status.state === 'create').length,
        left: rows.length - selected.length,
    };
    // Quick picks for the "Use" ticks. Rows that can't be uploaded stay unticked.
    const usable = rows.filter(row => row.status.state !== 'blocked');
    const selectOnly = (keep: (row: PreviewRow) => boolean) =>
        setSkipped(new Set(usable.filter(row => !keep(row)).map(row => row.key)));

    // Items already listed twice or more under one name (an upload that ran twice made them).
    // Rows with such a name can't be matched, so the page offers to remove the extra copies.
    const duplicates = useMemo(() => {
        const byName = new Map<string, ExistingItem[]>();
        for (const item of existing ?? []) {
            const key = normalizeTitle(item.title);
            if (key) byName.set(key, [...(byName.get(key) ?? []), item]);
        }
        return [...byName.values()].filter(items => items.length > 1);
    }, [existing]);
    const extraCopies = duplicates.reduce((sum, items) => sum + items.length - 1, 0);
    const [cleaning, setCleaning] = useState(false);
    const [cleanResult, setCleanResult] = useState('');

    const removeExtraCopies = async () => {
        const names = duplicates.map(items => `${items[0].title} (${items.length})`).join('\n');
        const yes = await confirmDialog({
            title: `Delete ${extraCopies} extra ${extraCopies === 1 ? 'copy' : 'copies'}?`,
            description: `One of each is kept. This cannot be undone.\n\n${names}`,
            action: 'Delete',
        });
        if (!yes) return;
        setCleaning(true);
        setCleanResult('');
        let removed = 0;
        const kept: string[] = [];
        for (const items of duplicates) {
            // Keep the oldest; try the newest copies first. A copy the server won't delete
            // (someone listened to it or saved it) is kept instead.
            let left = items.length;
            for (const item of [...items].sort((a, b) => b.id.localeCompare(a.id))) {
                if (left === 1) break;
                try {
                    await api.delete(`${BULK_KINDS[kind].endpoint}/${item.id}`);
                    removed++;
                    left--;
                } catch (error) {
                    kept.push(`${item.title}: ${handleApiError(error)}`);
                }
            }
        }
        setCleaning(false);
        setCleanResult(`Removed ${removed} extra ${removed === 1 ? 'copy' : 'copies'}.${kept.length ? ` Kept: ${kept.join('; ')}` : ''}`);
        fetchExisting();
    };

    // New meditations take their group folder as their type; the rest get the one picked here.
    const needsPickedType = kind === 'meditation'
        && selected.some(r => r.status.state === 'create' && !meditationTypeFor(r, ''));

    const takePick = (files: PickedFile[]) => {
        setDriveError('');
        setDriveNote('');
        setPicked(files);
        setTitles({});
        setSkipped(new Set());
        setSeconds({});
    };

    const folderInput = useCallback((input: HTMLInputElement | null) => {
        // Not in React's typings; lets the picker choose a whole folder.
        input?.setAttribute('webkitdirectory', '');
    }, []);

    const onDrop = async (event: React.DragEvent) => {
        event.preventDefault();
        setDragging(false);
        if (phase !== 'pick') return;
        setReading(true);
        try {
            takePick(await pickedFromDrop(event.dataTransfer));
        } finally {
            setReading(false);
        }
    };

    const loadDrive = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!driveUrl.trim() || driveLoading) return;
        setDriveLoading(true);
        setDriveError('');
        try {
            const listing = await listDriveLink(driveUrl.trim());
            takePick(listing.files);
            setDriveNote(`${listing.files.length} file${listing.files.length === 1 ? '' : 's'} found in "${listing.name}" on Google Drive.`
                + (listing.truncated ? ' The folder is very large, so some files were left out: share smaller folders.' : ''));
        } catch (error) {
            setDriveError(handleApiError(error));
        } finally {
            setDriveLoading(false);
        }
    };

    const start = () => startRun(kind, selected, seconds, meditationType);

    const { saved: savedCount, failed: failedCount } = ownRun ? runCounts(ownRun) : { saved: 0, failed: 0 };
    const shownRows = phase === 'pick' ? rows : runRows;
    const shownSeconds = ownRun ? ownRun.seconds : seconds;

    // Leaving while files upload is fine: the upload carries on, shown by the floating card.
    // Leaving a finished upload clears it.
    const leave = () => {
        if (ownRun?.phase === 'done') dismissRun();
        onDone();
    };
    const backButton = (
        <Button variant="outline" onClick={leave} className="flex items-center gap-2">
            <ArrowLeft className="w-4 h-4" /> Back to {plural}
        </Button>
    );

    if (!existing) {
        return (
            <div className="space-y-4">
            {backButton}
            <div className="bg-white rounded-2xl shadow-lg p-8">
                {loadError ? (
                    <div className="p-4 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between gap-3">
                        <p className="text-sm font-medium text-red-600">Could not load the current {plural.toLowerCase()}: {loadError}</p>
                        <Button variant="outline" onClick={fetchExisting}>Try again</Button>
                    </div>
                ) : (
                    <div className="flex items-center justify-center min-h-[200px] text-gray-600 gap-3">
                        <Loader2 className="w-6 h-6 animate-spin" /> Loading {plural.toLowerCase()}…
                    </div>
                )}
            </div>
            </div>
        );
    }

    return (
        <div className="space-y-4">
        {backButton}
        <div className="bg-white rounded-2xl shadow-lg p-4 sm:p-8 space-y-6">
            <div>
                <h2 className="text-3xl font-bold text-gray-900">Bulk Upload {plural}</h2>
                <p className="text-gray-500 mt-1">
                    Pick the folder that holds one sub-folder per {label.toLowerCase()}, each with its picture and its audio,
                    or paste the link of a Google Drive folder laid out the same way.
                    Items are matched to existing {plural.toLowerCase()} by name; the rest are added as new ones.
                    Nothing is saved until you press Upload.
                </p>
            </div>

            {phase === 'pick' && (
                <div
                    onDragOver={e => { e.preventDefault(); setDragging(true); }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    data-testid="bulk-drop-zone"
                    className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors ${dragging ? 'border-gray-500 bg-gray-50' : 'border-gray-300'}`}
                >
                    <Upload className={`w-8 h-8 mx-auto mb-2 ${accent.icon}`} />
                    <p className="text-sm text-gray-700 font-medium">Drop a folder or files here</p>
                    <p className="text-xs text-gray-500 mb-4">Pictures: JPG, PNG, WebP. Audio: MP3, M4A, WAV, AAC, OGG, FLAC. Up to 100 MB each.</p>
                    <div className="flex flex-wrap justify-center gap-3">
                        <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border bg-gray-50 hover:bg-gray-100 text-gray-700 border-gray-200 cursor-pointer">
                            <FolderOpen className="w-4 h-4" />
                            <span className="text-sm font-medium">Choose folder</span>
                            <input
                                ref={folderInput}
                                type="file"
                                multiple
                                className="hidden"
                                data-testid="bulk-folder-input"
                                onChange={e => { if (e.target.files) takePick(pickedFromInput(e.target.files)); e.target.value = ''; }}
                            />
                        </label>
                        <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border bg-gray-50 hover:bg-gray-100 text-gray-700 border-gray-200 cursor-pointer">
                            <Files className="w-4 h-4" />
                            <span className="text-sm font-medium">Choose files</span>
                            <input
                                type="file"
                                multiple
                                accept="image/*,audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac"
                                className="hidden"
                                data-testid="bulk-files-input"
                                onChange={e => { if (e.target.files) takePick(pickedFromInput(e.target.files)); e.target.value = ''; }}
                            />
                        </label>
                    </div>
                    {reading && <p className="text-sm text-gray-500 mt-3 inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Reading files…</p>}
                    <form onSubmit={e => void loadDrive(e)} className="mt-5 pt-5 border-t border-gray-200 max-w-xl mx-auto" data-testid="bulk-drive">
                        <label htmlFor="bulk-drive-url" className="block text-sm text-gray-700 font-medium mb-2">Or load from a Google Drive link</label>
                        <div className="flex flex-col sm:flex-row gap-2">
                            <div className="relative flex-1">
                                <Link2 className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                    id="bulk-drive-url"
                                    type="url"
                                    value={driveUrl}
                                    onChange={e => setDriveUrl(e.target.value)}
                                    placeholder="https://drive.google.com/drive/folders/…"
                                    className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                                />
                            </div>
                            <Button type="submit" variant="outline" disabled={!driveUrl.trim() || driveLoading}>
                                {driveLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
                                {driveLoading ? 'Reading folder…' : 'Load'}
                            </Button>
                        </div>
                        <p className="text-xs text-gray-500 mt-2 text-left">Share the folder as “Anyone with the link”. The server copies the files straight from Drive.</p>
                        {driveError && <p className="text-sm text-red-600 mt-2 text-left" role="alert">{driveError}</p>}
                        {driveNote && <p className="text-sm text-gray-700 mt-2 text-left" data-testid="bulk-drive-note">{driveNote}</p>}
                    </form>
                </div>
            )}

            {phase === 'pick' && (duplicates.length > 0 || cleanResult) && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3" data-testid="bulk-duplicates">
                    {duplicates.length > 0 ? (
                        <p className="text-sm text-amber-800">
                            <strong>{duplicates.length}</strong> {duplicates.length === 1 ? 'name is' : 'names are'} used by more than one {label.toLowerCase()}
                            {' '}({duplicates.slice(0, 3).map(items => `${items[0].title} ×${items.length}`).join(', ')}{duplicates.length > 3 ? ', …' : ''}).
                            {' '}{"Files can't be matched to them until only one is left."}
                        </p>
                    ) : <span />}
                    {duplicates.length > 0 && (
                        <Button variant="outline" onClick={() => void removeExtraCopies()} disabled={cleaning || phase !== 'pick' || Boolean(otherRunning)}>
                            {cleaning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                            Remove {extraCopies} extra {extraCopies === 1 ? 'copy' : 'copies'}
                        </Button>
                    )}
                    {cleanResult && <p className="text-sm text-amber-900 w-full" data-testid="bulk-clean-result">{cleanResult}</p>}
                </div>
            )}

            {phase === 'pick' && otherRunning && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-800 inline-flex items-center gap-2" data-testid="bulk-busy">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {BULK_KINDS[otherRunning.kind].plural} are uploading. You can pick files now and upload them once that finishes.
                </div>
            )}

            {(picked.length > 0 || phase !== 'pick') && (
                <>
                    {phase === 'pick' && (
                        <div className="flex flex-wrap items-center justify-between gap-4">
                            <p className="text-sm text-gray-700" data-testid="bulk-summary">
                                <strong>{counts.update}</strong> to update, <strong>{counts.create}</strong> new
                                {counts.left > 0 && <>, <strong>{counts.left}</strong> left out</>}
                                {ignored.length > 0 && <>, {ignored.length} file{ignored.length === 1 ? '' : 's'} not used</>}
                            </p>
                            {usable.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="bulk-select">
                                    <span className="text-gray-500">Select:</span>
                                    {([
                                        ['All', () => true],
                                        ['None', () => false],
                                        ['Updates only', (row: PreviewRow) => row.status.state === 'update'],
                                        ['New only', (row: PreviewRow) => row.status.state === 'create'],
                                    ] as const).map(([name, keep]) => (
                                        <button
                                            key={name}
                                            type="button"
                                            onClick={() => selectOnly(keep)}
                                            className="px-3 py-1 rounded-full border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                                        >
                                            {name}
                                        </button>
                                    ))}
                                </div>
                            )}
                            {needsPickedType && (
                                <label className="text-sm text-gray-700 flex items-center gap-2">
                                    Type for new meditations without a group folder
                                    <select
                                        value={meditationType}
                                        onChange={e => setMeditationType(e.target.value)}
                                        className="px-3 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-purple-500 outline-none"
                                    >
                                        {MEDITATION_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                                    </select>
                                </label>
                            )}
                        </div>
                    )}

                    {phase !== 'pick' && (
                        <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl bg-gray-50 border border-gray-200">
                            <p className="text-sm text-gray-700 inline-flex items-center gap-2" data-testid="bulk-result">
                                {phase === 'running'
                                    ? <><Loader2 className="w-4 h-4 animate-spin" /> Uploading… {savedCount} of {runRows.length} saved so far. You can open other pages meanwhile; keep this browser tab open.</>
                                    : <>{savedCount} of {runRows.length} saved{failedCount > 0 && `, ${failedCount} failed`}.</>}
                            </p>
                            {phase === 'done' && (
                                <div className="flex gap-3">
                                    {failedCount > 0 && (
                                        <Button variant="outline" onClick={retryFailed}>
                                            <RotateCcw className="w-4 h-4" /> Retry failed
                                        </Button>
                                    )}
                                    <Button className={`bg-gradient-to-r ${accent.button} text-white rounded-xl`} onClick={leave}>
                                        Back to {plural}
                                    </Button>
                                </div>
                            )}
                        </div>
                    )}

                    <div className={`bg-gradient-to-r ${accent.soft} rounded-xl p-4 sm:p-6`}>
                        <div className="overflow-x-auto">
                            <table className="w-full bg-white rounded-lg overflow-hidden">
                                <thead className={`bg-gradient-to-r ${accent.head}`}>
                                    <tr>
                                        {phase === 'pick' && <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider w-10">Use</th>}
                                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">Picture</th>
                                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">{BULK_KINDS[kind].titleField === 'title' ? 'Title' : 'Name'}</th>
                                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">Audio</th>
                                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-700 uppercase tracking-wider">{phase === 'pick' ? 'Will' : 'Result'}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200">
                                    {shownRows.map(row => {
                                        const blocked = row.status.state === 'blocked';
                                        const off = blocked || skipped.has(row.key);
                                        const run = runs[row.key];
                                        return (
                                            <tr key={row.key} data-testid="bulk-row" className={phase === 'pick' && off ? 'bg-gray-50 text-gray-400' : ''}>
                                                {phase === 'pick' && (
                                                    <td className="px-4 py-3 align-top">
                                                        <input
                                                            type="checkbox"
                                                            aria-label={`Upload ${row.title}`}
                                                            checked={!off}
                                                            disabled={blocked}
                                                            onChange={e => setSkipped(prev => {
                                                                const next = new Set(prev);
                                                                if (e.target.checked) next.delete(row.key); else next.add(row.key);
                                                                return next;
                                                            })}
                                                            className="w-4 h-4 mt-2"
                                                        />
                                                    </td>
                                                )}
                                                <td className="px-4 py-3 align-top">
                                                    {row.image ? (
                                                        <div>
                                                            {thumbnails[row.key]
                                                                ? <img src={thumbnails[row.key]} alt="" className="w-14 h-14 rounded-lg object-cover" />
                                                                : <div className="w-14 h-14 rounded-lg bg-gray-100 flex items-center justify-center"><ImageIcon className="w-5 h-5 text-gray-400" /></div>}
                                                            <p className="text-xs text-gray-500 mt-1 max-w-[10rem] truncate" title={row.image.name}>{row.image.name}</p>
                                                            <FileProgress run={run?.image} bar={accent.bar} />
                                                        </div>
                                                    ) : (
                                                        <span className="text-xs text-gray-400">No picture</span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 align-top min-w-[14rem]">
                                                    {phase === 'pick' ? (
                                                        <input
                                                            type="text"
                                                            aria-label="Title"
                                                            value={row.title}
                                                            onChange={e => setTitles(prev => ({ ...prev, [row.key]: e.target.value }))}
                                                            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-900 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                                                        />
                                                    ) : (
                                                        <p className="text-sm font-medium text-gray-900">{row.title}</p>
                                                    )}
                                                    {row.parent && <p className="text-xs text-gray-500 mt-1">in {row.parent}</p>}
                                                </td>
                                                <td className="px-4 py-3 align-top">
                                                    {row.audio ? (
                                                        <div>
                                                            <p className="text-sm text-gray-700 inline-flex items-center gap-1.5 max-w-[14rem]">
                                                                <Music className="w-4 h-4 text-gray-400 flex-shrink-0" />
                                                                <span className="truncate" title={row.audio.name}>{row.audio.name}</span>
                                                            </p>
                                                            <p className="text-xs text-gray-500">
                                                                {isDriveFile(row.audio)
                                                                    ? (shownSeconds[row.key] != null ? `${formatLength(shownSeconds[row.key])} · Google Drive` : 'On Google Drive')
                                                                    : `${formatLength(shownSeconds[row.key])} · ${formatSize(row.audio.size)}`}
                                                            </p>
                                                            <FileProgress run={run?.audio} bar={accent.bar} />
                                                        </div>
                                                    ) : (
                                                        <span className="text-xs text-gray-400">No audio</span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 align-top text-sm">
                                                    {phase === 'pick' ? (
                                                        row.status.state === 'update' ? (
                                                            <span className="inline-flex flex-col">
                                                                <span className="inline-flex w-fit px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">Update</span>
                                                                <span className="text-xs text-gray-500 mt-1">
                                                                    {row.status.item.title}: new {[row.image && 'picture', row.audio && 'audio'].filter(Boolean).join(' and ')}
                                                                </span>
                                                            </span>
                                                        ) : row.status.state === 'create' ? (
                                                            <span className="inline-flex flex-col">
                                                                <span className="inline-flex w-fit px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">Add new</span>
                                                                {kind === 'meditation' && (
                                                                    <span className="text-xs text-gray-500 mt-1">Type: {meditationTypeFor(row, meditationType)}</span>
                                                                )}
                                                            </span>
                                                        ) : (
                                                            <span className="inline-flex flex-col">
                                                                <span className="inline-flex w-fit px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">Left out</span>
                                                                <span className="text-xs text-amber-700 mt-1">{row.status.reason}</span>
                                                            </span>
                                                        )
                                                    ) : run?.save.state === 'done' ? (
                                                        <span className="inline-flex items-center gap-1 text-green-700"><CheckCircle className="w-4 h-4" /> {run.save.message}</span>
                                                    ) : run?.save.state === 'failed' ? (
                                                        <span className="inline-flex items-start gap-1 text-red-600"><XCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /> {run.save.message}</span>
                                                    ) : run?.save.state === 'saving' ? (
                                                        <span className="inline-flex items-center gap-1 text-gray-600"><Loader2 className="w-4 h-4 animate-spin" /> Saving</span>
                                                    ) : (
                                                        <span className="text-gray-400">Waiting</span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        {shownRows.length === 0 && (
                            <p className="text-sm text-gray-500 text-center py-6">No pictures or audio files found in what you picked.</p>
                        )}
                    </div>

                    {phase === 'pick' && ignored.length > 0 && (
                        <details className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                            <summary className="text-sm font-medium text-amber-800 cursor-pointer inline-flex items-center gap-2">
                                <AlertCircle className="w-4 h-4" /> {ignored.length} file{ignored.length === 1 ? '' : 's'} not used
                            </summary>
                            <ul className="mt-3 space-y-1">
                                {ignored.map(item => (
                                    <li key={item.path} className="text-xs text-amber-900"><span className="font-medium">{item.path}</span>: {item.reason}</li>
                                ))}
                            </ul>
                        </details>
                    )}

                    {phase === 'pick' && (
                        <div className="flex justify-end gap-3">
                            <Button variant="outline" onClick={onDone}>Cancel</Button>
                            <Button
                                disabled={selected.length === 0 || Boolean(otherRunning)}
                                onClick={start}
                                className={`bg-gradient-to-r ${accent.button} text-white px-6 py-3 rounded-xl`}
                            >
                                <Upload className="w-4 h-4" /> Upload {selected.length} {selected.length === 1 ? label.toLowerCase() : plural.toLowerCase()}
                            </Button>
                        </div>
                    )}
                </>
            )}
        </div>
        </div>
    );
};

export default BulkMediaUpload;
