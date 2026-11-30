export {};

const mockPrisma: any = {
  aiGenerationBatch: { findUnique: jest.fn(), update: jest.fn(async () => ({})) },
  aiGenerationJob: { findFirst: jest.fn(), update: jest.fn(async () => ({})) },
  dietPlan: { findFirst: jest.fn() },
  dietPlanDay: { findFirst: jest.fn() },
  dietPlanMeal: { findMany: jest.fn(), update: jest.fn(async () => ({})) },
  mealType: { findMany: jest.fn(async () => [{ name: 'Breakfast' }, { name: 'Lunch' }, { name: 'Dinner' }]) },
  $transaction: jest.fn(async (work: any) => (typeof work === 'function' ? work(mockPrisma) : Promise.all(work))),
};
jest.mock('../src/config/database', () => ({ prisma: mockPrisma }));
// The plan's allergens are re-read after a meal changes (covered in planAllergens.test.ts).
const mockRefreshAllergens = jest.fn(async (_planId: string) => undefined);
jest.mock('../src/services/planAllergens', () => ({ refreshPlanAllergens: (planId: string) => mockRefreshAllergens(planId) }));

const mockChat = jest.fn();
jest.mock('../src/services/aiGenerator/openai', () => ({
  aiSettings: () => ({ agentModel: 'agent', criticModel: 'critic' }),
  chat: (...args: unknown[]) => mockChat(...args),
}));
const mockPictureFor = jest.fn();
jest.mock('../src/services/aiGenerator/media', () => ({ pictureFor: (...args: unknown[]) => mockPictureFor(...args) }));

jest.mock('../src/services/aiGenerator/usda', () => {
  const food = (kcal: number, protein: number, carbs: number, fat: number) => ({ kcal, protein, carbs, fat });
  const FOODS: Record<string, ReturnType<typeof food>> = {
    roti: food(297, 9.6, 49.6, 7.4),
    potato: food(87, 1.9, 20.1, 0.1),
    oil: food(884, 0, 0, 100),
    'chicken breast, cooked': food(165, 31, 0, 3.6),
    'masoor dal, cooked': food(116, 9, 20.1, 0.4),
    'rice, cooked': food(130, 2.7, 28.2, 0.3),
    'egg, whole, cooked': food(155, 12.6, 1.1, 10.6),
  };
  const lookupFood = async (name: string) => (FOODS[name] ? { description: name, ...FOODS[name] } : null);
  return {
    lookupFood,
    nutritionFor: async (ingredients: { name: string; grams: number }[]) => {
      const found = ingredients
        .filter((i) => FOODS[i.name])
        .map((i) => ({ name: i.name, grams: i.grams, description: i.name, kcal: (FOODS[i.name].kcal * i.grams) / 100, protein: (FOODS[i.name].protein * i.grams) / 100, carbs: (FOODS[i.name].carbs * i.grams) / 100, fat: (FOODS[i.name].fat * i.grams) / 100 }));
      const sum = (key: 'kcal' | 'protein' | 'carbs' | 'fat') => found.reduce((s, f) => s + f[key], 0);
      return { found, missing: ingredients.filter((i) => !FOODS[i.name]).map((i) => i.name), totals: { kcal: sum('kcal'), protein: sum('protein'), carbs: sum('carbs'), fat: sum('fat') } };
    },
  };
});

import { withOpenProblems, OPEN_PROBLEMS_FIXED, OPEN_PROBLEMS_HEADING } from '../src/services/aiGenerator/constants';
import { isAboutDay, regenerateMeal } from '../src/services/aiGenerator/regenerateMeal';

