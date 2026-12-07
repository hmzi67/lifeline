export {};

import { clearNutritionCache, lookupFood, matchScore, pickBestMatch, searchTerms, setNutritionStore } from '../src/services/aiGenerator/usda';

const food = (description: string, kcal = 100) => ({ description, kcal, protein: 1, carbs: 1, fat: 1 });
const pick = (query: string, descriptions: string[]) => pickBestMatch(query, descriptions.map((d) => food(d)))?.description ?? null;

// Descriptions below are real USDA results seen in Nov 2026, in the order USDA returned them.
describe('picking the USDA food for an ingredient', () => {
  it('prefers the food named first over one that only shares a later word', () => {
    expect(pick('salmon fillet cooked', ['Emu, fan fillet, cooked, broiled', 'Fish, salmon, chinook, cooked, dry heat'])).toBe('Fish, salmon, chinook, cooked, dry heat');
  });

  it('prefers the plain food over a product made from it', () => {
    expect(pick('almonds', ['Almond butter', 'Almonds, salted'])).toBe('Almonds, salted');
    expect(pick('walnuts', ['Oil, walnut', 'Nuts, walnuts, English, halves, raw'])).toBe('Nuts, walnuts, English, halves, raw');
    expect(pick('chicken breast, cooked', ['Chicken breast tenders, breaded, cooked, microwaved', 'Chicken, broilers or fryers, breast, meat only, cooked, roasted'])).toBe(
      'Chicken, broilers or fryers, breast, meat only, cooked, roasted',
    );
  });

  it('takes a bare name to mean the raw food', () => {
    expect(pick('banana', ['Bananas, dehydrated, or banana powder', 'Banana, raw'])).toBe('Banana, raw');
    expect(pick('apple', ['Apple, candied', 'Apple, raw'])).toBe('Apple, raw');
    expect(pick('eggs, whole', ['Egg, whole, dried', 'Egg, whole, raw'])).toBe('Egg, whole, raw');
  });

  it('keeps a product the ingredient actually names', () => {
    expect(pick('peanut butter', ['Peanut butter', 'Peanuts, raw'])).toBe('Peanut butter');
    expect(pick('whey protein powder', ['Beverages, Protein powder whey based'])).toBe('Beverages, Protein powder whey based');
    expect(pick('mozzarella cheese', ['Cheese, mozzarella, whole milk'])).toBe('Cheese, mozzarella, whole milk');
  });

  it('rejects a dish that only contains the ingredient, or adds fat or fruit', () => {
    expect(pick('granola', ['Yogurt parfait, lowfat, with fruit and granola', 'Cereals ready-to-eat, granola, homemade'])).toBe('Cereals ready-to-eat, granola, homemade');
    expect(pick('cottage cheese, lowfat', ['Cheese, cottage, lowfat, 1% milkfat, with fruit', 'Cheese, cottage, lowfat, 1% milkfat'])).toBe('Cheese, cottage, lowfat, 1% milkfat');
    expect(pick('sweet potato, baked', ['Sweet potato, baked, fat added', 'Sweet potato, cooked, baked in skin, flesh, without salt'])).toBe(
      'Sweet potato, cooked, baked in skin, flesh, without salt',
    );
    expect(pick('rice, white, cooked', ['Rice, white, cooked, no added fat'])).toBe('Rice, white, cooked, no added fat');
    expect(pick('tomato sauce', ['Tomato chili sauce'])).toBeNull();
    expect(pick('egg, whole, cooked', ['Egg, whole, cooked, omelet', 'Egg, whole, cooked, hard-boiled'])).toBe('Egg, whole, cooked, hard-boiled');
    expect(pick('zucchini', ['Squash, zucchini, italian style, canned', 'Squash, summer, zucchini, raw'])).toBe('Squash, summer, zucchini, raw');
  });

  // Matches production picked in Dec 2026 that gave hand-made plan meals 3x their calories.
  it('does not take the raw or dry food for a cooked one', () => {
    expect(pick('cooked farro', ['Farro, pearled, dry, raw'])).toBeNull();
    expect(pick('black rice, cooked', ['Rice, black, unenriched, raw'])).toBeNull();
    expect(pick('farro, cooked', ['Farro, pearled, dry, raw', 'Farro, cooked'])).toBe('Farro, cooked');
    expect(pick('lentils, boiled', ['Lentils, raw', 'Lentils, mature seeds, cooked, boiled, without salt'])).toBe(
      'Lentils, mature seeds, cooked, boiled, without salt',
    );
    // "dry heat" is how it was cooked.
    expect(pick('salmon, baked', ['Fish, salmon, chinook, cooked, dry heat'])).toBe('Fish, salmon, chinook, cooked, dry heat');
  });

  it('needs the main word of the name, the last one before any comma', () => {
    expect(pick('cherry tomatoes', ['Cherries, raw'])).toBeNull();
    expect(pick('turkey chili, cooked', ['Turkey, Ground, cooked'])).toBeNull();
    expect(pick('black bean cakes', ['Beans, black, mature seeds, raw'])).toBeNull();
    expect(pick('white bean stew', ['Beans and white rice'])).toBeNull();
    // How a food is cut is often left out.
    expect(pick('pineapple chunks', ['Pineapple, raw, all varieties'])).toBe('Pineapple, raw, all varieties');
    expect(pick('spinach leaves', ['Spinach, raw'])).toBe('Spinach, raw');
  });

  it('does not take leaves, tots, patties or sprouts for the plain food', () => {
    expect(pick('sweet potato', ['Sweet potato leaves, raw', 'Sweet potato, raw, unprepared'])).toBe('Sweet potato, raw, unprepared');
    expect(pick('sweet potato, roasted', ['Sweet potato tots'])).toBeNull();
    expect(pick('potatoes', ['Potato patty'])).toBeNull();
    expect(pick('kidney beans', ['Beans, kidney, mature seeds, sprouted, raw', 'Beans, kidney, red, mature seeds, raw'])).toBe(
      'Beans, kidney, red, mature seeds, raw',
    );
    expect(pick('turkey patties, cooked', ['Turkey, ground, fat free, patties, broiled'])).toBe('Turkey, ground, fat free, patties, broiled');
  });

  it('finds nothing when every result is a different food', () => {
    expect(pick('mixed berries', ['Snack, Mixed Berry Bar', 'Beverages, POWERADE, Zero, Mixed Berry'])).toBeNull();
    expect(pick('basmati rice, cooked', ['Rice, white, cooked, no added fat'])).toBeNull();
    expect(pick('unicorn steak', [])).toBeNull();
  });

  it('scores the first food word double', () => {
    expect(matchScore('salmon fillet', 'Fish, salmon, raw').score).toBeCloseTo(2 / 3);
    expect(matchScore('salmon fillet', 'Emu, fan fillet').score).toBeCloseTo(1 / 3);
  });
});

