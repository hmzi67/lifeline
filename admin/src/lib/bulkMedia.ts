import { canonicalMeditationType } from './meditationTypes';

/**
 * Bulk upload of thumbnails and audio for Meditation, Sleep Sounds and Sleep Stories.
 *
 * The admin picks or drops a folder (or loose files). Each item's picture and audio sit
 * together in one folder, named after the item; file names are often unusable
 * ("Screenshot_9.png", "ElevenLabs_2026-11-25T08_15_02_Ava ... .mp3", "x .jpg.png"), so the
 * folder decides which files belong together and, with the files, what the item is called.
 * Everything here is pure, so the preview can be built and tested without the network.
 */

export type BulkKind = 'meditation' | 'sleep-sound' | 'sleep-story';

export const BULK_KINDS: Record<BulkKind, {
    label: string;
    plural: string;
    /** Folder names (normalised) that hold this kind's items in an export like "LifeLine/Meditation/...". */
    folders: string[];
    endpoint: string;
    titleField: 'name' | 'title';
    audioField: 'soundUrl' | 'audioUrl';
    /** Longest title the database column holds. */
    titleMax: number;
}> = {
    meditation: {
        label: 'Meditation', plural: 'Meditations', folders: ['meditation', 'meditations'],
        endpoint: '/meditations', titleField: 'name', audioField: 'soundUrl', titleMax: 100,
    },
    'sleep-sound': {
        label: 'Sleep Sound', plural: 'Sleep Sounds', folders: ['sleep sounds', 'sleep sound'],
        endpoint: '/sleep-sounds', titleField: 'name', audioField: 'soundUrl', titleMax: 150,
    },
    'sleep-story': {
        label: 'Sleep Story', plural: 'Sleep Stories', folders: ['sleep stories', 'sleep story'],
        endpoint: '/sleep-stories', titleField: 'title', audioField: 'audioUrl', titleMax: 150,
    },
};

/** Same limit as the API's admin media uploads. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

const IMAGE_TYPES: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
};
const AUDIO_TYPES: Record<string, string> = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac',
};
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'webm', 'avi', 'mkv', 'mpeg', 'mpg']);
/** System files a folder copy brings along; never worth mentioning. */
const JUNK_FILES = new Set(['thumbs.db', 'desktop.ini', '.ds_store']);

/**
 * Lower case, accents and punctuation dropped, spaces collapsed: "Be Present, Begin Again " ->
 * "be present begin again". Letters and digits of every script are kept ("Sueño", "雨の音").
 */
export const normalizeTitle = (value: string): string =>
    value
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

