import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { AppError } from '../middleware/errorHandler.js';
import {
  MEDIA_UPLOAD_MAX_BYTES,
  contentMatchesType,
  getMediaCategory,
  getUploadRootPath,
  shrinkImage,
  storedFileName,
  type MediaCategory,
} from '../middleware/upload.js';

/*
 * Copies pictures and audio from a Google Drive folder shared as "Anyone with the link" into
 * the uploads, for the admin's Bulk Upload. No Google API key: the folder is read from Drive's
 * public folder view (embeddedfolderview) and files from its public download address. Google
 * does not document those for this use, so they may change; the errors below say what failed.
 */

type FetchLike = typeof fetch;

export interface DriveFile {
  id: string;
  name: string;
  /** Folder names from the shared folder down to the file, the shared folder first. */
  folders: string[];
  /** The MIME type Drive shows for it, when it shows one. */
  mimeType: string | null;
}

export interface DriveListing {
  name: string;
  files: DriveFile[];
  /** True when the listing stopped at a limit below. */
  truncated: boolean;
}

const MAX_FILES = 3000;
const MAX_FOLDERS = 300;
const MAX_DEPTH = 8;
const FOLDER_FETCHES_AT_ONCE = 4;

const ID = /^[A-Za-z0-9_-]{10,200}$/;

/** The Drive id in a folder or file link (or a bare id); null when there is none. */
export const driveIdFromLink = (link: string): string | null => {
  const text = String(link ?? '').trim();
  if (ID.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!/(^|\.)google\.com$/.test(url.hostname)) return null;
  const fromPath = url.pathname.match(/\/(?:folders|d)\/([A-Za-z0-9_-]{10,200})/);
  const id = fromPath?.[1] ?? url.searchParams.get('id');
  return id && ID.test(id) ? id : null;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Text from Drive's HTML: entities decoded, invisible direction marks and zero-width spaces dropped. */
const cleanText = (html: string) =>
  html
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
    .trim();

interface FolderPage {
  title: string;
  /** False when the id is a single file, not a folder. */
  isFolder: boolean;
  entries: { id: string; name: string; isFolder: boolean; mimeType: string | null }[];
}

/** Reads one folder (or file) from Drive's public folder view. */
export const parseFolderPage = (html: string): FolderPage => {
  const title = cleanText(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '');
  const entries: FolderPage['entries'] = [];
  const entry = /class="flip-entry" id="entry-([A-Za-z0-9_-]+)"[\s\S]*?<a href="([^"]+)"([\s\S]*?)class="flip-entry-title">([\s\S]*?)<\/div>/g;
  for (const match of html.matchAll(entry)) {
    const [, id, href, middle, name] = match;
    entries.push({
      id,
      name: cleanText(name),
      isFolder: /\/folders\//.test(href),
      mimeType: middle.match(/\/type\/([a-z]+\/[a-z0-9.+-]+)/i)?.[1]?.toLowerCase() ?? null,
    });
  }
  return { title, isFolder: html.includes('flip-view') || entries.length > 0, entries };
};

