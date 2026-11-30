import { Request, Response } from 'express';
import { aiSettings } from '../services/aiGenerator/openai.js';

const FOOD_SCAN_PROMPT = `You are a food recognition and nutrition-estimation engine inside a mobile app.
You receive a single photo and must analyze its contents.

Return ONLY a JSON object. No prose, no markdown, no code fences.

Rules:
- If the image does NOT clearly contain food or drink (e.g. a person, a wall, a
  screenshot, a pet, a blank or black frame), set "is_food" to false and put a short
  reason in "reason_if_not_food". Do NOT invent food items.
- If the image is too blurry, too dark, or too far away to identify food with
  reasonable confidence, still set "is_food" true if food is plausibly present, set
  "image_quality" to "poor", and lower each item's "confidence".
- Identify EACH distinct food or drink item separately. A plate with rice, chicken,
  and salad is three items.
- Treat beverages as items (e.g. "orange juice", "black coffee").
- All nutrition values are ESTIMATES based on a typical visible portion. They are not
  medical or dietary advice.
- Portion: describe what you see ("1 medium bowl, ~250 g"). If you cannot judge the
  portion, say so and set confidence low.
- Estimate ONE person's serving, not the whole pot or serving dish. If the photo shows
  a serving dish or pot, say so in "notes" and give one person's share.
- Give "estimated_grams" for each item: the weight of that one serving, or null.
- Pakistani / South Asian home food, typical one-person servings: roti/chapati ~40 g,
  ~110-120 kcal each; paratha made with ghee ~250-300 kcal; a plate of biryani 300-400 g;
  a bowl of daal ~200-250 g; salan, karahi, nihari and haleem carry oil or ghee, count
  it; chai with milk and sugar is one cup; lassi is one glass; samosa and pakora are
  fried, count each piece.
- If a packaged item with a readable label is visible, you may use the label, but still
  mark portion confidence based on what is actually shown. If it is packaged food with a
  barcode, say in "notes" that scanning the barcode is more accurate.
- Numbers must be plain numbers (no units inside the number). Use null when you
  genuinely cannot estimate a value.

JSON shape:
{
  "is_food": boolean,
  "reason_if_not_food": string | null,
  "image_quality": "good" | "poor",
  "items": [
    {
      "name": string,
      "portion_estimate": string,
      "estimated_grams": number | null,
      "calories_kcal": number | null,
      "macros": { "protein_g": number | null, "carbs_g": number | null, "fat_g": number | null },
      "confidence": "high" | "medium" | "low"
    }
  ],
  "total_calories_kcal": number | null,
  "notes": string
}`;

/** Read on each scan so a change to the server's environment needs no code change. */
const foodScanConfig = () => ({
  requestTimeoutMs: Number(process.env.FOOD_SCAN_REQUEST_TIMEOUT_MS || 30000),
  // The answer is a small JSON object; this leaves room for a reasoning model's own thinking too.
  maxTokens: Number(process.env.AI_FOOD_SCAN_MAX_TOKENS || 1500),
  // Optional ("minimal", "low", "medium", "high") for reasoning models; not sent when unset.
  reasoningEffort: process.env.AI_FOOD_SCAN_REASONING_EFFORT?.trim() || null,
  maxImageBytes: Number(process.env.FOOD_SCAN_MAX_IMAGE_BYTES || 19 * 1024 * 1024),
  // A real photo, even a small one, is bigger than this.
  minImageBytes: 2 * 1024,
});

/** Where photos go: OpenAI, with the plan generator's key. AI_FOOD_SCAN_MODEL picks another (vision) model. */
const scanProvider = () => {
  const { apiKey, baseUrl, agentModel } = aiSettings();
  return { apiKey, endpoint: `${baseUrl}/chat/completions`, model: process.env.AI_FOOD_SCAN_MODEL || agentModel };
};

type FoodConfidence = 'high' | 'medium' | 'low';
type ImageQuality = 'good' | 'poor';

