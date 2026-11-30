import { randomBytes } from 'crypto';
import os from 'os';
import path from 'path';

const mockGenerateImage = jest.fn();
jest.mock('../src/services/aiGenerator/openai', () => ({ generateImage: (...args: unknown[]) => mockGenerateImage(...args) }));
jest.mock('../src/middleware/upload', () => ({
  getUploadRootPath: () => path.join(os.tmpdir(), 'lifeline-media-test'),
  storedFileName: () => `${Date.now()}-${Math.random().toString(36).slice(2)}.png`,
}));

import sharp from 'sharp';
import { compactPicture, pictureFor, stockVideo } from '../src/services/aiGenerator/media';

import { bestStockHit, coverStockSubject, exerciseStockSubject, mealStockSubject } from '../src/services/aiGenerator/stockSearch';

const subject = { prompt: 'a squat', stock: exerciseStockSubject('Squat') };
const signal = new AbortController().signal;
const json = (body: unknown) => ({ ok: true, headers: new Headers(), json: async () => body, arrayBuffer: async () => new ArrayBuffer(0) });
const bytes = () => ({ ok: true, headers: new Headers({ 'content-length': '3' }), arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });

const realFetch = global.fetch;
beforeEach(() => {
  jest.clearAllMocks();
  process.env.PIXABAY_API_KEY = 'test-key';
  mockGenerateImage.mockResolvedValue({ data: Buffer.from([9]), costUsd: 0.02 });
});
afterAll(() => {
  global.fetch = realFetch;
});

