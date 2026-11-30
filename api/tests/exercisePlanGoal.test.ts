export {};

// The exercise tab lists plans for the user's goal, plans for everyone, and plans they started.
const mockPrisma: any = {
  exercisePlan: { findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), findUnique: jest.fn() },
  questionnaire: { findFirst: jest.fn() },
  userActiveExercisePlan: { findMany: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const jwt = require('jsonwebtoken');
const { config } = require('../src/config/index');
const plans = require('../src/controllers/exercisePlanController') as typeof import('../src/controllers/exercisePlanController');
const { userGoalKey } = require('../src/utils/planGoals') as typeof import('../src/utils/planGoals');
const { FILLED_EXERCISE_PLANS } = require('../src/utils/contentStatus') as typeof import('../src/utils/contentStatus');

const res = () => {
  const r: any = {};
  r.status = jest.fn(() => r);
  r.json = jest.fn(() => r);
  return r;
};
const bearer = () => `Bearer ${jwt.sign({ userId: 'u1' }, config.jwt.secret, { algorithm: 'HS256' })}`;
const listWhere = async (req: any) => {
  await plans.getAllExercisePlans({ params: {}, query: {}, headers: {}, ...req }, res());
  return mockPrisma.exercisePlan.findMany.mock.calls.at(-1)[0].where;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockPrisma.exercisePlan.findMany.mockResolvedValue([]);
  mockPrisma.exercisePlan.count.mockResolvedValue(3);
  mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal: 'Lose weight' });
  mockPrisma.userActiveExercisePlan.findMany.mockResolvedValue([{ planId: 'started-1' }]);
});

it.each([
  ['Lose weight', 'weight_loss'],
  ['Gain Weight', 'weight_gain'],
  ['Build Muscle', 'build_muscle'],
  ['Modify your Diet', 'modify_diet'],
  ['Manage Stress', 'manage_stress'],
  ['Intermittent Fasting', 'intermittent_fasting'],
  ['weight_loss', 'weight_loss'],
  ['muscle_gain', 'build_muscle'],
  ['gain-weight', 'weight_gain'],
  ['maintenance', 'modify_diet'],
  ['', null],
  ['something else', null],
])('maps the onboarding goal %p to %p', (raw, key) => {
  expect(userGoalKey(raw)).toBe(key);
});

it("shows a signed-in user the plans for their goal, for everyone, and the ones they started", async () => {
  expect(await listWhere({ headers: { authorization: bearer() } })).toEqual({
    ...FILLED_EXERCISE_PLANS,
    OR: [{ goal: 'weight_loss' }, { goal: null }, { id: { in: ['started-1'] } }],
  });
  // Only plans with workouts count when deciding whether the goal has any.
  expect(mockPrisma.exercisePlan.count.mock.calls[0][0].where).toEqual({ ...FILLED_EXERCISE_PLANS, OR: [{ goal: 'weight_loss' }, { goal: null }] });
});

it('shows every filled plan when none would be left for the goal', async () => {
  mockPrisma.exercisePlan.count.mockResolvedValue(0);
  expect(await listWhere({ headers: { authorization: bearer() } })).toEqual(FILLED_EXERCISE_PLANS);
});

it('lists only plans with workouts, without a goal filter for guests, users without a goal, or admins', async () => {
  expect(await listWhere({})).toEqual(FILLED_EXERCISE_PLANS);
  expect(FILLED_EXERCISE_PLANS).toEqual({ status: 'published', exercisePlanWeeks: { some: { exercisePlanSchedule: { some: {} } } } });

  mockPrisma.questionnaire.findFirst.mockResolvedValue(null);
  expect(await listWhere({ headers: { authorization: bearer() } })).toEqual(FILLED_EXERCISE_PLANS);

  mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal: 'Lose weight' });
  expect(await listWhere({ headers: { authorization: bearer() }, viewerIsAdmin: true })).toEqual({});
});

it('saves a known goal on a plan and refuses an unknown one', async () => {
  mockPrisma.exercisePlan.create.mockResolvedValue({ id: 'p1' });
  await plans.createExercisePlan({ body: { name: 'Plan', goal: 'manage_stress' } } as any, res());
  expect(mockPrisma.exercisePlan.create.mock.calls[0][0].data.goal).toBe('manage_stress');

  const r = res();
  await plans.createExercisePlan({ body: { name: 'Plan', goal: 'flying' } } as any, r);
  expect(r.status).toHaveBeenCalledWith(400);

  mockPrisma.exercisePlan.findUnique.mockResolvedValue({ id: 'p1' });
  mockPrisma.exercisePlan.update.mockResolvedValue({ id: 'p1' });
  await plans.updateExercisePlan({ params: { id: 'p1' }, body: { goal: '' } } as any, res());
  expect(mockPrisma.exercisePlan.update.mock.calls[0][0].data.goal).toBeNull();
});