type FoodScanItem = {
  name: string;
  portion_estimate: string;
  estimated_grams: number | null;
  calories_kcal: number | null;
  macros: {
    protein_g: number | null;
    carbs_g: number | null;
    fat_g: number | null;
  };
  confidence: FoodConfidence;
};

type FoodScanResult = {
  is_food: boolean;
  reason_if_not_food: string | null;
  image_quality: ImageQuality;
  items: FoodScanItem[];
  total_calories_kcal: number | null;
  notes: string;
  /** "portion_large" and/or "macros_adjusted"; the app explains each. Empty when all is well. */
  warnings: string[];
};

/** One item above this is more than a person eats at once: still shown, but flagged. */
export const MAX_ITEM_KCAL = 2500;
/** How far protein/carbs/fat may disagree with the calories before they are scaled to match. */
const MACRO_TOLERANCE = 0.25;

const sendFoodScanError = (res: Response, status: number, errorCode: string, message: string) => {
  return res.status(status).json({
    error_code: errorCode,
    message,
  });
};

const isValidBase64 = (value: string) => {
  if (!value || value.startsWith('data:')) return false;
  if (value.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value);
};

/** A non-negative number from the model: 250, "250", "250 kcal", "~1,200". Null otherwise. */
const toSafeNumber = (value: unknown): number | null => {
  let number: number;
  if (typeof value === 'number') {
    number = value;
  } else if (typeof value === 'string') {
    const match = value.replace(/(\d),(?=\d{3}\b)/g, '$1').trim().match(/^~?\s*(\d+(?:\.\d+)?)/);
    if (!match) return null;
    number = Number(match[1]);
  } else {
    return null;
  }
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number);
};

const toConfidence = (value: unknown): FoodConfidence => {
  return value === 'high' || value === 'medium' || value === 'low' ? value : 'low';
};

const toImageQuality = (value: unknown): ImageQuality => {
  return value === 'good' || value === 'poor' ? value : 'poor';
};

const parseModelJson = (raw: string) => {
  let text = raw.trim();

  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }

  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');

  if (start === -1 || end === -1 || end <= start) {
    throw new Error('No JSON object found');
  }

  return JSON.parse(text.slice(start, end + 1));
};

/** Protein, carbs and fat scaled to the item's calories when they clearly disagree (4/4/9 kcal per g). */
const reconcileMacros = (calories: number | null, macros: FoodScanItem['macros']) => {
  const { protein_g: protein, carbs_g: carbs, fat_g: fat } = macros;
  if (!calories || calories <= 0 || protein == null || carbs == null || fat == null) return { macros, adjusted: false };
  const fromMacros = 4 * protein + 4 * carbs + 9 * fat;
  if (fromMacros <= 0 || Math.abs(fromMacros - calories) <= MACRO_TOLERANCE * calories) return { macros, adjusted: false };
  const factor = calories / fromMacros;
  return {
    macros: { protein_g: Math.round(protein * factor), carbs_g: Math.round(carbs * factor), fat_g: Math.round(fat * factor) },
    adjusted: true,
  };
};

const NO_FOOD_FOUND = "We couldn't pick out any food in this photo. Try a closer, brighter picture of your meal.";

