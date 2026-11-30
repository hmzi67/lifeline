/**
 * What to search a stock photo library for, and which results really show it. Stock tags are
 * English, so local dish names are translated; a photo is used only when its tags name the
 * subject (the first result for "Anda bhurji with roti and chai" was a rice field).
 */
export type StockSubject = {
  /** Searches to try in order, most specific first. */
  queries: string[];
  /**
   * What every photo must be tagged with, whichever search found it: one word of each group
   * (["chickpeas", "chickpea", "channa"] are one group).
   */
  required: string[][];
  /** The name as one word ("pushup"), also accepted when a photo is tagged that way. */
  phrase?: string;
  kind: 'food' | 'exercise' | 'cover';
  /** A cover's topic; without one a food or a fitness photo will do. */
  about?: 'food' | 'exercise';
};

/** Local words to the English a photo is tagged with. The first word of a list is the search term. */
const ENGLISH: Record<string, string[]> = {
  anda: ['egg'], anday: ['egg'], ande: ['egg'], bhurji: ['scrambled eggs'], khagina: ['scrambled eggs'],
  murgh: ['chicken'], murghi: ['chicken'], gosht: ['mutton'], machli: ['fish'], machhli: ['fish'], jheenga: ['shrimp'],
  keema: ['minced meat'], qeema: ['minced meat'], kofta: ['meatballs'], kofte: ['meatballs'], koftay: ['meatballs'], nihari: ['beef stew'], paya: ['stew'],
  salan: ['curry'], karahi: ['curry'], korma: ['curry'], qorma: ['curry'], shorba: ['soup'], yakhni: ['soup'], haleem: ['stew'],
  daal: ['lentils', 'dal', 'daal'], dal: ['lentils', 'dal', 'daal'], masoor: ['lentils', 'dal', 'daal'], moong: ['lentils', 'dal', 'daal'],
  chana: ['chickpeas', 'chickpea', 'channa'], chanay: ['chickpeas', 'chickpea', 'channa'], chane: ['chickpeas', 'chickpea', 'channa'], cholay: ['chickpeas', 'chickpea'], chole: ['chickpeas', 'chickpea'],
  lobia: ['beans'], rajma: ['kidney beans', 'beans'],
  chawal: ['rice'], pulao: ['pilaf', 'rice'], pilau: ['pilaf', 'rice'], biryani: ['biryani'], khichdi: ['rice', 'lentils'], khichri: ['rice', 'lentils'],
  roti: ['flatbread', 'chapati', 'roti', 'naan'], chapati: ['flatbread', 'chapati', 'roti'], naan: ['naan', 'flatbread'], paratha: ['paratha', 'flatbread'],
  aloo: ['potato'], gobi: ['cauliflower'], gobhi: ['cauliflower'], palak: ['spinach'], saag: ['spinach'], bhindi: ['okra'], baingan: ['eggplant'], lauki: ['gourd', 'squash'], sabzi: ['vegetables'], matar: ['peas'],
  dahi: ['yogurt', 'curd'], raita: ['yogurt', 'raita'], lassi: ['lassi', 'yogurt'], paneer: ['paneer', 'cheese'], chai: ['tea'],
  chaat: ['chaat', 'salad'], seekh: ['kebab'], kabab: ['kebab'], kebab: ['kebab'], tikka: ['tikka'], phal: ['fruit'], kheer: ['rice pudding', 'pudding'], daliya: ['porridge'], dalia: ['porridge'],
};

const FILLER = new Set([
  'with', 'and', 'the', 'a', 'of', 'in', 'on', 'style', 'plate', 'bowl', 'home', 'homemade', 'desi', 'pakistani', 'indian', 'fresh', 'mixed', 'mix', 'light', 'simple', 'small', 'large',
  'roasted', 'grilled', 'baked', 'boiled', 'steamed', 'fried', 'cooked', 'masala', 'basmati', 'brown', 'white', 'whole', 'spiced', 'low', 'fat',
]);
// Words that don't change what an exercise photo shows. Everything else in the name must be in
// the photo's tags: a "Wall Push-Up", a "High Knee" or a "Side Plank" is not any push-up, knee or plank.
const EXERCISE_FILLER = new Set([
  'exercise', 'exercises', 'workout', 'with', 'and', 'the', 'a', 'an', 'of', 'in', 'on', 'to', 'for', 'each', 'per', 'place', 'standing', 'bodyweight', 'alternating', 'slow',
  'gentle', 'easy', 'basic', 'simple', 'hold', 'x',
]);
// A cover only has to show its subject; these words only say it is food or a workout.
const COVER_FILLER = new Set(['healthy', 'food', 'foods', 'meal', 'meals', 'workout', 'workouts', 'plan', 'diet', 'type', 'and', 'with', 'the', 'a', 'of', 'for']);

