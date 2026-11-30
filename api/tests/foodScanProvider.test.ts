import type { AddressInfo } from 'node:net';
import { normalizeFoodScanResult, scanFood } from '../src/controllers/foodScanController';

// A real photo starts with its format's bytes and is bigger than a couple of KB.
const photo = (head: number[] | string, size = 4000) => {
  const start = typeof head === 'string' ? Buffer.from(head, 'binary') : Buffer.from(head);
  return Buffer.concat([start, Buffer.alloc(size - start.length, 7)]).toString('base64');
};
const JPEG = photo([0xff, 0xd8, 0xff, 0xe0]);
const PNG = photo([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = photo('RIFF\x00\x00\x00\x00WEBPVP8 ');
const HEIC = photo('\x00\x00\x00\x18ftypheic');

const call = async (body: Record<string, unknown>) => {
  const res: any = { statusCode: 0, body: null };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (value: unknown) => { res.body = value; return res; };
  await scanFood({ body: { image_base64: JPEG, mime_type: 'image/jpeg', ...body } } as any, res);
  return res;
};

const modelSays = (answer: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 });

describe('food scan provider', () => {
  const savedKey = process.env.OPENAI_API_KEY;
  const answer = { is_food: true, image_quality: 'good', items: [{ name: 'Apple', calories_kcal: 95, macros: {}, confidence: 'high' }] };
  let fetchMock: jest.SpyInstance;
  let errorLog: jest.SpyInstance;

  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'openai-key';
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(modelSays(answer));
    errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    fetchMock.mockRestore();
    errorLog.mockRestore();
    delete process.env.AI_FOOD_SCAN_MAX_TOKENS;
    delete process.env.AI_FOOD_SCAN_REASONING_EFFORT;
  });
  afterAll(() => {
    if (savedKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = savedKey;
  });

  const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);

  it('sends the photo to OpenAI once the user agreed to it', async () => {
    const res = await call({ ai_provider: 'openai' });
    expect(res.statusCode).toBe(200);
    expect(res.body.items[0].name).toBe('Apple');
    expect(res.body.warnings).toEqual([]);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/chat/completions');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer openai-key');
  });

  it('never sends an older build’s photo anywhere', async () => {
    const res = await call({});
    expect(res.statusCode).toBe(503);
    expect(res.body.message).toMatch(/update Lifeline/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hides a refused key from the user', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 401 }));
    const res = await call({ ai_provider: 'openai' });
    expect(res.statusCode).toBe(503);
    expect(res.body.message).not.toMatch(/key/i);
  });

  describe('what is sent', () => {
    it('asks for at most 1500 tokens unless the server says otherwise', async () => {
      await call({ ai_provider: 'openai' });
      expect(sentBody().max_completion_tokens).toBe(1500);
      expect(sentBody()).not.toHaveProperty('reasoning_effort');

      fetchMock.mockClear();
      process.env.AI_FOOD_SCAN_MAX_TOKENS = '900';
      process.env.AI_FOOD_SCAN_REASONING_EFFORT = 'low';
      await call({ ai_provider: 'openai' });
      expect(sentBody()).toMatchObject({ max_completion_tokens: 900, reasoning_effort: 'low' });
    });

    it('names the type the bytes show, whatever the app said', async () => {
      for (const [image, type] of [[PNG, 'image/png'], [WEBP, 'image/webp'], [HEIC, 'image/heic'], [JPEG, 'image/jpeg']]) {
        fetchMock.mockClear();
        fetchMock.mockResolvedValue(modelSays(answer));
        const res = await call({ ai_provider: 'openai', image_base64: image, mime_type: 'image/jpeg' });
        expect(res.statusCode).toBe(200);
        expect(sentBody().messages[1].content[1].image_url.url.startsWith(`data:${type};base64,`)).toBe(true);
      }
    });

    it('asks for one person’s serving and its grams', async () => {
      await call({ ai_provider: 'openai' });
      const prompt = sentBody().messages[0].content;
      expect(prompt).toMatch(/ONE person's serving/);
      expect(prompt).toMatch(/estimated_grams/);
      expect(prompt).toMatch(/roti/);
    });
  });

  describe('photos that are not photos', () => {
    it.each([
      ['a text file', Buffer.from('hello there, this is not a picture'.repeat(200)).toString('base64')],
      ['a PDF', photo('%PDF-1.7')],
      ['a tiny image', photo([0xff, 0xd8, 0xff, 0xe0], 1000)],
    ])('turns away %s before calling the AI service', async (_what, image) => {
      const res = await call({ ai_provider: 'openai', image_base64: image });
      expect(res.statusCode).toBe(400);
      expect(res.body).toEqual({ error_code: 'bad_request', message: "That doesn't look like a photo. Please try another picture." });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('when the AI service fails', () => {
    const failing = (status: number, error: Record<string, string>) =>
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ error }), { status }));

    it('says the scanner is unavailable when the account is out of credit, not "too many scans"', async () => {
      failing(429, { code: 'insufficient_quota', type: 'insufficient_quota', message: 'You exceeded your current quota' });
      const res = await call({ ai_provider: 'openai' });
      expect(res.statusCode).toBe(503);
      expect(res.body).toEqual({ error_code: 'server', message: 'The food scanner is unavailable right now. Please try again later.' });
    });

    it('still asks to wait a moment on a real rate limit', async () => {
      failing(429, { code: 'rate_limit_exceeded', type: 'requests' });
      const res = await call({ ai_provider: 'openai' });
      expect(res.statusCode).toBe(429);
      expect(res.body.error_code).toBe('rate_limit');
    });

    it('logs the status and error code, never the photo', async () => {
      failing(429, { code: 'insufficient_quota', type: 'insufficient_quota' });
      await call({ ai_provider: 'openai' });
      const logged = errorLog.mock.calls.map((args) => args.join(' ')).join('\n');
      expect(logged).toMatch(/429/);
      expect(logged).toMatch(/insufficient_quota/);
      expect(logged).not.toContain(JPEG.slice(0, 40));
    });

    it('logs a refusal and an empty answer', async () => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: null, refusal: 'I cannot help' }, finish_reason: 'stop' }] }), { status: 200 }));
      expect((await call({ ai_provider: 'openai' })).statusCode).toBe(502);
      expect(errorLog.mock.calls.flat().join(' ')).toMatch(/refused/);

      errorLog.mockClear();
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }), { status: 200 }));
      expect((await call({ ai_provider: 'openai' })).statusCode).toBe(502);
      expect(errorLog.mock.calls.flat().join(' ')).toMatch(/no answer.*length/);
    });
  });
});

