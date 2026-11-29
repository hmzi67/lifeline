export {};

const mockPrisma: any = {
  dietPlanMeal: { findMany: jest.fn(), update: jest.fn((args: unknown) => args) },
  dietPlan: { update: jest.fn((args: unknown) => args) },
  questionnaire: { findFirst: jest.fn() },
  $transaction: jest.fn(async (steps: unknown[]) => steps),
};
jest.mock('../src/config/database.js', () => ({ prisma: mockPrisma }));
jest.mock('@prisma/client', () => ({ Prisma: { DbNull: 'DbNull' } }));

const { refreshPlanAllergens, userExcludedFoods, withExcludedNote } = require('../src/services/planAllergens') as typeof import('../src/services/planAllergens');
const { mealAllergens, planAllergens } = require('../src/utils/allergens') as typeof import('../src/utils/allergens');

beforeEach(() => jest.clearAllMocks());

describe("a plan's allergens", () => {
  const withList = { name: 'Chicken tikka with roti and raita', recipe: 'Ingredients:\n- chicken breast, cooked: 255 g\n- roti: 115 g\n- raita: 140 g\n\nInstructions:\n1. Grill.' };
  const nameOnly = { name: 'Day 2 Spinach mushroom omelette', recipe: 'Cook and serve.' };

  it('are complete only when every meal has an ingredient list', () => {
    expect(planAllergens([withList])).toEqual({ allergens: ['Dairy', 'Gluten'], allergensChecked: true });
    expect(planAllergens([withList, nameOnly])).toEqual({ allergens: ['Dairy', 'Gluten', 'Eggs'], allergensChecked: false });
    expect(planAllergens([])).toEqual({ allergens: [], allergensChecked: false });
  });

  it("read a meal's saved ingredients before its recipe text", () => {
    expect(mealAllergens({ name: 'Rice bowl', recipe: 'with cheese', ingredients: [{ name: 'rice, cooked', grams: 200 }] })).toEqual({
      ingredients: [{ name: 'rice, cooked', grams: 200 }],
      allergens: [],
      known: true,
    });
  });

  it('are re-read from the recipes after a meal changes', async () => {
    mockPrisma.dietPlanMeal.findMany.mockResolvedValue([{ id: 'm1', ...withList }, { id: 'm2', ...nameOnly }]);
    await refreshPlanAllergens('d1');

    expect(mockPrisma.dietPlanMeal.update.mock.calls.map(([args]: any) => [args.where.id, args.data.allergens, args.data.ingredients === 'DbNull'])).toEqual([
      ['m1', ['Dairy', 'Gluten'], false],
      // No list any more: the saved ingredients are cleared rather than left stale.
      ['m2', ['Eggs'], true],
    ]);
    expect(mockPrisma.dietPlan.update.mock.calls[0][0]).toEqual({ where: { id: 'd1' }, data: { allergens: ['Dairy', 'Gluten', 'Eggs'], allergensChecked: false } });
  });
});

describe("a user's excluded foods", () => {
  it('come from their onboarding answer', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue({ allergenFood: ['Dairy', 'Eggs'] });
    expect(await userExcludedFoods('u1')).toEqual(['Dairy', 'Eggs']);
    expect(await userExcludedFoods(null)).toEqual([]);
  });

  it('are noted on each meal that holds one', () => {
    expect(withExcludedNote({ name: 'Raita', allergens: ['Dairy'] }, ['Dairy', 'Fish'])).toEqual({ name: 'Raita', allergens: ['Dairy'], containsExcluded: ['Dairy'] });
    const meal = { name: 'Raita', allergens: ['Dairy'] };
    expect(withExcludedNote(meal, [])).toBe(meal);
  });
});