describe('names USDA files under another word', () => {
  it('searches for the name USDA uses', () => {
    expect(searchTerms('Ghee')).toBe('ghee clarified butter');
    expect(searchTerms('roti')).toBe('roti bread');
    expect(searchTerms('curd, low fat')).toBe('yogurt, plain, low fat');
    expect(searchTerms('Chicken breast (cooked)')).toBe('chicken breast cooked');
  });

  it('reads bare everyday names as the plain food', () => {
    expect(searchTerms('Egg')).toBe('egg, whole, raw');
    expect(searchTerms('tea, brewed')).toBe('tea, black, brewed');
    expect(pick(searchTerms('egg'), ['Egg, Benedict', 'Egg, whole, raw, fresh'])).toBe('Egg, whole, raw, fresh');
    expect(pick('tea, brewed', ['Beverages, tea, hibiscus, brewed'])).toBeNull();
  });

  it('does not take "no added fat" in the name as asking for fat', () => {
    expect(pick('chickpeas, roasted, no added fat', ['Chickpeas, from canned, fat added'])).toBeNull();
  });

  it('lets an aliased name match', () => {
    expect(pick(searchTerms('ghee'), ['Butter, salted', 'Ghee, clarified butter'])).toBe('Ghee, clarified butter');
    expect(pick(searchTerms('chapati'), ['Bread, chapati or roti, plain, commercially prepared'])).toBe('Bread, chapati or roti, plain, commercially prepared');
  });
});

describe('matches kept in the database', () => {
  const usdaFood = (description: string, kcal: number) => ({
    description,
    foodNutrients: [
      { nutrientId: 1008, value: kcal },
      { nutrientId: 1003, value: 5 },
      { nutrientId: 1004, value: 1 },
      { nutrientId: 1005, value: 25 },
    ],
  });
  const realFetch = global.fetch;
  const fetchMock = jest.fn();
  const kept = new Map<string, Record<string, unknown> | null>();
  const store = {
    get: jest.fn(async (key: string) => (kept.has(key) ? { food: kept.get(key) as never } : null)),
    set: jest.fn(async (key: string, food: unknown) => void kept.set(key, food as Record<string, unknown> | null)),
  };

  beforeEach(() => {
    kept.clear();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    process.env.USDA_API_KEY = 'test-key';
    clearNutritionCache();
    setNutritionStore(store);
  });
  afterEach(() => {
    global.fetch = realFetch;
    setNutritionStore(null);
  });

  it('looks up again a kept match that the rules now reject, and keeps the new one', async () => {
    kept.set('cooked farro', { description: 'Farro, pearled, dry, raw', kcal: 344, protein: 12, carbs: 70, fat: 2 });
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ foods: [usdaFood('Farro, cooked', 125)] }) });

    const food = await lookupFood('cooked farro');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(food?.description).toBe('Farro, cooked');
    expect((kept.get('cooked farro') as { kcal: number }).kcal).toBe(125);
  });

  it('uses a kept match that still fits without asking USDA', async () => {
    kept.set('farro, cooked', { description: 'Farro, cooked', kcal: 125, protein: 5, carbs: 25, fat: 1 });
    const food = await lookupFood('farro, cooked');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(food?.kcal).toBe(125);
  });
});
