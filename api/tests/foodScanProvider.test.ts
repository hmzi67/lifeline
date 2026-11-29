import { scanFood } from '../src/controllers/foodScanController';

const call = async (body: Record<string, unknown>) => {
  const res: any = { statusCode: 0, body: null };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (value: unknown) => { res.body = value; return res; };
  await scanFood({ body: { image_base64: 'AAAA', mime_type: 'image/jpeg', ...body } } as any, res);
  return res;
};

describe('food scan provider', () => {
  const savedKey = process.env.OPENAI_API_KEY;
  const answer = { is_food: true, image_quality: 'good', items: [{ name: 'Apple', calories_kcal: 95, macros: {}, confidence: 'high' }] };
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'openai-key';
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 }),
    );
  });
  afterEach(() => fetchMock.mockRestore());
  afterAll(() => {
    if (savedKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = savedKey;
  });

  it('sends the photo to OpenAI once the user agreed to it', async () => {
    const res = await call({ ai_provider: 'openai' });
    expect(res.statusCode).toBe(200);
    expect(res.body.items[0].name).toBe('Apple');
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
});

it('lets the agreed service through the request check', async () => {
  const { foodScanBody } = await import('../src/validators/trackingSchemas');
  expect(foodScanBody.parse({ image_base64: 'AAAA', ai_provider: 'openai' })).toMatchObject({ ai_provider: 'openai' });
});
