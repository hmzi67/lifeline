import { create } from 'zustand';
import { useEffect } from 'react';
import api from '@/lib/axios';
import { handleApiError, uploadFile } from '@/services/crudService';
import { copyFromDrive, readUrlSeconds } from '@/services/driveImport';
import {
    BULK_KINDS, type BulkKind, type ExistingItem, type PreviewRow, type RowStatus,
    isDriveFile, meditationTypeFor, minutesFromSeconds, normalizeTitle, saveRequest, withUploadType,
} from '@/lib/bulkMedia';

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

/*
 * The bulk upload that is running (or has just finished). It lives here, not in the Bulk Upload
 * page, so it carries on when the admin opens another section; the floating progress card shows
 * it there, and the page shows it again when reopened. One upload runs at a time. Closing or
 * reloading the browser tab still stops it (the files only exist in this tab).
 */

/** `copying`: a Google Drive file the API is copying in (no progress to show until it is done). */
export type FileRun = { state: 'waiting' | 'uploading' | 'done' | 'failed'; fraction: number; url?: string; error?: string; copying?: boolean };
export type SaveRun = { state: 'waiting' | 'saving' | 'done' | 'failed'; message?: string };
export type RowRun = { image?: FileRun; audio?: FileRun; save: SaveRun };

export interface BulkRun {
    kind: BulkKind;
    phase: 'running' | 'done';
    rows: PreviewRow[];
    runs: Record<string, RowRun>;
    /** Audio lengths read before the start, in seconds. */
    seconds: Record<string, number | null>;
    /** Type for new meditations without a group folder. */
    meditationType: string;
}

interface BulkUploadState {
    run: BulkRun | null;
    /** The Bulk Upload page on screen, if any: the card hides while its own page shows. */
    viewing: BulkKind | null;
    /** Set by the card's "View": the list page of that kind opens its Bulk Upload page. */
    openRequest: BulkKind | null;
    start: (kind: BulkKind, rows: PreviewRow[], seconds: Record<string, number | null>, meditationType: string) => void;
    retryFailed: () => void;
    /** Forgets a finished upload (the card's close button, the page's "Back"). */
    dismiss: () => void;
    setViewing: (kind: BulkKind | null) => void;
    requestOpen: (kind: BulkKind | null) => void;
}