describe('reading the model’s answer', () => {
  const item = (extra: Record<string, unknown>) => ({ name: 'Daal', confidence: 'high', macros: {}, ...extra });

  it('reads numbers written as text', () => {
    const result = normalizeFoodScanResult({
      is_food: true,
      items: [item({ calories_kcal: '250 kcal', estimated_grams: '200', macros: { protein_g: '12', carbs_g: '30 g', fat_g: 9 } })],
    });
    expect(result.items[0]).toMatchObject({ calories_kcal: 250, estimated_grams: 200, macros: { protein_g: 12, carbs_g: 30, fat_g: 9 } });
  });

  it('passes on grams, and null when the model did not give them', () => {
    const result = normalizeFoodScanResult({ is_food: true, items: [item({ calories_kcal: 120, estimated_grams: 40 }), item({ calories_kcal: 200 })] });
    expect(result.items.map((i) => i.estimated_grams)).toEqual([40, null]);
  });

  it('totals the items, using the model’s own total only when no item has calories', () => {
    const summed = normalizeFoodScanResult({
      is_food: true,
      total_calories_kcal: 900,
      items: [item({ calories_kcal: 300 }), item({ calories_kcal: '120' }), item({ calories_kcal: null })],
    });
    expect(summed.total_calories_kcal).toBe(420);

    const fallback = normalizeFoodScanResult({ is_food: true, total_calories_kcal: '650', items: [item({ calories_kcal: null })] });
    expect(fallback.total_calories_kcal).toBe(650);
  });

  it('keeps a very large item but marks it unsure and says so', () => {
    const result = normalizeFoodScanResult({ is_food: true, items: [item({ name: 'Biryani (whole pot)', calories_kcal: 3200 })] });
    expect(result.items[0]).toMatchObject({ calories_kcal: 3200, confidence: 'low' });
    expect(result.warnings).toEqual(['portion_large']);
  });

  it('scales protein, carbs and fat to the calories when they clearly disagree', () => {
    // 4*10 + 4*20 + 9*10 = 210 kcal from macros, but the item says 420: everything doubles.
    const result = normalizeFoodScanResult({ is_food: true, items: [item({ calories_kcal: 420, macros: { protein_g: 10, carbs_g: 20, fat_g: 10 } })] });
    expect(result.items[0].macros).toEqual({ protein_g: 20, carbs_g: 40, fat_g: 20 });
    expect(result.warnings).toEqual(['macros_adjusted']);
  });

  it('leaves macros that are close enough, or partly unknown', () => {
    const close = normalizeFoodScanResult({ is_food: true, items: [item({ calories_kcal: 240, macros: { protein_g: 10, carbs_g: 20, fat_g: 10 } })] });
    expect(close.items[0].macros).toEqual({ protein_g: 10, carbs_g: 20, fat_g: 10 });
    const partial = normalizeFoodScanResult({ is_food: true, items: [item({ calories_kcal: 800, macros: { protein_g: 10, carbs_g: null, fat_g: 5 } })] });
    expect(partial.items[0].macros).toEqual({ protein_g: 10, carbs_g: null, fat_g: 5 });
    expect([...close.warnings, ...partial.warnings]).toEqual([]);
  });

  it('treats "food" with nothing named as no food found', () => {
    const result = normalizeFoodScanResult({ is_food: true, items: [], total_calories_kcal: 500 });
    expect(result).toMatchObject({ is_food: false, items: [], total_calories_kcal: null, warnings: [] });
    expect(result.reason_if_not_food).toMatch(/couldn't pick out any food/);
  });
});

describe('daily scan limit', () => {
  const saved = { ...process.env };
  afterAll(() => { process.env = saved; });

  it('stops a user after the day’s scans and says they can scan again tomorrow', async () => {
    process.env.FOOD_SCAN_DAILY_MAX = '2';
    process.env.FOOD_SCAN_RATE_LIMIT_MAX = '100';
    let router: any;
    jest.isolateModules(() => {
      jest.doMock('../src/middleware/authenticate', () => ({
        __esModule: true,
        default: (req: any, _res: any, next: any) => { req.user = { id: req.headers['x-user'] }; next(); },
      }));
      jest.doMock('../src/controllers/foodScanController', () => ({ scanFood: (_req: any, res: any) => res.status(200).json({ ok: true }) }));
      router = require('../src/routes/foodScanRoutes').default;
    });
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/scan', router);
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const scan = (user: string) =>
      fetch(`http://127.0.0.1:${port}/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-user': user },
        body: JSON.stringify({ image_base64: 'AAAA', ai_provider: 'openai' }),
      });

    try {
      expect((await scan('u1')).status).toBe(200);
      expect((await scan('u1')).status).toBe(200);
      const third = await scan('u1');
      expect(third.status).toBe(429);
      const body = await third.json();
      expect(body.error_code).toBe('rate_limit');
      expect(body.message).toMatch(/scan again tomorrow/);
      // Someone else still has their own scans.
      expect((await scan('u2')).status).toBe(200);
    } finally {
      server.close();
    }
  });
});

it('lets the agreed service through the request check', async () => {
  const { foodScanBody } = await import('../src/validators/trackingSchemas');
  expect(foodScanBody.parse({ image_base64: 'AAAA', ai_provider: 'openai' })).toMatchObject({ ai_provider: 'openai' });
});
