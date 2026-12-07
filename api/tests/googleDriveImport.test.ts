import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

// The admin's Bulk Upload can read a Google Drive folder shared as "Anyone with the link" (no
// API key): the folder from Drive's public folder view, files from its public download address.
// Drive is faked here with canned pages shaped like the real ones.

const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-import-'));
process.env.UPLOAD_PATH = uploadDir;

let role = 'admin';
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => ({})) }));
jest.mock('../src/middleware/authenticate', () => ({
  __esModule: true,
  default: (req: any, _res: any, next: any) => {
    req.user = { id: 'user-1', role };
    next();
  },
}));

const express = require('express') as typeof import('express');
const errorHandler = require('../src/middleware/errorHandler').default;
const uploadRoutes = require('../src/routes/uploadRoutes').default;
const drive = require('../src/services/googleDriveImport') as typeof import('../src/services/googleDriveImport');

const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4093, 7)]);
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c80000000049454e44ae426082', 'hex');

const ROOT = 'RootFolder00001';
const SUB = 'SubFolder000001';

const entry = (id: string, name: string, kind: 'folder' | string) => kind === 'folder'
  ? `<div class="flip-entry" id="entry-${id}" tabindex="0"><div class="flip-entry-info"><a href="https://drive.google.com/drive/folders/${id}" target="_blank"><div class="flip-entry-visual"></div><div class="flip-entry-list-icon"><img src="https://drive-thirdparty.googleusercontent.com/16/type/application/vnd.google-apps.folder+shared"></div><div class="flip-entry-title">${name}</div></a></div></div>`
  : `<div class="flip-entry" id="entry-${id}" tabindex="0"><div class="flip-entry-info"><a href="https://drive.google.com/file/d/${id}/view?usp=drive_web" target="_blank"><div class="flip-entry-visual"><img src="https://drive-thirdparty.googleusercontent.com/128/type/${kind}"></div><div class="flip-entry-title">${name}</div></a></div></div>`;
const folderPage = (title: string, entries: string[]) =>
  `<html><head><title>${title}</title></head><body><div class="flip-view-list">${entries.join('')}</div></body></html>`;

const PAGES: Record<string, string> = {
  [ROOT]: folderPage('‎Meditation &amp; Sleep', [
    entry(SUB, 'Body Scan', 'folder'),
    entry('RootAudio000001', '​Calm Breathing.mp3', 'audio/mpeg'),
  ]),
  [SUB]: folderPage('Body Scan', [
    entry('SubImage0000001', 'cover.png', 'image/png'),
    entry('SubAudio0000001', 'Body Scan.mp3', 'audio/mpeg'),
    entry(ROOT, 'Loop back', 'folder'),
  ]),
  SingleFile00001: '<html><head><title>Rain.mp3</title></head><body>preview</body></html>',
};

const page = (body: string, init: ResponseInit = {}) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' }, ...init });

const fakeFetch = jest.fn(async (input: string | URL | Request) => {
  const url = new URL(String(input));
  const id = url.searchParams.get('id') ?? '';
  if (url.pathname === '/embeddedfolderview') {
    return PAGES[id] ? page(PAGES[id]) : page('Not found', { status: 404 });
  }
  throw new Error(`unexpected ${url}`);
}) as unknown as typeof fetch;

const download = (body: Buffer | string, headers: Record<string, string>, url = 'https://drive.usercontent.google.com/download?id=x') => {
  const response = new Response(body, { status: 200, headers });
  Object.defineProperty(response, 'url', { value: url });
  return jest.fn(async () => response) as unknown as typeof fetch;
};

let server: Server;
let base: string;
beforeAll(() => {
  const app = express();
  app.use(express.json());
  app.use('/api/uploads', uploadRoutes);
  app.use(errorHandler);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});
beforeEach(() => {
  role = 'admin';
  jest.clearAllMocks();
});

describe('Google Drive links', () => {
  it.each([
    ['https://drive.google.com/drive/folders/1AbCdEfGhIjK_lm-no?usp=sharing', '1AbCdEfGhIjK_lm-no'],
    ['https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjK_lm-no', '1AbCdEfGhIjK_lm-no'],
    ['https://drive.google.com/file/d/1AbCdEfGhIjK_lm-no/view?usp=drive_link', '1AbCdEfGhIjK_lm-no'],
    ['https://drive.google.com/open?id=1AbCdEfGhIjK_lm-no', '1AbCdEfGhIjK_lm-no'],
    ['  1AbCdEfGhIjK_lm-no ', '1AbCdEfGhIjK_lm-no'],
    ['https://evil.example.com/drive/folders/1AbCdEfGhIjK_lm-no', null],
    ['https://drive.google.com/drive/my-drive', null],
    ['not a link', null],
  ])('reads the id in %s', (link, id) => {
    expect(drive.driveIdFromLink(link)).toBe(id);
  });
});

