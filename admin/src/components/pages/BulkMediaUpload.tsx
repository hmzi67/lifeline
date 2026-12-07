import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertCircle, ArrowLeft, CheckCircle, FolderOpen, Files, Image as ImageIcon, Loader2,
    Music, RotateCcw, Upload, XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import api from '@/lib/axios';
import { handleApiError, uploadFile } from '@/services/crudService';
import { MEDITATION_TYPES } from '@/lib/meditationTypes';
import {
    BULK_KINDS, type BulkKind, type ExistingItem, type PickedFile, type PreviewRow,
    groupFiles, matchGroups, meditationTypeFor, minutesFromSeconds, saveRequest, withUploadType,
} from '@/lib/bulkMedia';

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

/** Every existing item of the kind (the lists return at most 100 per page). */
export const loadExistingItems = async (kind: BulkKind): Promise<ExistingItem[]> => {
    const { endpoint, titleField, audioField } = BULK_KINDS[kind];
    const items: ExistingItem[] = [];
    for (let page = 0; page < 100; page++) {
        const response = await api.get(endpoint, { params: { limit: 100, offset: items.length } });
        const rows: Record<string, unknown>[] = response.data?.data ?? [];
        items.push(...rows.map(row => ({
            id: String(row.id),
            title: String(row[titleField] ?? ''),
            image: (row.image as string | null) ?? null,
            audio: (row[audioField] as string | null) ?? null,
        })));
        const total = Number(response.data?.total ?? 0);
        if (rows.length < 100 || items.length >= total) break;
    }
    return items;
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

// ── Running the upload ───────────────────────────────────────────────────────

type FileRun = { state: 'waiting' | 'uploading' | 'done' | 'failed'; fraction: number; url?: string; error?: string };
type SaveRun = { state: 'waiting' | 'saving' | 'done' | 'failed'; message?: string };
type RowRun = { image?: FileRun; audio?: FileRun; save: SaveRun };

const ACCENTS: Record<BulkKind, { button: string; soft: string; head: string; icon: string; bar: string }> = {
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
    const [phase, setPhase] = useState<'pick' | 'running' | 'done'>('pick');
    const [runRows, setRunRows] = useState<PreviewRow[]>([]);
    const [runs, setRuns] = useState<Record<string, RowRun>>({});
    // Read when retrying, to reuse files that already uploaded.
    const runsRef = useRef(runs);
    runsRef.current = runs;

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
            if (!group.audio) continue;
            const key = group.key;
            readDuration(group.audio).then(value => {
                if (!cancelled) setSeconds(prev => ({ ...prev, [key]: value }));
            });
        }
        return () => { cancelled = true; };
    }, [groups, readDuration]);

    // Local previews of the picked pictures, released when the pick changes or the page closes.
    const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
    useEffect(() => {
        if (typeof URL.createObjectURL !== 'function') return;
        const urls: Record<string, string> = {};
        for (const group of groups) if (group.image) urls[group.key] = URL.createObjectURL(group.image);
        setThumbnails(urls);
        return () => Object.values(urls).forEach(url => URL.revokeObjectURL(url));
    }, [groups]);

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
    // New meditations take their group folder as their type; the rest get the one picked here.
    const needsPickedType = kind === 'meditation'
        && selected.some(r => r.status.state === 'create' && !meditationTypeFor(r, ''));

    const takePick = (files: PickedFile[]) => {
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

    // Leaving mid-upload would lose the rest of the batch.
    useEffect(() => {
        if (phase !== 'running') return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [phase]);

    const patchRun = (key: string, patch: (run: RowRun) => RowRun) =>
        setRuns(prev => ({ ...prev, [key]: patch(prev[key] ?? { save: { state: 'waiting' } }) }));

    const uploadOne = async (key: string, role: 'image' | 'audio', file: File | null): Promise<string | null | false> => {
        if (!file) return null;
        const done = runsRef.current[key]?.[role];
        if (done?.state === 'done' && done.url) return done.url;
        patchRun(key, run => ({ ...run, [role]: { state: 'uploading', fraction: 0 } }));
        try {
            const url = await uploadFile(withUploadType(file), '/uploads', fraction =>
                patchRun(key, run => ({ ...run, [role]: { state: 'uploading', fraction } })));
            patchRun(key, run => ({ ...run, [role]: { state: 'done', fraction: 1, url } }));
            return url;
        } catch (error) {
            patchRun(key, run => ({ ...run, [role]: { state: 'failed', fraction: 0, error: handleApiError(error) } }));
            return false;
        }
    };

    const runRow = async (row: PreviewRow) => {
        const imageUrl = await uploadOne(row.key, 'image', row.image);
        const audioUrl = await uploadOne(row.key, 'audio', row.audio);
        if (imageUrl === false || audioUrl === false) {
            patchRun(row.key, run => ({ ...run, save: { state: 'failed', message: 'Not saved: a file did not upload' } }));
            return;
        }
        patchRun(row.key, run => ({ ...run, save: { state: 'saving' } }));
        try {
            const { method, url, body } = saveRequest(kind, row.status, {
                title: row.title,
                imageUrl,
                audioUrl,
                durationMinutes: minutesFromSeconds(seconds[row.key]),
                meditationType: meditationTypeFor(row, meditationType),
            });
            await api[method](url, body);
            patchRun(row.key, run => ({
                ...run,
                save: { state: 'done', message: row.status.state === 'update' ? 'Updated' : 'Created' },
            }));
        } catch (error) {
            patchRun(row.key, run => ({ ...run, save: { state: 'failed', message: handleApiError(error) } }));
        }
    };

    const runAll = async (batch: PreviewRow[]) => {
        setPhase('running');
        for (const row of batch) {
            patchRun(row.key, run => ({
                image: row.image ? (run.image?.state === 'done' ? run.image : { state: 'waiting', fraction: 0 }) : undefined,
                audio: row.audio ? (run.audio?.state === 'done' ? run.audio : { state: 'waiting', fraction: 0 }) : undefined,
                save: { state: 'waiting' },
            }));
        }
        // One item at a time: the files are large and the server handles one upload well.
        for (const row of batch) await runRow(row);
        setPhase('done');
    };

    const start = () => {
        setRunRows(selected);
        void runAll(selected);
    };

    const failedRows = runRows.filter(row => runs[row.key]?.save.state === 'failed');
    const savedCount = runRows.filter(row => runs[row.key]?.save.state === 'done').length;
    const shownRows = phase === 'pick' ? rows : runRows;

    // Leaving is blocked while files upload: the rest of the batch would be lost.
    const backButton = (
        <Button variant="outline" onClick={onDone} disabled={phase === 'running'} className="flex items-center gap-2">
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
                    Pick the folder that holds one sub-folder per {label.toLowerCase()}, each with its picture and its audio.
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
                </div>
            )}

            {picked.length > 0 && (
                <>
                    {phase === 'pick' && (
                        <div className="flex flex-wrap items-center justify-between gap-4">
                            <p className="text-sm text-gray-700" data-testid="bulk-summary">
                                <strong>{counts.update}</strong> to update, <strong>{counts.create}</strong> new
                                {counts.left > 0 && <>, <strong>{counts.left}</strong> left out</>}
                                {ignored.length > 0 && <>, {ignored.length} file{ignored.length === 1 ? '' : 's'} not used</>}
                            </p>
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
                                    ? <><Loader2 className="w-4 h-4 animate-spin" /> Uploading… {savedCount} of {runRows.length} saved so far. Keep this page open.</>
                                    : <>{savedCount} of {runRows.length} saved{failedRows.length > 0 && `, ${failedRows.length} failed`}.</>}
                            </p>
                            {phase === 'done' && (
                                <div className="flex gap-3">
                                    {failedRows.length > 0 && (
                                        <Button variant="outline" onClick={() => void runAll(failedRows)}>
                                            <RotateCcw className="w-4 h-4" /> Retry failed
                                        </Button>
                                    )}
                                    <Button className={`bg-gradient-to-r ${accent.button} text-white rounded-xl`} onClick={onDone}>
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
                                                            <p className="text-xs text-gray-500">{formatLength(seconds[row.key])} · {formatSize(row.audio.size)}</p>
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
                                disabled={selected.length === 0}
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
