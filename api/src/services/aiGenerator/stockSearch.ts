/**
 * What to search a stock photo library for, and which results really show it. Stock tags are
 * English, so local dish names are translated; a photo is used only when its tags name the
 * subject (the first result for "Anda bhurji with roti and chai" was a rice field).
 */
export type StockSubject = {
  /** Searches to try in order, most specific first. */
  queries: string[];
  /** For each search, the words of which at least one must be among the photo's tags. */
  wanted: string[][];
  kind: 'food' | 'exercise' | 'cover';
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
// An exercise's photo must show the movement, not just its equipment or position.
const EXERCISE_FILLER = new Set([
  'exercise', 'with', 'and', 'the', 'a', 'of', 'in', 'on', 'to', 'place', 'standing', 'seated', 'lying', 'alternating', 'reverse', 'side', 'single', 'double', 'arm', 'leg', 'wall', 'dumbbell',
  'dumbbells', 'kettlebell', 'barbell', 'band', 'resistance', 'bodyweight', 'body', 'weight', 'hold', 'slow', 'light', 'chair', 'incline', 'decline', 'front', 'back', 'high', 'low', 'half',
]);

const words = (text: string) => text.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/\s+/).filter(Boolean);
/** "Push-Ups" and "push up" compare equal. */
const plain = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');
const stem = (word: string) => plain(word).replace(/(es|s)$/, '');

const englishFor = (word: string) => ENGLISH[word] ?? [word];

/** A meal's photo: its main dish ("Anda bhurji" of "Anda bhurji with roti and chai"), then that dish's main food. */
export const mealStockSubject = (name: string): StockSubject => {
  const dish = name.split(/\s+(?:with|and|aur|&|served)\s+|,|\+/i)[0];
  const parts = words(dish).filter((word) => !FILLER.has(word));
  const english = parts.map(englishFor);
  const phrase = [...new Set(english.map((list) => list[0]))].join(' ');
  const queries: string[] = [];
  const wanted: string[][] = [];
  const add = (query: string, accept: string[]) => {
    if (!query || queries.includes(query)) return;
    queries.push(query);
    wanted.push(accept);
  };
  // The dish as a whole, then each of its words, the last one (the kind of dish) first.
  add(phrase, english.flat());
  for (const list of [...english].reverse()) add(list[0], list);
  return { queries: queries.slice(0, 3), wanted: wanted.slice(0, 3), kind: 'food' };
};

export const exerciseStockSubject = (name: string): StockSubject => {
  const parts = words(name).filter((word) => !EXERCISE_FILLER.has(word));
  const phrase = parts.join(' ') || name;
  return { queries: [`${phrase} exercise`, phrase], wanted: [parts, parts], kind: 'exercise' };
};

/** A plan cover only has to look like its subject, so the search itself is enough. */
export const coverStockSubject = (query: string): StockSubject => ({ queries: [query], wanted: [[]], kind: 'cover' });

const FOOD_TAG = /\b(foods?|meals?|dish|dishes|cuisine|breakfast|lunch|dinner|snack|plate|bowl|cooking|cooked|recipe|delicious|tasty|nutrition|drink|beverage|dessert|soup|gourmet)\b/i;
const FITNESS_TAG = /\b(exercise|exercises|exercising|fitness|workout|gym|training|yoga|athlete|athletic)\b/i;
const UNWANTED_TAG = /black and white|wallpaper|illustration|vector|cartoon|digital art|logo|raw egg|farm|field|underwater|aquarium|army|military|fast food|croissant/i;

/** The result whose tags name most of the subject, or null when none does. */
export const bestStockHit = <T extends { tags?: string }>(hits: T[], subject: StockSubject, queryIndex: number): T | null => {
  if (subject.kind === 'cover') return hits[0] ?? null;
  const wanted = [...new Set((subject.wanted[queryIndex] ?? []).map(stem))].filter((word) => word.length > 2);
  if (!wanted.length) return null;
  const about = subject.kind === 'food' ? FOOD_TAG : FITNESS_TAG;
  // A photo of a biceps curl is not one of a "biceps stretch": short exercise names must match whole.
  const needed = subject.kind === 'exercise' ? Math.min(2, wanted.length) : 1;
  let best: T | null = null;
  let bestScore = needed - 1;
  for (const hit of hits) {
    const tags = String(hit.tags ?? '');
    if (UNWANTED_TAG.test(tags) || !about.test(tags)) continue;
    const all = new Set(tags.split(',').flatMap((tag) => [stem(tag), ...words(tag).map(stem)]));
    const score = wanted.filter((want) => all.has(want)).length;
    if (score > bestScore) {
      best = hit;
      bestScore = score;
    }
  }
  return best;
};