/** Lowercase words, split at spaces and hyphens ("Push-Ups" -> push, ups). */
const words = (text: string) => text.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean);
/** "Push-Ups" and "push up" compare equal. */
const plain = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');
/** One form for singular and plural: squats/squat, presses/press, lunges/lunge, potatoes/potato. */
const stem = (word: string) => {
  const w = plain(word);
  if (w.length <= 2) return w;
  if (/(sses|ches|shes|xes|oes)$/.test(w)) return w.slice(0, -2);
  if (/ies$/.test(w)) return `${w.slice(0, -3)}y`;
  if (/(ss|us|is)$/.test(w)) return w;
  return w.replace(/s$/, '');
};

const englishFor = (word: string) => ENGLISH[word] ?? [word];

/** A meal's photo: its main dish ("Anda bhurji" of "Anda bhurji with roti and chai"), with all of that dish's words. */
export const mealStockSubject = (name: string): StockSubject => {
  const dish = name.split(/\s+(?:with|and|aur|&|served)\s+|,|\+/i)[0];
  const parts = dish.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/\s+/).filter((word) => word && !FILLER.has(word));
  const english = parts.map(englishFor);
  // "Chanay and chana" name the same food once.
  const required = english.filter((list, index) => english.findIndex((other) => other[0] === list[0]) === index);
  const phrase = required.map((list) => list[0]).join(' ');
  const queries: string[] = [];
  const add = (query: string) => {
    if (query && !queries.includes(query)) queries.push(query);
  };
  // The dish as a whole, then each of its words, the last one (the kind of dish) first. Whichever
  // search finds a photo, its tags must still name the whole dish: a chicken salan is not any chicken.
  add(phrase);
  for (const list of [...required].reverse()) add(list[0]);
  return { queries: queries.slice(0, 3), required, kind: 'food' };
};

/** An exercise's photo or video: every meaningful word of its name must be in the tags. */
export const exerciseStockSubject = (name: string): StockSubject => {
  const parts = words(name).filter((word) => word.length > 1 && !EXERCISE_FILLER.has(word));
  const phrase = parts.join(' ') || name.toLowerCase();
  return { queries: [`${phrase} exercise`, phrase], required: parts.map((word) => [word]), phrase: parts.join(''), kind: 'exercise' };
};

/** A plan cover: the subject's words (e.g. "full body", "keto"), on a food or fitness photo. */
export const coverStockSubject = (query: string, about?: 'food' | 'exercise'): StockSubject => {
  const parts = words(query).filter((word) => word.length > 1 && !COVER_FILLER.has(word));
  return { queries: [query], required: parts.map((word) => [word]), kind: 'cover', about };
};

const FOOD_TAG = /\b(foods?|meals?|dish|dishes|cuisine|breakfast|lunch|dinner|snack|plate|bowl|cooking|cooked|recipe|delicious|tasty|nutrition|drink|beverage|dessert|soup|gourmet)\b/i;
const FITNESS_TAG = /\b(exercise|exercises|exercising|fitness|workout|gym|training|yoga|athlete|athletic)\b/i;
const UNWANTED_TAG = /black and white|wallpaper|illustration|vector|cartoon|digital art|logo|raw egg|farm|field|underwater|aquarium|army|military|fast food|croissant/i;

type StockHit = { tags?: string; pageURL?: string };

/** Everything a photo is labelled with: its tags, and the words of its page link (Pixabay's title). */
const labelsOf = (hit: StockHit) => {
  const slug = String(hit.pageURL ?? '').match(/\/([a-z0-9-]+?)-\d+\/?$/i)?.[1] ?? '';
  const text = [String(hit.tags ?? ''), slug.replace(/-/g, ' ')].join(',');
  const labels = new Set<string>();
  for (const tag of text.split(',')) {
    if (!tag.trim()) continue;
    labels.add(stem(tag));
    for (const word of words(tag)) labels.add(stem(word));
  }
  return { text, labels };
};

/** A wanted word or phrase ("scrambled eggs") is among the labels, whole or word by word. */
const hasLabel = (labels: Set<string>, wanted: string) => {
  if (labels.has(stem(wanted))) return true;
  const parts = words(wanted).map(stem);
  return parts.length > 1 && parts.every((part) => labels.has(part));
};

/** True when the photo is about the subject's topic and its labels name all of the subject. */
export const stockHitMatches = (hit: StockHit, subject: StockSubject) => {
  const { text, labels } = labelsOf(hit);
  const topic = subject.kind === 'food' || subject.about === 'food' ? FOOD_TAG : subject.kind === 'exercise' || subject.about === 'exercise' ? FITNESS_TAG : null;
  if (UNWANTED_TAG.test(text)) return false;
  if (topic ? !topic.test(text) : !FOOD_TAG.test(text) && !FITNESS_TAG.test(text)) return false;
  if (!subject.required.length) return subject.kind === 'cover';
  if (subject.phrase && labels.has(stem(subject.phrase))) return true;
  return subject.required.every((group) => group.some((wanted) => hasLabel(labels, wanted)));
};

/** The first result (Pixabay sorts by relevance) that really shows the subject, or null. */
export const bestStockHit = <T extends StockHit>(hits: T[], subject: StockSubject, _queryIndex?: number): T | null =>
  hits.find((hit) => stockHitMatches(hit, subject)) ?? null;
