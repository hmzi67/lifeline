import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

// What the admin's bulk upload of meditation / sleep sound / sleep story media relies on:
// each file goes to POST /api/uploads, is served from /uploads in a way the app's players
// can stream, and the item is then saved with a partial PUT (or a POST for a new item).

const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bulk-media-'));
process.env.UPLOAD_PATH = uploadDir;

const mockPrisma: any = {
  meditation: { findUnique: jest.fn(), update: jest.fn(), findUniqueOrThrow: jest.fn() },
  meditationSession: { findFirst: jest.fn(), update: jest.fn(), create: jest.fn() },
  sleepStory: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
  sleepSound: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
};
mockPrisma.$transaction = jest.fn((work: (tx: unknown) => unknown) => work(mockPrisma));
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('../src/middleware/authenticate', () => ({
  __esModule: true,
  default: (req: any, _res: any, next: any) => {
    req.user = { id: 'admin-1', role: 'admin' };
    next();
  },
}));

const express = require('express') as typeof import('express');
const uploadRoutes = require('../src/routes/uploadRoutes').default;
const meditationRoutes = require('../src/routes/meditationRoutes').default;
const sleepStoryRoutes = require('../src/routes/sleepStoryRoutes').default;
const sleepSoundRoutes = require('../src/routes/sleepSoundRoutes').default;
const { serveUploads } = require('../src/middleware/upload') as typeof import('../src/middleware/upload');

// A short MP3 (ID3 header + frame bytes) and a 1x1 PNG: the API checks the bytes against the type.
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4093, 7)]);
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c80000000049454e44ae426082', 'hex');

let server: Server;
let base: string;

beforeAll(() => {
  const app = express();
  app.use(express.json());
  app.use('/api/uploads', uploadRoutes);
  app.use('/api/meditations', meditationRoutes);
  app.use('/api/sleep-stories', sleepStoryRoutes);
  app.use('/api/sleep-sounds', sleepSoundRoutes);
  app.use('/uploads', ...serveUploads());
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});
beforeEach(() => jest.clearAllMocks());

const upload = async (file: Buffer, type: string, name: string) => {
  const form = new FormData();
  form.append('file', new Blob([file], { type }), name);
  const response = await fetch(`${base}/api/uploads`, { method: 'POST', body: form });
  return { status: response.status, body: (await response.json()) as any };
};

const send = (method: 'PUT' | 'POST', url: string, body: unknown) =>
  fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('bulk media upload', () => {
  it('stores an upper-case .MP3 as audio and serves it in byte ranges, as phone players ask for it', async () => {
    const { status, body } = await upload(MP3, 'audio/mpeg', 'Brown Noise Calm.MP3');
    expect(status).toBe(201);
    expect(body.data.path).toMatch(/^\/uploads\/audio\/\d+-[0-9a-f-]+\.mp3$/);

    const whole = await fetch(`${base}${body.data.path}`);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('audio/mpeg');
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await whole.arrayBuffer()).equals(MP3)).toBe(true);

    const part = await fetch(`${base}${body.data.path}`, { headers: { Range: 'bytes=0-1023' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 0-1023/${MP3.length}`);
    expect((await part.arrayBuffer()).byteLength).toBe(1024);
  });

  it('serves an uploaded thumbnail as an image', async () => {
    const { body } = await upload(PNG, 'image/png', 'Evening Calm From Head to Toe.jpg.png');
    const served = await fetch(`${base}${body.data.path}`);
    expect(body.data.path).toMatch(/^\/uploads\/image\/.+\.png$/);
    expect(served.headers.get('content-type')).toBe('image/png');
  });

  it('refuses a picture sent with an audio type, so a mislabelled file is reported, not stored', async () => {
    const { status, body } = await upload(PNG, 'audio/mpeg', 'cover.mp3');
    expect(status).toBe(400);
    expect(body.message).toBe('File content does not match its type');
  });

  it('updates only the media of an existing sleep story', async () => {
    mockPrisma.sleepStory.findUnique.mockResolvedValue({ id: 's1', title: 'Ocean Lanterns' });
    mockPrisma.sleepStory.update.mockResolvedValue({ id: 's1' });
    const response = await send('PUT', '/api/sleep-stories/s1', { image: '/uploads/image/a.png', audioUrl: '/uploads/audio/a.mp3', duration: 3 });
    expect(response.status).toBe(200);
    expect(mockPrisma.sleepStory.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { image: '/uploads/image/a.png', audioUrl: '/uploads/audio/a.mp3', duration: 3 },
    });
  });

  it('updates only the media of an existing sleep sound', async () => {
    mockPrisma.sleepSound.findUnique.mockResolvedValue({ id: 'n1', name: 'Brown Noise Calm', duration: null });
    mockPrisma.sleepSound.update.mockResolvedValue({ id: 'n1' });
    await send('PUT', '/api/sleep-sounds/n1', { image: '/uploads/image/b.png', soundUrl: '/uploads/audio/b.mp3' });
    expect(mockPrisma.sleepSound.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { image: '/uploads/image/b.png', soundUrl: '/uploads/audio/b.mp3' },
    });
  });

  it("keeps a meditation's name, type and text when only its media and length change", async () => {
    mockPrisma.meditation.findUnique.mockResolvedValue({ id: 'm1', name: 'Stress Release Pause', type: 'stress_relief', soundUrl: 'https://example.com/old.mp3' });
    mockPrisma.meditationSession.findFirst.mockResolvedValue({ id: 'sess1', durationMinutes: 5 });
    mockPrisma.meditation.findUniqueOrThrow.mockResolvedValue({ id: 'm1', meditationSessions: [{ id: 'sess1', durationMinutes: 1 }] });

    const response = await send('PUT', '/api/meditations/m1', { image: '/uploads/image/c.png', soundUrl: '/uploads/audio/c.mp3', durationMinutes: 1 });
    expect(response.status).toBe(200);
    expect(mockPrisma.meditation.update).toHaveBeenCalledWith({
      where: { id: 'm1' },
      data: { name: 'Stress Release Pause', type: 'stress_relief', soundUrl: '/uploads/audio/c.mp3', image: '/uploads/image/c.png' },
    });
    expect(mockPrisma.meditationSession.update).toHaveBeenCalledWith({ where: { id: 'sess1' }, data: { durationMinutes: 1 } });
  });

  it('turns titles longer than the database columns into a 400 instead of a failed insert', async () => {
    const meditation = await send('POST', '/api/meditations', { name: 'x'.repeat(101), type: 'Guided', soundUrl: '/uploads/audio/a.mp3' });
    expect(meditation.status).toBe(400);
    expect(((await meditation.json()) as any).message).toBe('Must be at most 100 characters');

    const story = await send('POST', '/api/sleep-stories', { title: 'x'.repeat(151), audioUrl: '/uploads/audio/a.mp3' });
    expect(story.status).toBe(400);
    const sound = await send('POST', '/api/sleep-sounds', { name: 'x'.repeat(151), soundUrl: '/uploads/audio/a.mp3' });
    expect(sound.status).toBe(400);

    mockPrisma.sleepStory.create.mockResolvedValue({ id: 's2' });
    const longest = await send('POST', '/api/sleep-stories', { title: 'x'.repeat(150), audioUrl: '/uploads/audio/a.mp3' });
    expect(longest.status).toBe(201);
    expect(mockPrisma.meditation.update).not.toHaveBeenCalled();
  });
});
