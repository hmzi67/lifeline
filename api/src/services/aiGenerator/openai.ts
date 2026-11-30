import { JobError } from './worker.js';

/**
 * Minimal OpenAI client for the plan generator (plain fetch, no SDK). Model names and prices are
 * environment settings so a renamed or cheaper model is a config change, not a code change.
 */

const num = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

export const aiSettings = () => ({
  apiKey: process.env.OPENAI_API_KEY ?? '',
  baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
  agentModel: process.env.AI_AGENT_MODEL || 'gpt-5.4-mini',
  criticModel: process.env.AI_CRITIC_MODEL || process.env.AI_AGENT_MODEL || 'gpt-5.4-mini',
  /** USD per 1M tokens, used to track each batch's spend. Set them to your model's prices. */
  priceInPerM: num(process.env.AI_PRICE_INPUT_PER_M, 0.75),
  priceOutPerM: num(process.env.AI_PRICE_OUTPUT_PER_M, 4.5),
  imageModel: process.env.AI_IMAGE_MODEL || 'gpt-image-2',
  /** medium: 'low' pictures looked artificial next to real food and people. */
  imageQuality: process.env.AI_IMAGE_QUALITY || 'medium',
  /** Estimated USD per generated image (images are billed by token; this keeps tracking simple). */
  imageCostUsd: num(process.env.AI_IMAGE_COST_USD, 0.05),
});

export const isOpenAiConfigured = () => !!aiSettings().apiKey;

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

export type ToolDefinition = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

/** Turns an OpenAI error status into a job error: rate limits and outages are worth a retry. */
const failure = (status: number, body: string, costUsd = 0): JobError => {
  let detail = body.slice(0, 300);
  try {
    detail = JSON.parse(body)?.error?.message ?? detail;
  } catch {
    // keep the raw text
  }
  if (status === 401 || status === 403) return new JobError(`OpenAI rejected the API key: ${detail}`, false, costUsd);
  if (status === 429 || status >= 500) return new JobError(`OpenAI is busy (${status}): ${detail}`, true, costUsd);
  return new JobError(`OpenAI request failed (${status}): ${detail}`, false, costUsd);
};

const post = async (path: string, body: unknown, signal: AbortSignal) => {
  const { apiKey, baseUrl } = aiSettings();
  if (!apiKey) throw new JobError('OPENAI_API_KEY is not set on the server.');
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const text = await response.text();
  if (!response.ok) throw failure(response.status, text);
  return JSON.parse(text);
};

export type ChatResult = { message: Extract<ChatMessage, { role: 'assistant' }>; costUsd: number; inputTokens: number; outputTokens: number };

/** One chat completion, optionally with tools or a forced JSON reply. */
export const chat = async (
  options: { model: string; messages: ChatMessage[]; tools?: ToolDefinition[]; json?: boolean; maxOutputTokens?: number },
  signal: AbortSignal,
): Promise<ChatResult> => {
  const settings = aiSettings();
  const payload = await post(
    '/chat/completions',
    {
      model: options.model,
      messages: options.messages,
      ...(options.tools?.length ? { tools: options.tools, tool_choice: 'auto', parallel_tool_calls: false } : {}),
      ...(options.json ? { response_format: { type: 'json_object' } } : {}),
      max_completion_tokens: options.maxOutputTokens ?? 8000,
    },
    signal,
  );
  const inputTokens = Number(payload?.usage?.prompt_tokens ?? 0);
  const outputTokens = Number(payload?.usage?.completion_tokens ?? 0);
  const costUsd = (inputTokens * settings.priceInPerM + outputTokens * settings.priceOutPerM) / 1_000_000;
  const message = payload?.choices?.[0]?.message;
  if (!message) throw new JobError('OpenAI returned no message.', true, costUsd);
  return {
    message: { role: 'assistant', content: message.content ?? null, ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {}) },
    costUsd,
    inputTokens,
    outputTokens,
  };
};

/** Picture sizes gpt-image takes: square for meals and exercises, landscape for plan covers. */
export type ImageSize = '1024x1024' | '1536x1024';

/** Generates one image and returns its bytes (PNG). */
export const generateImage = async (prompt: string, signal: AbortSignal, size: ImageSize = '1024x1024'): Promise<{ data: Buffer; costUsd: number }> => {
  const settings = aiSettings();
  const payload = await post(
    '/images/generations',
    { model: settings.imageModel, prompt, size, quality: settings.imageQuality, n: 1 },
    signal,
  );
  const b64 = payload?.data?.[0]?.b64_json;
  if (typeof b64 === 'string') return { data: Buffer.from(b64, 'base64'), costUsd: settings.imageCostUsd };

  const url = payload?.data?.[0]?.url;
  if (typeof url !== 'string') throw new JobError('OpenAI returned no image.', true, settings.imageCostUsd);
  const download = await fetch(url, { signal });
  if (!download.ok) throw new JobError(`Could not download the generated image (${download.status}).`, true, settings.imageCostUsd);
  return { data: Buffer.from(await download.arrayBuffer()), costUsd: settings.imageCostUsd };
};

/**
 * Asks the review model whether a picture shows what it should (the meal's foods and amounts, the
 * exercise's position). Replies { matches, problem } as JSON; on any failure the picture is kept.
 */
export const checkImage = async (
  expected: string,
  image: { data: Buffer; mimeType: 'image/png' | 'image/jpeg' },
  signal: AbortSignal,
): Promise<{ matches: boolean; problem: string; costUsd: number }> => {
  const settings = aiSettings();
  const result = await chat(
    {
      model: settings.criticModel,
      json: true,
      maxOutputTokens: 400,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text:
                'Does this photo show what was asked for? Judge only clear mismatches a user would notice: a food or amount that is ' +
                'missing, extra or clearly wrong; meat that looks pale, smooth or plastic, or raw-looking vegetables inside a cooked dish; ' +
                'a wrong exercise or position, unsafe form, or broken anatomy; text or a watermark; ' +
                'an illustration instead of a photo. Small differences in colour, plate or background are fine. ' +
                'Reply as JSON {"matches": boolean, "problem": string} (problem: one short sentence, empty when it matches).\n\nAsked for:\n' +
                expected,
            },
            { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data.toString('base64')}`, detail: 'low' } },
          ],
        } as unknown as ChatMessage,
      ],
    },
    signal,
  );
  try {
    const reply = JSON.parse(String(result.message.content ?? '{}')) as { matches?: unknown; problem?: unknown };
    return { matches: reply.matches !== false, problem: typeof reply.problem === 'string' ? reply.problem : '', costUsd: result.costUsd };
  } catch {
    return { matches: true, problem: '', costUsd: result.costUsd };
  }
};