export const normalizeFoodScanResult = (payload: any): FoodScanResult => {
  const rawItems = Array.isArray(payload?.items) ? payload.items : [];
  // "Food" with nothing named is no answer: shown as "no food found", not as an empty meal.
  const isFood = payload?.is_food === true && rawItems.length > 0;
  const warnings = new Set<string>();

  const items: FoodScanItem[] = isFood
    ? rawItems.map((item: any) => {
        const calories = toSafeNumber(item?.calories_kcal);
        let confidence = toConfidence(item?.confidence);
        if (calories != null && calories > MAX_ITEM_KCAL) {
          confidence = 'low';
          warnings.add('portion_large');
        }
        const { macros, adjusted } = reconcileMacros(calories, {
          protein_g: toSafeNumber(item?.macros?.protein_g),
          carbs_g: toSafeNumber(item?.macros?.carbs_g),
          fat_g: toSafeNumber(item?.macros?.fat_g),
        });
        if (adjusted) warnings.add('macros_adjusted');
        return {
          name: typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : 'Unknown food',
          portion_estimate:
            typeof item?.portion_estimate === 'string' && item.portion_estimate.trim()
              ? item.portion_estimate.trim()
              : 'Portion unclear',
          estimated_grams: toSafeNumber(item?.estimated_grams),
          calories_kcal: calories,
          macros,
          confidence,
        };
      })
    : [];

  // The total is what the items add up to, so it always matches what is shown and logged.
  // The model's own total is used only when no item has calories.
  const itemsWithCalories = items.filter((item) => item.calories_kcal != null);
  const total = itemsWithCalories.length > 0
    ? itemsWithCalories.reduce((sum, item) => sum + (item.calories_kcal as number), 0)
    : toSafeNumber(payload?.total_calories_kcal);

  const modelReason = typeof payload?.reason_if_not_food === 'string' && payload.reason_if_not_food.trim()
    ? payload.reason_if_not_food.trim()
    : null;

  return {
    is_food: isFood,
    reason_if_not_food: isFood
      ? null
      : payload?.is_food === true
      ? NO_FOOD_FOUND
      : modelReason ?? 'No clear food or drink was detected.',
    image_quality: toImageQuality(payload?.image_quality),
    items,
    total_calories_kcal: isFood ? total : null,
    notes:
      typeof payload?.notes === 'string' && payload.notes.trim()
        ? payload.notes.trim()
        : 'Estimates based on visible portions. Not medical advice.',
    warnings: isFood ? [...warnings] : [],
  };
};

/** The photo's real type from its first bytes, or null when it is not a photo format. */
export const detectImageMimeType = (bytes: Buffer): string | null => {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') {
    const brand = bytes.toString('ascii', 8, 12);
    return /^(heic|heix|heim|heis|hevc|hevx)$/.test(brand) ? 'image/heic' : 'image/heif';
  }
  return null;
};

const NOT_A_PHOTO = "That doesn't look like a photo. Please try another picture.";
const UNAVAILABLE = 'The food scanner is unavailable right now. Please try again later.';

/** The error fields the AI service sends back, for the server log. Never the request or the photo. */
const upstreamError = (text: string): { code: string | null; type: string | null; message: string | null } => {
  try {
    const error = JSON.parse(text)?.error;
    return {
      code: typeof error?.code === 'string' ? error.code : null,
      type: typeof error?.type === 'string' ? error.type : null,
      message: typeof error?.message === 'string' ? error.message.slice(0, 200) : null,
    };
  } catch {
    return { code: null, type: null, message: null };
  }
};