const extensionOf = (name: string) => {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

const KNOWN_EXTENSIONS = new Set([...Object.keys(IMAGE_TYPES), ...Object.keys(AUDIO_TYPES), ...VIDEO_EXTENSIONS]);

/**
 * A file name as a title: every media extension removed ("A Moment of Gratitude .jpg.png"),
 * a copy marker dropped ("Desert Stars at Midnight(1)"), underscores read as spaces.
 */
export const titleFromFileName = (name: string): string => {
    let base = name;
    for (;;) {
        const ext = extensionOf(base);
        if (!ext || !KNOWN_EXTENSIONS.has(ext)) break;
        base = base.slice(0, base.length - ext.length - 1).trimEnd();
    }
    return base
        .replace(/\s*\(\d+\)\s*$/, '')
        .replace(/_/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
};

export type FileRole = 'image' | 'audio';

export interface PickedFile {
    file: File;
    /** Folder path inside the pick, e.g. ["Meditation", "Focus Reset", "Return to the Present"]; [] for loose files. */
    folders: string[];
}

export interface IgnoredFile {
    path: string;
    reason: string;
}

export interface BulkGroup {
    key: string;
    /** Title read from the folder and files; the admin can change it in the preview. */
    title: string;
    /** Other titles the item may already exist under (the folder name when the files gave the title). */
    altTitles: string[];
    /**
     * Folder above the item's own one inside the section, e.g. "Body Scan Meditation": the group
     * the item belongs to. New meditations take it as their type.
     */
    parent: string | null;
    image: File | null;
    audio: File | null;
}

export interface ExistingItem {
    id: string;
    title: string;
    image: string | null;
    audio: string | null;
}

export const pathOf = ({ file, folders }: PickedFile) => [...folders, file.name].join('/');

/**
 * A file listed from a shared Google Drive folder: an empty stand-in carrying the Drive id. The
 * API copies it from Drive when the upload reaches it, so its size isn't known here.
 */
export type DriveFile = File & { driveId: string };

export const driveFile = (id: string, name: string, type?: string | null): DriveFile =>
    Object.assign(new File([], name, { type: type ?? '' }), { driveId: id });

export const isDriveFile = (file: File | null | undefined): file is DriveFile =>
    typeof (file as DriveFile | null | undefined)?.driveId === 'string';

/** Drive's small preview of a picture (Drive answers for files shared with anyone). */
export const driveThumbnailUrl = (file: DriveFile) =>
    `https://drive.google.com/thumbnail?id=${encodeURIComponent(file.driveId)}&sz=w200`;

/** "image" | "audio", or why the file is not used. */
export const classifyFile = (file: File): { role: FileRole } | { reason: string } => {
    const ext = extensionOf(file.name);
    if (IMAGE_TYPES[ext]) return { role: 'image' };
    if (AUDIO_TYPES[ext]) return { role: 'audio' };
    if (VIDEO_EXTENSIONS.has(ext)) return { reason: 'Video files are not used for these items' };
    return { reason: 'Not a picture or audio file' };
};

/**
 * The type sent with the upload. The API checks the bytes against it, and browsers leave
 * the type empty (or guess oddly) for some extensions, so it comes from the extension.
 */
export const uploadTypeFor = (file: File): string => {
    const ext = extensionOf(file.name);
    return IMAGE_TYPES[ext] || AUDIO_TYPES[ext] || file.type;
};

export const withUploadType = (file: File): File => {
    const type = uploadTypeFor(file);
    return type && type !== file.type ? new File([file], file.name, { type, lastModified: file.lastModified }) : file;
};

const sectionOf = (folders: string[]): { kind: BulkKind; index: number } | null => {
    for (let i = 0; i < folders.length; i++) {
        const name = normalizeTitle(folders[i]);
        const kind = (Object.keys(BULK_KINDS) as BulkKind[]).find(k => BULK_KINDS[k].folders.includes(name));
        if (kind) return { kind, index: i };
    }
    return null;
};

const sharedFileTitle = (image: File | null, audio: File | null): string | null => {
    if (!image || !audio) return null;
    const a = titleFromFileName(image.name);
    const b = titleFromFileName(audio.name);
    return a && normalizeTitle(a) === normalizeTitle(b) ? a : null;
};

/**
 * Turns the picked files into items: one per folder holding a picture and/or an audio file.
 * - Files under another section's folder ("Sleep Stories" while uploading meditations) are left out.
 * - A folder with more than one picture or audio file is split by file name instead.
 * - When the folder's picture and audio share a name, that name is the title (the folder
 *   name is kept as an alternative); otherwise the folder name is. A folder named only
 *   with a number ("1", "2") is read as "<parent folder> <number>".
 */
export const groupFiles = (picked: PickedFile[], kind: BulkKind): { groups: BulkGroup[]; ignored: IgnoredFile[] } => {
    const ignored: IgnoredFile[] = [];
    const byFolder = new Map<string, { folders: string[]; files: { file: File; role: FileRole }[] }>();
    let otherSection = 0;

    for (const item of picked) {
        if (JUNK_FILES.has(item.file.name.toLowerCase()) || item.file.name.startsWith('.')) continue;
        const section = sectionOf(item.folders);
        if (section && section.kind !== kind) {
            otherSection++;
            continue;
        }
        const folders = (section ? item.folders.slice(section.index + 1) : item.folders).map(f => f.trim());
        const classified = classifyFile(item.file);
        if ('reason' in classified) {
            ignored.push({ path: pathOf(item), reason: classified.reason });
            continue;
        }
        // A Drive file's size is checked by the API when it copies it.
        if (!isDriveFile(item.file) && item.file.size > MAX_UPLOAD_BYTES) {
            ignored.push({ path: pathOf(item), reason: 'Larger than 100 MB' });
            continue;
        }
        if (!isDriveFile(item.file) && item.file.size === 0) {
            ignored.push({ path: pathOf(item), reason: 'The file is empty' });
            continue;
        }
        const key = folders.join('/');
        const entry = byFolder.get(key) ?? { folders, files: [] };
        entry.files.push({ file: item.file, role: classified.role });
        byFolder.set(key, entry);
    }
    if (otherSection > 0) {
        ignored.push({
            path: `${otherSection} file${otherSection === 1 ? '' : 's'}`,
            reason: `In another section's folder, not ${BULK_KINDS[kind].plural}`,
        });
    }

    const groups: BulkGroup[] = [];
    const sortedFolders = [...byFolder.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [key, { folders, files }] of sortedFolders) {
        const images = files.filter(f => f.role === 'image');
        const audios = files.filter(f => f.role === 'audio');
        const folderName = folders.length ? folders[folders.length - 1] : '';
        const parentName = folders.length > 1 ? folders[folders.length - 2] : null;

        if (folderName && images.length <= 1 && audios.length <= 1) {
            const image = images[0]?.file ?? null;
            const audio = audios[0]?.file ?? null;
            const folderTitle = /^\d+$/.test(folderName) && parentName ? `${parentName} ${folderName}` : folderName;
            const fileTitle = sharedFileTitle(image, audio);
            const title = fileTitle ?? folderTitle;
            const altTitles = fileTitle && normalizeTitle(fileTitle) !== normalizeTitle(folderTitle) ? [folderTitle] : [];
            groups.push({
                key,
                title,
                altTitles,
                parent: parentName,
                image,
                audio,
            });
            continue;
        }

        // Loose files, or a folder holding several items: pair them by file name.
        const byName = new Map<string, { title: string; images: File[]; audios: File[] }>();
        for (const { file, role } of files) {
            const title = titleFromFileName(file.name);
            const nameKey = normalizeTitle(title);
            const entry = byName.get(nameKey) ?? { title, images: [], audios: [] };
            (role === 'image' ? entry.images : entry.audios).push(file);
            byName.set(nameKey, entry);
        }
        for (const [nameKey, entry] of [...byName.entries()].sort(([a], [b]) => a.localeCompare(b))) {
            const extras = [...entry.images.slice(1), ...entry.audios.slice(1)];
            for (const extra of extras) {
                ignored.push({ path: [...folders, extra.name].join('/'), reason: 'Another file already has this name' });
            }
            if (!nameKey) {
                for (const file of [...entry.images.slice(0, 1), ...entry.audios.slice(0, 1)]) {
                    ignored.push({ path: [...folders, file.name].join('/'), reason: 'No name to match it by' });
                }
                continue;
            }
            groups.push({
                key: `${key}#${nameKey}`,
                title: entry.title,
                altTitles: [],
                parent: folderName || null,
                image: entry.images[0] ?? null,
                audio: entry.audios[0] ?? null,
            });
        }
    }
    return { groups, ignored };
};

export type RowStatus =
    | { state: 'update'; item: ExistingItem }
    | { state: 'create' }
    | { state: 'blocked'; reason: string };

export interface PreviewRow extends BulkGroup {
    status: RowStatus;
}

/**
 * Decides what saving each item would do: update the existing item with the same title,
 * create a new one, or nothing (with the reason shown in the preview).
 */
export const matchGroups = (groups: BulkGroup[], existing: ExistingItem[], kind: BulkKind): PreviewRow[] => {
    const byTitle = new Map<string, ExistingItem[]>();
    for (const item of existing) {
        const key = normalizeTitle(item.title ?? '');
        if (!key) continue;
        byTitle.set(key, [...(byTitle.get(key) ?? []), item]);
    }
    const { titleMax, label } = BULK_KINDS[kind];

    const rows = groups.map((group): PreviewRow => {
        const title = group.title.trim();
        if (!normalizeTitle(title)) return { ...group, status: { state: 'blocked', reason: 'Give it a title' } };
        if (title.length > titleMax) {
            return { ...group, status: { state: 'blocked', reason: `Title is longer than ${titleMax} characters` } };
        }
        for (const candidate of [title, ...group.altTitles]) {
            const found = byTitle.get(normalizeTitle(candidate));
            if (!found) continue;
            if (found.length > 1) {
                return { ...group, status: { state: 'blocked', reason: `${found.length} existing items are called "${found[0].title}"; edit one first` } };
            }
            return { ...group, status: { state: 'update', item: found[0] } };
        }
        if (!group.audio) {
            return { ...group, status: { state: 'blocked', reason: `No audio file, and a new ${label.toLowerCase()} needs one` } };
        }
        return { ...group, status: { state: 'create' } };
    });

    // Two folders aiming at the same item would overwrite each other: only the first one goes.
    const seen = new Map<string, string>();
    return rows.map(row => {
        if (row.status.state === 'blocked') return row;
        const target = row.status.state === 'update' ? `id:${row.status.item.id}` : `new:${normalizeTitle(row.title)}`;
        const first = seen.get(target);
        if (first !== undefined) {
            return { ...row, status: { state: 'blocked', reason: `Same item as "${first}" above` } };
        }
        seen.set(target, row.title.trim());
        return row;
    });
};

/** Whole minutes for an audio length, as the API stores them (1 to 600). */
export const minutesFromSeconds = (seconds: number | null | undefined): number | null => {
    if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.min(600, Math.max(1, Math.round(seconds / 60)));
};

/** Longest meditation type the database column holds. */
export const MEDITATION_TYPE_MAX = 50;

/**
 * The type a new meditation gets: its group folder's name ("Evening Body Scan"), so the app
 * can tell the groups apart; the type picked on the page when it has no group folder (or a
 * name too long for the column). A folder named like a listed type ("breathing") gets the
 * list's spelling ("Breathing"). Existing meditations keep their type.
 */
export const meditationTypeFor = (group: Pick<BulkGroup, 'parent'>, fallback: string): string => {
    const parent = group.parent?.replace(/\s+/g, ' ').trim() ?? '';
    return parent && parent.length <= MEDITATION_TYPE_MAX ? canonicalMeditationType(parent) : fallback;
};

export interface SaveInput {
    title: string;
    imageUrl: string | null;
    audioUrl: string | null;
    durationMinutes: number | null;
    /** Type for a new meditation (see meditationTypeFor). */
    meditationType: string;
}

/**
 * The request that saves one item. An existing item only gets the new files (and, for
 * meditations and stories, the new audio's length); its title, text and category stay.
 * Sleep sounds keep their duration: an empty one means the sound loops in the app.
 */
export const saveRequest = (kind: BulkKind, status: RowStatus, input: SaveInput): { method: 'post' | 'put'; url: string; body: Record<string, unknown> } => {
    const { endpoint, titleField, audioField } = BULK_KINDS[kind];
    const body: Record<string, unknown> = {};
    if (input.imageUrl) body.image = input.imageUrl;
    if (input.audioUrl) body[audioField] = input.audioUrl;
    if (input.audioUrl && input.durationMinutes != null) {
        if (kind === 'meditation') body.durationMinutes = input.durationMinutes;
        if (kind === 'sleep-story') body.duration = input.durationMinutes;
    }

    if (status.state === 'update') {
        return { method: 'put', url: `${endpoint}/${status.item.id}`, body };
    }
    body[titleField] = input.title.trim();
    if (kind === 'meditation') body.type = input.meditationType;
    else body.isActive = true;
    return { method: 'post', url: endpoint, body };
};