const recipe = (items: [string, number][]) => `Ingredients:\n${items.map(([name, grams]) => `- ${name}: ${grams} g`).join('\n')}\n\n1. Cook and serve.`;
const rows = () => [
  { id: 'm1', name: 'Aloo paratha', recipe: recipe([['roti', 150], ['potato', 150], ['oil', 10]]), mealType: { name: 'Breakfast' } },
  { id: 'm2', name: 'Chicken karahi with roti', recipe: recipe([['chicken breast, cooked', 200], ['roti', 100], ['oil', 10]]), mealType: { name: 'Lunch' } },
  { id: 'm3', name: 'Dal chawal', recipe: recipe([['masoor dal, cooked', 250], ['rice, cooked', 200]]), mealType: { name: 'Dinner' } },
];
const DAY2 = 'Day 2: protein is 18% of calories; this plan needs 25-35%. Changing portions can\'t fix this day, so change a dish: x.';
const DAY12 = 'Day 12: 1400 kcal; must be within 10% of 1700 kcal.';
const job = (extra: Record<string, unknown> = {}) => ({
  id: 'job-1',
  status: 'needs_attention',
  spec: { goal: 'weight_loss', dietType: 'Traditional', caloriesPerDay: 1700, days: 14, mealsPerDay: 3 },
  log: [],
  errorMessage: `${OPEN_PROBLEMS_HEADING}\n• ${DAY2}\n• ${DAY12}\n\nPictures:\n• none`,
  reviewData: { openProblems: [DAY2, DAY12], nutritionSources: [{ ingredient: 'potato', usdaMatch: 'potato', kcalPer100g: 87 }] },
  ...extra,
});
const newMeal = (name: string) => ({
  message: { role: 'assistant', content: JSON.stringify({ name, recipe: '1. Scramble the eggs. 2. Serve with roti.', ingredients: [{ name: 'egg, whole, cooked', grams: 150 }, { name: 'roti', grams: 80 }, { name: 'oil', grams: 5 }] }) },
  costUsd: 0.01,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockPrisma.aiGenerationBatch.findUnique.mockResolvedValue({ id: 'b1', kind: 'diet', mediaSource: 'admin_upload', costUsd: 0.2, costCapUsd: 5 });
  mockPrisma.dietPlan.findFirst.mockResolvedValue({ id: 'p1', status: 'draft' });
  mockPrisma.aiGenerationJob.findFirst.mockResolvedValue(job());
  mockPrisma.dietPlanDay.findFirst.mockResolvedValue({ dayNumber: 2, dietPlanMeals: rows() });
  mockPrisma.dietPlanMeal.findMany.mockResolvedValue(rows().map(({ id, name }) => ({ id, name, image: null })));
});

describe('telling which day a check is about', () => {
  it('does not mix up day 1 and day 12', () => {
    expect(isAboutDay('Day 1: 1400 kcal', 1)).toBe(true);
    expect(isAboutDay('Day 1 "Dal chawal": USDA has no match', 1)).toBe(true);
    expect(isAboutDay('Day 12: 1400 kcal', 1)).toBe(false);
  });
});

describe('the still-failing list in a plan message', () => {
  it('replaces the old list and keeps the rest', () => {
    const message = withOpenProblems(job().errorMessage, [DAY12]);
    expect(message).toContain(DAY12);
    expect(message).not.toContain(DAY2);
    expect(message).toContain('Pictures:\n• none');
    expect(message.match(new RegExp(OPEN_PROBLEMS_HEADING.slice(0, 20), 'g'))).toHaveLength(1);
  });

  it('says so when nothing fails any more', () => {
    const message = withOpenProblems(job().errorMessage, []);
    expect(message.startsWith(OPEN_PROBLEMS_FIXED)).toBe(true);
    expect(message).not.toContain(OPEN_PROBLEMS_HEADING);
    expect(withOpenProblems(message, [])).toBe(message);
  });
});