const fetchFolderPage = async (id: string, fetchImpl: FetchLike): Promise<FolderPage> => {
  let response: Response;
  try {
    response = await fetchImpl(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(id)}`, {
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new AppError('Could not reach Google Drive. Try again in a moment.', 502, 'DRIVE_UNREACHABLE');
  }
  if (response.status === 404 || response.status === 403 || response.status === 401) {
    throw new AppError(
      'Google Drive did not open that link. Check the link, and share the folder as "Anyone with the link".',
      400,
      'DRIVE_NOT_SHARED',
    );
  }
  if (!response.ok) {
    throw new AppError(`Google Drive answered ${response.status}. Try again in a moment.`, 502, 'DRIVE_ERROR');
  }
  return parseFolderPage(await response.text());
};

/** Every file in a shared folder and its sub-folders (or the one file a file link points at). */
export const listDriveFolder = async (link: string, fetchImpl: FetchLike = fetch): Promise<DriveListing> => {
  const rootId = driveIdFromLink(link);
  if (!rootId) {
    throw new AppError('That is not a Google Drive folder link.', 400, 'DRIVE_BAD_LINK');
  }
  const root = await fetchFolderPage(rootId, fetchImpl);
  if (!root.isFolder) {
    return { name: root.title, files: [{ id: rootId, name: root.title, folders: [], mimeType: null }], truncated: false };
  }

  const files: DriveFile[] = [];
  let truncated = false;
  let folderCount = 1;
  const seen = new Set([rootId]);
  let level: { page: FolderPage; folders: string[] }[] = [{ page: root, folders: [root.title || 'Drive folder'] }];

  for (let depth = 0; level.length; depth++) {
    const next: { id: string; folders: string[] }[] = [];
    for (const { page, folders } of level) {
      for (const item of page.entries) {
        if (item.isFolder) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          if (depth + 1 >= MAX_DEPTH || folderCount >= MAX_FOLDERS) {
            truncated = true;
            continue;
          }
          folderCount++;
          next.push({ id: item.id, folders: [...folders, item.name] });
        } else if (files.length < MAX_FILES) {
          files.push({ id: item.id, name: item.name, folders, mimeType: item.mimeType });
        } else {
          truncated = true;
        }
      }
    }
    level = [];
    // A few folders at a time: Drive slows down callers that ask for many at once.
    for (let i = 0; i < next.length; i += FOLDER_FETCHES_AT_ONCE) {
      const batch = next.slice(i, i + FOLDER_FETCHES_AT_ONCE);
      const pages = await Promise.all(batch.map(folder => fetchFolderPage(folder.id, fetchImpl)));
      pages.forEach((page, j) => level.push({ page, folders: batch[j].folders }));
    }
  }
  return { name: root.title, files, truncated };
};

const EXTENSION_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.flac': 'audio/flac',
};

/**
 * The type a Drive file is stored as: its name's extension when it names a picture or audio
 * type (Drive sends some files as application/octet-stream), else what Drive sent. The bytes
 * are checked against it afterwards, as for any upload.
 */
const typeFor = (name: string, sent: string | null): string | null => {
  const fromName = EXTENSION_TYPES[path.extname(name).toLowerCase()];
  if (fromName) return fromName;
  const base = (sent ?? '').split(';')[0].trim().toLowerCase();
  return base && getMediaCategory(base) ? base : null;
};

export interface ImportedFile {
  path: string;
  filename: string;
  type: MediaCategory;
  mimeType: string;
  size: number;
}

/** Copies one shared Drive file into the uploads, with the same checks as an upload. */
export const importDriveFile = async (id: string, name: string, fetchImpl: FetchLike = fetch): Promise<ImportedFile> => {
  if (!ID.test(String(id ?? ''))) throw new AppError('Bad Google Drive file id.', 400, 'DRIVE_BAD_ID');

  let response: Response;
  try {
    response = await fetchImpl(
      `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`,
      { redirect: 'follow', signal: AbortSignal.timeout(10 * 60_000) },
    );
  } catch {
    throw new AppError('Could not reach Google Drive. Try again in a moment.', 502, 'DRIVE_UNREACHABLE');
  }
  const finalHost = (() => {
    try { return new URL(response.url).hostname; } catch { return ''; }
  })();
  if (response.url && !/(^|\.)(google\.com|googleusercontent\.com)$/.test(finalHost)) {
    throw new AppError('Google Drive sent the file from an unexpected address.', 502, 'DRIVE_REDIRECT');
  }
  if (!response.ok || !response.body) {
    throw new AppError(
      response.status === 404 || response.status === 403
        ? 'Google Drive did not share this file. Share it as "Anyone with the link".'
        : `Google Drive answered ${response.status}.`,
      400,
      'DRIVE_DOWNLOAD_FAILED',
    );
  }
  const sentType = response.headers.get('content-type');
  if (sentType?.startsWith('text/html')) {
    // A sign-in or "can't scan for viruses" page instead of the file.
    throw new AppError('Google Drive sent a web page instead of the file. Share it as "Anyone with the link".', 400, 'DRIVE_NOT_A_FILE');
  }
  const mimeType = typeFor(name, sentType);
  const category = mimeType ? getMediaCategory(mimeType) : null;
  if (!mimeType || !category || category === 'video') {
    throw new AppError('Only pictures and audio can be copied from Google Drive.', 400, 'UNSUPPORTED_FILE_TYPE');
  }
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > MEDIA_UPLOAD_MAX_BYTES) {
    throw new AppError(`File is too large. Maximum upload size is ${MEDIA_UPLOAD_MAX_BYTES / 1024 / 1024}MB.`, 400, 'FILE_TOO_LARGE');
  }

  const directory = path.join(getUploadRootPath(), category);
  fs.mkdirSync(directory, { recursive: true });
  const filename = storedFileName(mimeType);
  const finalPath = path.join(directory, filename);
  const partPath = path.join(directory, `.${randomUUID()}.part`);

  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > MEDIA_UPLOAD_MAX_BYTES) {
        callback(new AppError(`File is too large. Maximum upload size is ${MEDIA_UPLOAD_MAX_BYTES / 1024 / 1024}MB.`, 400, 'FILE_TOO_LARGE'));
        return;
      }
      callback(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body as unknown as WebReadableStream), limit, fs.createWriteStream(partPath));
    if (size === 0) throw new AppError('Google Drive sent an empty file.', 400, 'DRIVE_EMPTY');
    if (!(await contentMatchesType(partPath, mimeType))) {
      throw new AppError('File content does not match its type', 400, 'INVALID_FILE_CONTENT');
    }
    await fs.promises.rename(partPath, finalPath);
  } catch (error) {
    await fs.promises.rm(partPath, { force: true });
    if (error instanceof AppError) throw error;
    throw new AppError('Copying the file from Google Drive failed. Try again.', 502, 'DRIVE_DOWNLOAD_FAILED');
  }
  // A failed resize keeps the original, as for uploads.
  const shrunk = await shrinkImage(finalPath, mimeType).catch(() => null);
  return { path: `/uploads/${category}/${filename}`, filename, type: category, mimeType, size: shrunk ?? size };
};