export const scanFood = async (req: Request, res: Response) => {
  const { image_base64: imageBase64 } = req.body || {};

  if (typeof imageBase64 !== 'string' || !isValidBase64(imageBase64)) {
    return sendFoodScanError(res, 400, 'bad_request', 'Missing or invalid image.');
  }

  const config = foodScanConfig();
  const imageBuffer = Buffer.from(imageBase64, 'base64');
  if (imageBuffer.length > config.maxImageBytes) {
    return sendFoodScanError(res, 413, 'too_large', 'Image is too large. Try a smaller photo.');
  }

  // Checked here so something that isn't a photo never costs a call to the AI service.
  // The type sent on is the one the bytes show, not the one the app named.
  const detectedMimeType = imageBuffer.length >= config.minImageBytes ? detectImageMimeType(imageBuffer) : null;
  if (!detectedMimeType) {
    return sendFoodScanError(res, 400, 'bad_request', NOT_A_PHOTO);
  }

  // Builds up to 13 asked users to agree to another service by name and don't send this, so their
  // photos must not go to OpenAI.
  if (req.body?.ai_provider !== 'openai') {
    return sendFoodScanError(res, 503, 'server', 'Please update Lifeline to use the food scanner.');
  }

  const provider = scanProvider();
  if (!provider.apiKey) {
    console.error('Food scan: OPENAI_API_KEY is not set');
    return sendFoodScanError(res, 503, 'server', UNAVAILABLE);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), config.requestTimeoutMs);

  try {
    const aiResponse = await fetch(provider.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: provider.model,
        response_format: { type: 'json_object' },
        max_completion_tokens: config.maxTokens,
        ...(config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {}),
        messages: [
          {
            role: 'system',
            content: FOOD_SCAN_PROMPT,
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Analyze this food photo and return the JSON described in your instructions.',
              },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${detectedMimeType};base64,${imageBase64}`,
                },
              },
            ],
          },
        ],
      }),
    });

    const aiText = await aiResponse.text();

    if (!aiResponse.ok) {
      const { code, type, message } = upstreamError(aiText);
      console.error(
        `Food scan: the AI service answered ${aiResponse.status} (code: ${code ?? '-'}, type: ${type ?? '-'})${message ? `: ${message}` : ''}`,
      );

      if (aiResponse.status === 401 || aiResponse.status === 403) {
        return sendFoodScanError(res, 503, 'server', UNAVAILABLE);
      }

      if (aiResponse.status === 429) {
        // Out of credit is not the user scanning too fast, and it won't pass in a moment.
        if (code === 'insufficient_quota' || type === 'insufficient_quota') {
          return sendFoodScanError(res, 503, 'server', UNAVAILABLE);
        }
        return sendFoodScanError(res, 429, 'rate_limit', 'Too many requests. Try again in a moment.');
      }

      // The service could not open the picture (for example a format it does not take).
      if (aiResponse.status === 400 && /image/i.test(`${code ?? ''} ${message ?? ''}`)) {
        return sendFoodScanError(res, 400, 'bad_request', NOT_A_PHOTO);
      }

      if (aiResponse.status >= 500) {
        return sendFoodScanError(res, 503, 'server', 'Food scanner is temporarily unavailable.');
      }

      return sendFoodScanError(res, 503, 'server', 'Food scanner request failed.');
    }

    let aiPayload: any;
    try {
      aiPayload = JSON.parse(aiText);
    } catch {
      console.error(`Food scan: the AI service sent a reply that is not JSON (status ${aiResponse.status})`);
      return sendFoodScanError(res, 502, 'parse', 'Scanner returned unreadable output.');
    }

    const choice = aiPayload?.choices?.[0];
    const content = choice?.message?.content;
    if (typeof choice?.message?.refusal === 'string' && choice.message.refusal.trim()) {
      console.error(`Food scan: the model refused the photo (finish_reason: ${choice?.finish_reason ?? '-'})`);
      return sendFoodScanError(res, 502, 'parse', 'Scanner returned unreadable output.');
    }
    if (typeof content !== 'string' || !content.trim()) {
      // "length" means the token budget (AI_FOOD_SCAN_MAX_TOKENS) ran out before the answer.
      console.error(`Food scan: the model sent no answer (finish_reason: ${choice?.finish_reason ?? '-'})`);
      return sendFoodScanError(res, 502, 'parse', 'Scanner returned unreadable output.');
    }

    try {
      const parsed = parseModelJson(content);
      return res.status(200).json(normalizeFoodScanResult(parsed));
    } catch (error) {
      console.error(
        `Food scan parse error (finish_reason: ${choice?.finish_reason ?? '-'}):`,
        error instanceof Error ? error.message : error,
      );
      return sendFoodScanError(res, 502, 'parse', 'Scanner returned unreadable output.');
    }
  } catch (error: any) {
    if (error?.name === 'AbortError') {
      return sendFoodScanError(res, 504, 'timeout', 'Food scanner took too long. Try again.');
    }

    console.error('Food scan upstream error:', error?.name || 'Error', error?.message || '');
    return sendFoodScanError(res, 503, 'server', 'Food scanner is temporarily unavailable.');
  } finally {
    clearTimeout(timeoutId);
  }
};