describe('stock_or_ai pictures', () => {
  it('uses the stock photo when Pixabay has a match, at no cost', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(json({ hits: [{ tags: 'squats, gym', largeImageURL: 'https://cdn.example/squat.jpg' }] })).mockResolvedValueOnce(bytes()) as any;
    const result = await pictureFor('stock_or_ai', subject, signal);
    expect(result.url).toMatch(/\/uploads\/image\//);
    expect(result.costUsd).toBe(0);
    expect(mockGenerateImage).not.toHaveBeenCalled();
  });

  it('falls back to an AI picture when Pixabay has no match', async () => {
    global.fetch = jest.fn().mockResolvedValue(json({ hits: [] })) as any;
    const result = await pictureFor('stock_or_ai', subject, signal);
    expect(mockGenerateImage).toHaveBeenCalledWith('a squat', signal);
    expect(result.url).toMatch(/\/uploads\/image\//);
    expect(result.costUsd).toBe(0.02);
  });

  it('plain stock does not fall back to AI', async () => {
    global.fetch = jest.fn().mockResolvedValue(json({ hits: [] })) as any;
    const result = await pictureFor('stock', subject, signal);
    expect(result.url).toBeNull();
    expect(mockGenerateImage).not.toHaveBeenCalled();
  });
});

describe('stock photos that match', () => {
  it('searches for the main dish in English', () => {
    expect(mealStockSubject('Anda bhurji with roti and chai').queries[0]).toBe('egg scrambled eggs');
    expect(mealStockSubject('Chicken salan with masoor dal and basmati chawal').queries).toEqual(['chicken curry', 'curry', 'chicken']);
    expect(mealStockSubject('Roasted chanay and chana chaat').queries).toEqual(['chickpeas']);
  });

  it('refuses photos that only share a word or are not food', () => {
    const eggs = mealStockSubject('Anda bhurji with roti and chai');
    const wrong = [{ tags: 'rice field, nature, wallpaper' }, { tags: 'chai, tea, black and white' }, { tags: 'egg, easter, decoration' }];
    expect(bestStockHit(wrong, eggs, 0)).toBeNull();
    const right = { tags: 'scrambled eggs, breakfast, plate' };
    expect(bestStockHit([...wrong, right], eggs, 0)).toBe(right);
    const chickpeas = mealStockSubject('Roasted chanay');
    expect(bestStockHit([{ tags: 'coffee beans, roasted, food' }], chickpeas, 0)).toBeNull();
  });

  it('wants the movement in an exercise photo, with every meaningful word of its name', () => {
    const pushUps = exerciseStockSubject('Wall Push-Ups');
    expect(bestStockHit([{ tags: 'plank, abs, sport, fitness' }], pushUps, 0)).toBeNull();
    // A floor push-up is not a wall push-up.
    expect(bestStockHit([{ tags: 'man, push-ups, fitness' }], pushUps, 0)).toBeNull();
    const right = { tags: 'wall, push-ups, fitness' };
    expect(bestStockHit([right], pushUps, 0)).toBe(right);
    expect(pushUps.queries).toEqual(['wall push ups exercise', 'wall push ups']);
  });

  it('keeps words that change the exercise (high, back, arm, leg, side)', () => {
    const cases: [string, string, string][] = [
      ['High Knees', 'knees, running, fitness', 'high knees, cardio, fitness'],
      ['Back Extension', 'extension, gym', 'back extension, gym, fitness'],
      ['Arm Circles', 'circles, fitness', 'arm circles, warm up, fitness'],
      ['Side Plank', 'plank, core, fitness', 'side plank, core, fitness'],
      ['Single Leg Deadlift', 'deadlift, barbell, gym', 'single leg deadlift, gym'],
    ];
    for (const [name, wrong, right] of cases) {
      const subject = exerciseStockSubject(name);
      expect(bestStockHit([{ tags: wrong }], subject)).toBeNull();
      expect(bestStockHit([{ tags: right }], subject)).toEqual({ tags: right });
    }
  });

  it('accepts a name written as one word, and the words of the photo page link', () => {
    const subject = exerciseStockSubject('Push Up');
    expect(bestStockHit([{ tags: 'pushups, fitness' }], subject)).toEqual({ tags: 'pushups, fitness' });
    const fromLink = { tags: 'woman, fitness', pageURL: 'https://pixabay.com/photos/woman-push-up-floor-4583748/' };
    expect(bestStockHit([fromLink], subject)).toBe(fromLink);
    // A photo that is not about fitness is never used, whatever its words.
    expect(bestStockHit([{ tags: 'push up, button' }], subject)).toBeNull();
  });

  it("wants all of a dish's main words, not just its main food", () => {
    const salan = mealStockSubject('Chicken salan with masoor dal');
    expect(salan.queries).toEqual(['chicken curry', 'curry', 'chicken']);
    // Found by the plain "chicken" search, but it is not a curry.
    expect(bestStockHit([{ tags: 'chicken, grilled, food' }], salan, 2)).toBeNull();
    expect(bestStockHit([{ tags: 'curry, rice, food' }], salan, 1)).toBeNull();
    const right = { tags: 'chicken curry, indian food, dinner' };
    expect(bestStockHit([right], salan, 2)).toBe(right);
    const oats = mealStockSubject('Overnight oats with banana');
    expect(bestStockHit([{ tags: 'oats, breakfast' }], oats)).toBeNull();
    expect(bestStockHit([{ tags: 'overnight oats, breakfast, jar' }], oats)).not.toBeNull();
  });

  it('checks a plan cover the same way', () => {
    const cover = coverStockSubject('Full Body workout', 'exercise');
    expect(bestStockHit([{ tags: 'beach, sunset, sea' }], cover)).toBeNull();
    expect(bestStockHit([{ tags: 'body, lotion, beauty' }], cover)).toBeNull();
    expect(bestStockHit([{ tags: 'full body, gym, fitness' }], cover)).not.toBeNull();
    const food = coverStockSubject('Keto healthy food', 'food');
    expect(bestStockHit([{ tags: 'gym, fitness, keto' }], food)).toBeNull();
    expect(bestStockHit([{ tags: 'keto, avocado, food' }], food)).not.toBeNull();
  });

  it('leaves a cover out when no stock photo shows it', async () => {
    global.fetch = jest.fn().mockResolvedValue(json({ hits: [{ tags: 'beach, sunset', largeImageURL: 'https://cdn.example/beach.jpg' }] })) as any;
    const result = await pictureFor('stock', { prompt: 'cover', stock: coverStockSubject('Legs workout', 'exercise') }, signal);
    expect(result.url).toBeNull();
    expect(result.note).toMatch(/No matching stock photo/);
  });

  it('wants every word of a short exercise name', () => {
    const hold = exerciseStockSubject('Standing Biceps Stretch');
    expect(bestStockHit([{ tags: 'biceps, man, gym' }], hold, 0)).toBeNull();
    const right = { tags: 'biceps, stretch, fitness' };
    expect(bestStockHit([right], hold, 0)).toBe(right);
  });

  it('leaves out a video that shows something else', async () => {
    global.fetch = jest.fn().mockResolvedValue(json({ hits: [{ tags: 'beach, sea, sand', videos: { small: { url: 'https://cdn.example/beach.mp4', width: 960 } } }] })) as any;
    const result = await stockVideo(exerciseStockSubject('Wall Push-Up'), signal);
    expect(result.url).toBeNull();
    expect(result.note).toMatch(/No matching stock video/);
  });

  it('a stock picture with no match is left out, with a note', async () => {
    global.fetch = jest.fn().mockResolvedValue(json({ hits: [{ tags: 'plank, gym', largeImageURL: 'https://cdn.example/plank.jpg' }] })) as any;
    const result = await pictureFor('stock', subject, signal);
    expect(result.url).toBeNull();
    expect(result.note).toMatch(/No matching stock photo/);
  });
});

describe('smaller pictures', () => {
  it('turns a large PNG into a JPEG no wider than 1280 px', async () => {
    // Random noise compresses badly as PNG, like a photo does.
    const noise = randomBytes(1600 * 900 * 3);
    const png = await sharp(noise, { raw: { width: 1600, height: 900, channels: 3 } }).png().toBuffer();

    const picture = await compactPicture(png, 'image/png');
    const meta = await sharp(picture.data).metadata();

    expect(picture.mimeType).toBe('image/jpeg');
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(1280);
    expect(picture.data.length).toBeLessThan(png.length);
  });

  it('keeps bytes it cannot read as they came', async () => {
    const odd = Buffer.from([1, 2, 3]);
    expect(await compactPicture(odd, 'image/png')).toEqual({ data: odd, mimeType: 'image/png' });
  });
});
