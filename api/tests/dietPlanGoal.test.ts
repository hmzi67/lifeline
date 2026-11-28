export {};

// The diet tab lists plans for the user's goal. Plans from the live catalogue (2026-11-27).
const mockPrisma: any = {
  dietPlan: { findMany: jest.fn() },
  questionnaire: { findFirst: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const jwt = require('jsonwebtoken');
const { config } = require('../src/config/index');
const diets = require('../src/controllers/dietPlanController') as typeof import('../src/controllers/dietPlanController');

const plan = (name: string, description: string, cuisineName: string, goal: string | null) => ({ id: name, name, description, cuisineName, goal });
const CATALOGUE = [
  plan('Weight Loss Plan - Balanced (Overweight)', 'Balanced calorie deficit plan for overweight BMI category', 'balanced', 'weight_loss'),
  plan('Weight Loss Plan - High Protein (Normal Weight)', 'High-protein fat loss plan for normal weight BMI category', 'high_protein', 'weight_loss'),
  plan('30 Day Lean Weight Loss Plan', 'A 30-day calorie-controlled plan with high protein, colorful vegetables', 'balanced', 'weight_loss'),
  plan('Weight Loss Plan - Intermittent Fasting', 'Intermittent fasting approach for sustainable weight loss', 'intermittent_fasting', 'intermittent_fasting'),
  plan('Muscle Gain Plan - High Protein', 'High-protein diet for muscle hypertrophy and muscle gain', 'high_protein', 'build_muscle'),
  plan('Maintenance Plan - Balanced Nutrition', 'Whole-foods balanced nutrition for maintenance of healthy weight', 'balanced', 'modify_diet'),
  plan('Calm Kitchen', 'Steady meals through the day', 'Pakistani', 'manage_stress'),
  plan('Bulking Basics', 'A weight gain plan with larger portions', 'traditional', null),
];

// What the app itself looks for in a plan's text (hooks/useDietPlans.ts in the app); it drops the rest.
const APP_LOOKS_FOR: Record<string, string> = {
  'Lose weight': 'weight loss',
  'Gain Weight': 'weight gain',
  'Build Muscle': 'muscle gain',
  'Modify your Diet': 'modify your diet',
  'Manage Stress': 'manage stress',
  'Intermittent Fasting': 'intermittent fasting',
};

const listFor = async (goal: string) => {
  mockPrisma.dietPlan.findMany.mockResolvedValue(CATALOGUE);
  mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal });
  const res: any = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const token = jwt.sign({ userId: 'u1' }, config.jwt.secret, { algorithm: 'HS256' });
  await diets.getAllDietPlans({ headers: { authorization: `Bearer ${token}` }, query: {}, params: {} } as any, res);
  return res.json.mock.calls[0][0].data as Array<{ name: string; description: string; cuisineName: string; category: string | null }>;
};

it.each([
  ['Lose weight', ['30 Day Lean Weight Loss Plan', 'Weight Loss Plan - Balanced (Overweight)', 'Weight Loss Plan - High Protein (Normal Weight)', 'Weight Loss Plan - Intermittent Fasting']],
  ['Build Muscle', ['Muscle Gain Plan - High Protein']],
  ['Modify your Diet', ['Maintenance Plan - Balanced Nutrition']],
  ['Manage Stress', ['Calm Kitchen']],
  ['Intermittent Fasting', ['Weight Loss Plan - Intermittent Fasting']],
  ['Gain Weight', ['Bulking Basics']],
])('%s gets its own plans, and the app keeps them', async (goal, expected) => {
  const plans = await listFor(goal);
  expect(plans.map((p) => p.name).sort()).toEqual([...expected].sort());

  for (const p of plans) {
    const text = [p.name, p.category, p.description, p.cuisineName].join(' ').toLowerCase().replace(/[_-]+/g, ' ');
    expect(text).toContain(APP_LOOKS_FOR[goal]);
  }
});

it('sends a goal plan with its label as the category', async () => {
  const [maintenance] = await listFor('Modify your Diet');
  expect(maintenance.category).toBe('modify your diet');
});

it('asks only for plans that have meals, so an empty plan stays out of the app', async () => {
  await listFor('Lose weight');
  expect(mockPrisma.dietPlan.findMany.mock.calls.at(-1)[0].where).toEqual({
    status: 'published',
    dietPlanDays: { some: { dietPlanMeals: { some: {} } } },
  });
});

describe('gender', () => {
  const forHer = { ...plan('For Her', 'A weight loss plan', 'balanced', 'weight_loss'), gender: 'female' };
  const forHim = { ...plan('For Him', 'A weight loss plan', 'balanced', 'weight_loss'), gender: 'male' };
  const forAll = { ...plan('For All', 'A weight loss plan', 'balanced', 'weight_loss'), gender: 'all' };
  const untagged = { ...plan('Untagged', 'A weight loss plan', 'balanced', 'weight_loss'), gender: null };

  const namesFor = async (catalogue: object[], questionnaire: object) => {
    mockPrisma.dietPlan.findMany.mockResolvedValue(catalogue);
    mockPrisma.questionnaire.findFirst.mockResolvedValue(questionnaire);
    const res: any = { status: jest.fn(() => res), json: jest.fn(() => res) };
    const token = jwt.sign({ userId: 'u1' }, config.jwt.secret, { algorithm: 'HS256' });
    await diets.getAllDietPlans({ headers: { authorization: `Bearer ${token}` }, query: {}, params: {} } as any, res);
    return (res.json.mock.calls[0][0].data as { name: string }[]).map((p) => p.name).sort();
  };

  it('lists plans for the user gender and for everyone', async () => {
    const all = [forHer, forHim, forAll, untagged];
    expect(await namesFor(all, { goal: 'Lose weight', gender: 'Female' })).toEqual(['For All', 'For Her', 'Untagged']);
    expect(await namesFor(all, { goal: 'Lose weight', gender: 'male' })).toEqual(['For All', 'For Him', 'Untagged']);
    // Anyone else sees every plan.
    expect(await namesFor(all, { goal: 'Lose weight', gender: 'non_binary' })).toEqual(['For All', 'For Her', 'For Him', 'Untagged']);
  });

  it('keeps the list when no plan is for the user gender', async () => {
    expect(await namesFor([forHim], { goal: 'Lose weight', gender: 'female' })).toEqual(['For Him']);
  });
});
