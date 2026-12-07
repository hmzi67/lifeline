import api from '@/lib/axios';
import { type DriveFile, type PickedFile, driveFile } from '@/lib/bulkMedia';

/*
 * Bulk Upload from a Google Drive folder shared as "Anyone with the link". The API reads the
 * folder and copies each file in itself (no Google key; nothing passes through the browser).
 */

export interface DriveListing {
    /** The shared folder's name. */
    name: string;
    files: PickedFile[];
    /** The folder was larger than the API reads in one go; some files are missing. */
    truncated: boolean;
}

interface ListedFile {
    id: string;
    name: string;
    folders: string[];
    mimeType: string | null;
}

/** The files in a shared Drive folder (and its sub-folders), as picked files with their folder path. */
export const listDriveLink = async (url: string): Promise<DriveListing> => {
    const response = await api.post('/uploads/drive/list', { url });
    const data = response.data?.data ?? {};
    const files: ListedFile[] = data.files ?? [];
    return {
        name: String(data.name ?? ''),
        truncated: Boolean(data.truncated),
        files: files.map(file => ({ file: driveFile(file.id, file.name, file.mimeType), folders: file.folders ?? [] })),
    };
};

/** Has the API copy one Drive file into the uploads; the file's address there. */
export const copyFromDrive = async (file: DriveFile): Promise<string> => {
    const response = await api.post('/uploads/drive/import', { id: file.driveId, name: file.name });
    const url = response.data?.data?.url;
    if (!url) throw new Error('The copy finished but no file address came back.');
    return url;
};

/** The length in seconds of the audio at an address, read by the browser; null when it can't tell. */
export const readUrlSeconds = (url: string): Promise<number | null> =>
    new Promise(resolve => {
        if (typeof Audio === 'undefined') return resolve(null);
        const audio = new Audio();
        const timer = setTimeout(() => finish(null), 20_000);
        const finish = (seconds: number | null) => {
            clearTimeout(timer);
            audio.removeAttribute('src');
            resolve(seconds);
        };
        audio.preload = 'metadata';
        audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) ? audio.duration : null);
        audio.onerror = () => finish(null);
        audio.src = url;
    });