describe('making one meal again', () => {
  it('replaces only that meal, resets the day\'s portions and rewrites what still fails', async () => {
    mockChat.mockResolvedValue(newMeal('Anda bhurji with roti'));

    const result = await regenerateMeal('b1', 'p1', 'm1', 'more protein');

    expect(result.name).toBe('Anda bhurji with roti');
    // The brief names the meal, the day's open problem and the admin's wish.
    const brief: string = mockChat.mock.calls[0][0].messages[1].content;
    expect(brief).toMatch(/Replace the Breakfast "Aloo paratha"/);
    expect(brief).toContain(DAY2);
    expect(brief).not.toContain(DAY12);
    expect(brief).toMatch(/The admin asks: more protein/);

    // All three rows of the day are rewritten (portions belong to the day); only m1 gets a new name.
    const updates = mockPrisma.dietPlanMeal.update.mock.calls.map(([call]: any[]) => call);
    expect(updates.map((u: any) => u.where.id)).toEqual(['m1', 'm2', 'm3']);
    expect(updates[0].data.name).toBe('Anda bhurji with roti');
    expect(updates[0].data.recipe).toMatch(/^Ingredients:\n- egg, whole, cooked: \d+ g/);
    expect(updates[1].data.name).toBeUndefined();
    const dayKcal = updates.reduce((sum: number, u: any) => sum + u.data.calories, 0);
    expect(Math.abs(dayKcal - 1700)).toBeLessThan(170);

    const saved = mockPrisma.aiGenerationJob.update.mock.calls.at(-1)[0].data;
    // Day 12's problem stays; day 2 holds exactly what the new check found.
    expect(saved.reviewData.openProblems).toEqual([DAY12, ...result.problems]);
    expect(saved.errorMessage).toContain(DAY12);
    expect(saved.errorMessage).not.toContain(DAY2);
    expect(saved.reviewData.nutritionSources.map((s: any) => s.ingredient)).toEqual(expect.arrayContaining(['potato', 'egg, whole, cooked']));
    expect(saved.log.at(-1).summary).toMatch(/"Aloo paratha" was made again as "Anda bhurji with roti"/);
    expect(saved.costUsd).toEqual({ increment: result.costUsd });
    expect(mockPrisma.aiGenerationBatch.update).toHaveBeenCalledWith({ where: { id: 'b1' }, data: { costUsd: { increment: result.costUsd } } });
  });

  it('accepts the same dish name when its ingredients changed, without a false warning', async () => {
    mockChat.mockResolvedValue(newMeal('Aloo paratha'));

    const result = await regenerateMeal('b1', 'p1', 'm1');

    expect(result.problems.join('\n')).not.toMatch(/being replaced/);
    expect(mockPrisma.dietPlanMeal.update.mock.calls[0][0].data.recipe).toMatch(/egg, whole, cooked/);
  });

  it('never saves the old meal again when the AI keeps returning it unchanged', async () => {
    mockChat.mockResolvedValue({
      message: { role: 'assistant', content: JSON.stringify({ name: 'Aloo paratha', recipe: '1. Cook and serve the paratha.', ingredients: [{ name: 'roti', grams: 150 }, { name: 'potato', grams: 150 }, { name: 'oil', grams: 10 }] }) },
      costUsd: 0.01,
    });

    await expect(regenerateMeal('b1', 'p1', 'm1')).rejects.toMatchObject({ httpStatus: 502 });

    expect(mockChat).toHaveBeenCalledTimes(3);
    expect(mockPrisma.dietPlanMeal.update).not.toHaveBeenCalled();
  });

  it('gets a picture from the batch\'s source for the new dish', async () => {
    mockPrisma.aiGenerationBatch.findUnique.mockResolvedValue({ id: 'b1', kind: 'diet', mediaSource: 'ai_generated', costUsd: 0, costCapUsd: null });
    mockPictureFor.mockResolvedValue({ url: '/uploads/anda.jpg', costUsd: 0 });
    mockChat.mockResolvedValue(newMeal('Anda bhurji with roti'));

    await regenerateMeal('b1', 'p1', 'm1');

    expect(mockPrisma.dietPlanMeal.update.mock.calls[0][0].data.image).toBe('/uploads/anda.jpg');
  });

  it('refuses a published plan, a plan still being made and a batch over its limit, before spending anything', async () => {
    mockPrisma.dietPlan.findFirst.mockResolvedValueOnce({ id: 'p1', status: 'published' });
    await expect(regenerateMeal('b1', 'p1', 'm1')).rejects.toMatchObject({ httpStatus: 409, code: 'PUBLISHED' });

    mockPrisma.aiGenerationJob.findFirst.mockResolvedValueOnce(job({ status: 'running' }));
    await expect(regenerateMeal('b1', 'p1', 'm1')).rejects.toMatchObject({ httpStatus: 409 });

    mockPrisma.aiGenerationBatch.findUnique.mockResolvedValueOnce({ id: 'b1', kind: 'diet', mediaSource: 'ai_generated', costUsd: 5, costCapUsd: 5 });
    await expect(regenerateMeal('b1', 'p1', 'm1')).rejects.toMatchObject({ httpStatus: 409, code: 'COST_CAP' });

    expect(mockChat).not.toHaveBeenCalled();
  });

  it('charges what was spent and changes nothing when no reply can be read', async () => {
    mockChat.mockResolvedValue({ message: { role: 'assistant', content: 'sorry' }, costUsd: 0.01 });

    await expect(regenerateMeal('b1', 'p1', 'm1')).rejects.toMatchObject({ httpStatus: 502 });

    expect(mockPrisma.dietPlanMeal.update).not.toHaveBeenCalled();
    expect(mockPrisma.aiGenerationBatch.update).toHaveBeenCalledWith({ where: { id: 'b1' }, data: { costUsd: { increment: expect.closeTo(0.03) } } });
  });
});