describe('gender', () => {
  const { planGenderWhere } = require('../src/utils/planGender') as typeof import('../src/utils/planGender');

  it('shows a woman plans for her goal and for women or everyone, and the ones she started', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal: 'Lose weight', gender: 'Female' });
    expect(await listWhere({ headers: { authorization: bearer() } })).toEqual({
      ...FILLED_EXERCISE_PLANS,
      OR: [{ AND: [{ OR: [{ goal: 'weight_loss' }, { goal: null }] }, planGenderWhere('female')] }, { id: { in: ['started-1'] } }],
    });
  });

  it('filters by gender alone when the goal is unknown, and not at all for other genders', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal: null, gender: 'male' });
    expect(await listWhere({ headers: { authorization: bearer() } })).toEqual({
      ...FILLED_EXERCISE_PLANS,
      OR: [...planGenderWhere('male').OR, { id: { in: ['started-1'] } }],
    });

    mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal: null, gender: 'non_binary' });
    expect(await listWhere({ headers: { authorization: bearer() } })).toEqual(FILLED_EXERCISE_PLANS);
  });

  it('saves a target gender on a plan, clears it, and refuses an unknown one', async () => {
    mockPrisma.exercisePlan.create.mockResolvedValue({ id: 'p1' });
    await plans.createExercisePlan({ body: { name: 'Plan', gender: 'Female' } } as any, res());
    expect(mockPrisma.exercisePlan.create.mock.calls[0][0].data.gender).toBe('female');

    const refused = res();
    await plans.createExercisePlan({ body: { name: 'Plan', gender: 'robot' } } as any, refused);
    expect(refused.status).toHaveBeenCalledWith(400);
    expect(refused.json.mock.calls[0][0].message).toBe('Target gender must be Male, Female, Other or All.');

    mockPrisma.exercisePlan.findUnique.mockResolvedValue({ id: 'p1' });
    mockPrisma.exercisePlan.update.mockResolvedValue({ id: 'p1' });
    await plans.updateExercisePlan({ params: { id: 'p1' }, body: { gender: '' } } as any, res());
    expect(mockPrisma.exercisePlan.update.mock.calls[0][0].data.gender).toBeNull();
  });
});

describe('fallback and ranking', () => {
  const { planGenderWhere } = require('../src/utils/planGender') as typeof import('../src/utils/planGender');
  const started = { id: { in: ['started-1'] } };

  it.each(['Intermittent Fasting', 'Modify your Diet', null])(
    'filters a woman with no exercise goal (%p) by gender only, never male plans',
    async (goal) => {
      mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal, gender: 'Female' });
      expect(await listWhere({ headers: { authorization: bearer() } })).toEqual({
        ...FILLED_EXERCISE_PLANS,
        OR: [...planGenderWhere('female').OR, started],
      });
    },
  );

  it('falls back step by step: goal and gender, then gender, then everything', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal: 'Build Muscle', gender: 'female' });
    mockPrisma.exercisePlan.count.mockResolvedValueOnce(0).mockResolvedValueOnce(2);
    expect(await listWhere({ headers: { authorization: bearer() } })).toEqual({
      ...FILLED_EXERCISE_PLANS,
      OR: [...planGenderWhere('female').OR, started],
    });

    mockPrisma.exercisePlan.count.mockReset().mockResolvedValue(0);
    expect(await listWhere({ headers: { authorization: bearer() } })).toEqual(FILLED_EXERCISE_PLANS);
  });

  it('ranks the list for the user: goal-less first for a diet goal, then level and focus', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue({
      goal: 'Intermittent Fasting', gender: 'female', fitnessLevel: 'Athletic', bodyFocusArea: ['Legs'],
      physicalLimitations: 'None', weight: 60, weightUnit: 'kg', height: 165, heightUnit: 'cm',
    });
    mockPrisma.exercisePlan.findMany.mockResolvedValue([
      { id: 'a', goal: 'build_muscle', level: 'advanced', focusAreas: ['Legs'] },
      { id: 'b', goal: null, level: 'beginner', focusAreas: ['Legs'] },
      { id: 'c', goal: null, level: 'advanced', focusAreas: ['Arms'] },
      { id: 'd', goal: null, level: 'advanced', focusAreas: ['Legs'] },
    ]);
    const r = res();
    await plans.getAllExercisePlans({ params: {}, query: {}, headers: { authorization: bearer() } } as any, r);
    expect(r.json.mock.calls[0][0].data.map((p: any) => p.id)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('adds Obesity for an obese BMI and puts weight-loss plans last when underweight', async () => {
    const week = (...names: string[]) => [{ exercisePlanSchedule: names.map((name) => ({ exercise: { name } })) }];
    mockPrisma.exercisePlan.findMany.mockResolvedValue([
      { id: 'jumps', goal: null, exercisePlanWeeks: week('Burpees', 'Jumping Jacks') },
      { id: 'walks', goal: 'weight_loss', exercisePlanWeeks: week('Walking', 'Glute Bridge') },
      { id: 'lifts', goal: null, exercisePlanWeeks: week('Goblet Squat', 'Glute Bridge') },
    ]);
    const listed = async () => {
      const r = res();
      await plans.getAllExercisePlans({ params: {}, query: {}, headers: { authorization: bearer() } } as any, r);
      return r.json.mock.calls[0][0].data.map((p: any) => p.id);
    };
    mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal: null, physicalLimitations: 'None', weight: 120, weightUnit: 'kg', height: 170, heightUnit: 'cm' });
    // Jumps left out for Obesity; plans without a goal first (no goal given).
    expect(await listed()).toEqual(['lifts', 'walks']);

    mockPrisma.questionnaire.findFirst.mockResolvedValue({ goal: null, physicalLimitations: 'None', weight: 48, weightUnit: 'kg', height: 175, heightUnit: 'cm' });
    expect(await listed()).toEqual(['jumps', 'lifts', 'walks']);
  });
});
