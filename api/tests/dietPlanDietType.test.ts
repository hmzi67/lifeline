export {};

// The admin's Diet Type is saved on the plan and counts when plans are ranked for a user.
const mockPrisma: any = {
  dietPlan: { findMany: jest.fn(), create: jest.fn(), update: jest.fn(), findUnique: jest.fn() },
  questionnaire: { findFirst: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const jwt = require('jsonwebtoken');
const { config } = require('../src/config/index');
const diets = require('../src/controllers/dietPlanController') as typeof import('../src/controllers/dietPlanController');

const response = () => {
  const res: any = { status: jest.fn(() => res), json: jest.fn(() => res) };
  return res;
};

beforeEach(() => jest.clearAllMocks());

describe('parseDietType', () => {
  it('saves the label the app uses, whatever the case', () => {
    expect(diets.parseDietType('keto')).toBe('Keto');
    expect(diets.parseDietType('VEGAN (PLANT DIET)')).toBe('Vegan (Plant diet)');
    expect(diets.parseDietType(' High Calories ')).toBe('High Calories');
  });

  it('clears on null or empty, and leaves it alone when not sent', () => {
    expect(diets.parseDietType(null)).toBeNull();
    expect(diets.parseDietType('')).toBeNull();
    expect(diets.parseDietType(undefined)).toBeUndefined();
  });

  it('refuses a type the app does not offer', () => {
    expect(() => diets.parseDietType('carnivore')).toThrow(/Diet type must be one of/);
  });
});

it('create saves the diet type', async () => {
  mockPrisma.dietPlan.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'p1', ...data }));
  const res = response();
  await diets.createDietPlan({ body: { name: 'Plan', dietType: 'keto' } } as any, res);
  expect(mockPrisma.dietPlan.create.mock.calls[0][0].data.dietType).toBe('Keto');
  expect(res.status).toHaveBeenCalledWith(201);
});

it('update refuses an unknown diet type with a 400', async () => {
  mockPrisma.dietPlan.findUnique.mockResolvedValue({ id: 'p1', name: 'Plan' });
  const res = response();
  await diets.updateDietPlan({ params: { id: 'p1' }, body: { dietType: 'carnivore' } } as any, res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockPrisma.dietPlan.update).not.toHaveBeenCalled();
});

it('a Keto user gets the plan whose diet type is Keto first, even when its name does not say so', async () => {
  mockPrisma.dietPlan.findMany.mockResolvedValue([
    { id: 'a', name: 'Everyday Plan', description: 'Simple meals', cuisineName: null, dietType: 'Traditional', goal: null, calories: null },
    { id: 'b', name: 'Fresh Start', description: 'Simple meals', cuisineName: null, dietType: 'Keto', goal: null, calories: null },
  ]);
  mockPrisma.questionnaire.findFirst.mockResolvedValue({ dietType: ['Keto'], allergenFood: [] });
  const res = response();
  const token = jwt.sign({ userId: 'u1' }, config.jwt.secret, { algorithm: 'HS256' });
  await diets.getAllDietPlans({ headers: { authorization: `Bearer ${token}` }, query: {}, params: {} } as any, res);
  const plans = res.json.mock.calls[0][0].data as Array<{ id: string }>;
  expect(plans[0].id).toBe('b');
});