describe('listing a shared folder', () => {
  it('lists every file with its folder path, sub-folders included, once each', async () => {
    const listing = await drive.listDriveFolder(`https://drive.google.com/drive/folders/${ROOT}`, fakeFetch);
    expect(listing.name).toBe('Meditation & Sleep');
    expect(listing.truncated).toBe(false);
    expect(listing.files).toEqual([
      { id: 'RootAudio000001', name: 'Calm Breathing.mp3', folders: ['Meditation & Sleep'], mimeType: 'audio/mpeg' },
      { id: 'SubImage0000001', name: 'cover.png', folders: ['Meditation & Sleep', 'Body Scan'], mimeType: 'image/png' },
      { id: 'SubAudio0000001', name: 'Body Scan.mp3', folders: ['Meditation & Sleep', 'Body Scan'], mimeType: 'audio/mpeg' },
    ]);
    // The root folder linked from inside the sub-folder is not read again.
    expect(fakeFetch).toHaveBeenCalledTimes(2);
  });

  it('gives back the one file when the link is to a file', async () => {
    const listing = await drive.listDriveFolder('https://drive.google.com/file/d/SingleFile00001/view', fakeFetch);
    expect(listing.files).toEqual([{ id: 'SingleFile00001', name: 'Rain.mp3', folders: [], mimeType: null }]);
  });

  it('says to share the folder when Drive does not open it', async () => {
    await expect(drive.listDriveFolder('https://drive.google.com/drive/folders/Unknown0000001', fakeFetch))
      .rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('Anyone with the link') });
  });

  it('refuses a link that is not Google Drive', async () => {
    await expect(drive.listDriveFolder('https://example.com/folder', fakeFetch)).rejects.toMatchObject({ statusCode: 400 });
    expect(fakeFetch).not.toHaveBeenCalled();
  });
});

describe('copying a file in', () => {
  it('stores an mp3 Drive sends as octet-stream as audio, with the same byte check as an upload', async () => {
    const file = await drive.importDriveFile('SubAudio0000001', 'Body Scan.mp3',
      download(MP3, { 'content-type': 'application/octet-stream', 'content-length': String(MP3.length) }));
    expect(file).toMatchObject({ type: 'audio', mimeType: 'audio/mpeg', size: MP3.length });
    expect(file.path).toMatch(/^\/uploads\/audio\/\d+-[0-9a-f-]+\.mp3$/);
    expect(fs.readFileSync(path.join(uploadDir, 'audio', file.filename))).toEqual(MP3);
  });

  it('stores a picture', async () => {
    const file = await drive.importDriveFile('SubImage0000001', 'cover.png', download(PNG, { 'content-type': 'image/png' }));
    expect(file).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(fs.existsSync(path.join(uploadDir, 'image', file.filename))).toBe(true);
  });

  it('refuses a file whose bytes are not what its name says, and leaves nothing behind', async () => {
    const before = fs.readdirSync(path.join(uploadDir, 'audio'));
    await expect(drive.importDriveFile('SubAudio0000001', 'fake.mp3', download(Buffer.from('<?php echo 1; ?>'.repeat(20)), { 'content-type': 'audio/mpeg' })))
      .rejects.toMatchObject({ statusCode: 400, code: 'INVALID_FILE_CONTENT' });
    expect(fs.readdirSync(path.join(uploadDir, 'audio'))).toEqual(before);
  });

  it('refuses the web page Drive sends for a file that is not shared', async () => {
    await expect(drive.importDriveFile('SubAudio0000001', 'Body Scan.mp3', download('<html>Sign in</html>', { 'content-type': 'text/html; charset=utf-8' })))
      .rejects.toMatchObject({ statusCode: 400, code: 'DRIVE_NOT_A_FILE' });
  });

  it('refuses videos and other files', async () => {
    await expect(drive.importDriveFile('SubAudio0000001', 'clip.mp4', download(MP3, { 'content-type': 'video/mp4' })))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_FILE_TYPE' });
    await expect(drive.importDriveFile('SubAudio0000001', 'notes.pdf', download(MP3, { 'content-type': 'application/pdf' })))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_FILE_TYPE' });
  });

  it('refuses a file over the upload limit before reading it', async () => {
    await expect(drive.importDriveFile('SubAudio0000001', 'Long.mp3', download(MP3, { 'content-type': 'audio/mpeg', 'content-length': String(200 * 1024 * 1024) })))
      .rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
  });

  it('refuses a download that ends up somewhere other than Google', async () => {
    await expect(drive.importDriveFile('SubAudio0000001', 'Body Scan.mp3', download(MP3, { 'content-type': 'audio/mpeg' }, 'https://evil.example.com/x.mp3')))
      .rejects.toMatchObject({ code: 'DRIVE_REDIRECT' });
  });
});

describe('Drive routes', () => {
  const post = (url: string, body: unknown) =>
    fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('are for admins only', async () => {
    role = 'user';
    expect((await post('/api/uploads/drive/list', { url: ROOT })).status).toBe(403);
    expect((await post('/api/uploads/drive/import', { id: 'SubAudio0000001', name: 'a.mp3' })).status).toBe(403);
  });

  it('answer a bad link with a clear message', async () => {
    const response = await post('/api/uploads/drive/list', { url: 'https://example.com/x' });
    expect(response.status).toBe(400);
    expect(((await response.json()) as any).error.message).toMatch(/Google Drive folder link/);
  });
});