export const useBulkUploadStore = create<BulkUploadState>((set, get) => {
    const patchRun = (key: string, patch: (run: RowRun) => RowRun) =>
        set(state => (state.run ? {
            run: { ...state.run, runs: { ...state.run.runs, [key]: patch(state.run.runs[key] ?? { save: { state: 'waiting' } }) } },
        } : {}));

    const uploadOne = async (key: string, role: 'image' | 'audio', file: File | null): Promise<string | null | false> => {
        if (!file) return null;
        const done = get().run?.runs[key]?.[role];
        if (done?.state === 'done' && done.url) return done.url;
        const fromDrive = isDriveFile(file);
        patchRun(key, run => ({ ...run, [role]: { state: 'uploading', fraction: 0, copying: fromDrive } }));
        try {
            const url = fromDrive
                ? await copyFromDrive(file)
                : await uploadFile(withUploadType(file), '/uploads', fraction =>
                    patchRun(key, run => ({ ...run, [role]: { state: 'uploading', fraction } })));
            patchRun(key, run => ({ ...run, [role]: { state: 'done', fraction: 1, url } }));
            // A Drive file's length can't be read before it is copied: read it from the copy.
            if (fromDrive && role === 'audio' && get().run?.seconds[key] == null) {
                const seconds = await readUrlSeconds(url);
                set(state => (state.run ? { run: { ...state.run, seconds: { ...state.run.seconds, [key]: seconds } } } : {}));
            }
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
        const current = get().run!;
        try {
            // The preview may be out of date: another upload (another tab, or one started before
            // this page reloaded) can have added the item since. Adding it again made duplicates,
            // so a new item is looked up by name first and, if it is there by now, updated.
            let status: RowStatus = row.status;
            let alreadyThere = false;
            if (status.state === 'create') {
                const key = normalizeTitle(row.title);
                const found = (await loadExistingItems(current.kind)).filter(item => normalizeTitle(item.title) === key);
                if (found.length) {
                    status = { state: 'update', item: found[0] };
                    alreadyThere = true;
                }
            }
            const { method, url, body } = saveRequest(current.kind, status, {
                title: row.title,
                imageUrl,
                audioUrl,
                durationMinutes: minutesFromSeconds(current.seconds[row.key]),
                meditationType: meditationTypeFor(row, current.meditationType),
            });
            await api[method](url, body);
            patchRun(row.key, run => ({
                ...run,
                save: { state: 'done', message: alreadyThere ? 'Updated (it had been added already)' : status.state === 'update' ? 'Updated' : 'Created' },
            }));
        } catch (error) {
            patchRun(row.key, run => ({ ...run, save: { state: 'failed', message: handleApiError(error) } }));
        }
    };

    const runBatch = async (batch: PreviewRow[]) => {
        set(state => (state.run ? { run: { ...state.run, phase: 'running' } } : {}));
        for (const row of batch) {
            patchRun(row.key, run => ({
                image: row.image ? (run.image?.state === 'done' ? run.image : { state: 'waiting', fraction: 0 }) : undefined,
                audio: row.audio ? (run.audio?.state === 'done' ? run.audio : { state: 'waiting', fraction: 0 }) : undefined,
                save: { state: 'waiting' },
            }));
        }
        // One item at a time: the files are large and the server handles one upload well.
        for (const row of batch) await runRow(row);
        set(state => (state.run ? { run: { ...state.run, phase: 'done' } } : {}));
    };

    return {
        run: null,
        viewing: null,
        openRequest: null,
        start: (kind, rows, seconds, meditationType) => {
            if (get().run?.phase === 'running') return;
            set({ run: { kind, phase: 'running', rows, runs: {}, seconds, meditationType } });
            void runBatch(rows);
        },
        retryFailed: () => {
            const run = get().run;
            if (!run || run.phase === 'running') return;
            void runBatch(run.rows.filter(row => run.runs[row.key]?.save.state === 'failed'));
        },
        dismiss: () => {
            if (get().run?.phase === 'running') return;
            set({ run: null });
        },
        setViewing: viewing => set({ viewing }),
        requestOpen: openRequest => set({ openRequest }),
    };
});

/** Saved / failed / finished counts of a run. */
export const runCounts = (run: BulkRun) => {
    let saved = 0;
    let failed = 0;
    for (const row of run.rows) {
        const state = run.runs[row.key]?.save.state;
        if (state === 'done') saved++;
        else if (state === 'failed') failed++;
    }
    return { saved, failed, total: run.rows.length };
};

/** How far the whole upload is, 0 to 1: finished items plus the share of the item in progress. */
export const runProgress = (run: BulkRun) => {
    let progress = 0;
    for (const row of run.rows) {
        const rowRun = run.runs[row.key];
        if (!rowRun) continue;
        if (rowRun.save.state === 'done' || rowRun.save.state === 'failed') {
            progress += 1;
            continue;
        }
        const files = [rowRun.image, rowRun.audio].filter((f): f is FileRun => Boolean(f));
        if (files.length) progress += 0.95 * files.reduce((sum, f) => sum + (f.state === 'done' ? 1 : f.fraction), 0) / files.length;
    }
    return run.rows.length ? Math.min(1, progress / run.rows.length) : 1;
};

/** The item being uploaded or saved right now. */
export const currentRow = (run: BulkRun): PreviewRow | undefined =>
    run.rows.find(row => {
        const state = run.runs[row.key]?.save.state;
        return state !== 'done' && state !== 'failed' && (
            state === 'saving'
            || run.runs[row.key]?.image?.state === 'uploading'
            || run.runs[row.key]?.audio?.state === 'uploading'
        );
    });

/**
 * For the list pages: opens their Bulk Upload page when the floating card's "View details"
 * asks for it (also when that list is already on screen).
 */
export const useBulkOpenRequest = (kind: BulkKind, open: () => void) => {
    const requested = useBulkUploadStore(state => state.openRequest === kind);
    useEffect(() => {
        if (!requested) return;
        open();
        useBulkUploadStore.getState().requestOpen(null);
    }, [requested, open]);
};
