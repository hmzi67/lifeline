export {};

// The Diet editor's "Calorie Range Min / Max" is saved on the plan (it used to be dropped).
const mockPrisma: any = { dietPlan: { create: jest.fn(), update: jest.fn(), findUnique: jest.fn() } };
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const diets = require('../src/controllers/dietPlanController') as typeof import('../src/controllers/dietPlanController');

const respond = () => {
  const res: any = { status: jest.fn(() => res), json: jest.fn(() => res) };
  return res;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockPrisma.dietPlan.create.mockImplementation(async ({ data }: any) => ({ id: 'd1', ...data }));
  mockPrisma.dietPlan.update.mockImplementation(async ({ data }: any) => ({ id: 'd1', ...data }));
});

it('saves the range with a new plan', async () => {
  const res = respond();
  await diets.createDietPlan({ body: { name: 'Calm Kitchen', calories: 1750, caloriesMin: 1600, caloriesMax: 1900 } } as any, res);

  expect(res.status).toHaveBeenCalledWith(201);
  expect(mockPrisma.dietPlan.create.mock.calls[0][0].data).toMatchObject({ calories: 1750, caloriesMin: 1600, caloriesMax: 1900 });
});

it('changes or clears a bound, checked against the one the plan has', async () => {
  mockPrisma.dietPlan.findUnique.mockResolvedValue({ id: 'd1', caloriesMin: 1600, caloriesMax: 1900 });

  await diets.updateDietPlan({ params: { id: 'd1' }, body: { caloriesMax: 2000 } } as any, respond());
  expect(mockPrisma.dietPlan.update.mock.calls[0][0].data).toEqual({ caloriesMax: 2000 });

  // Below the saved min.
  const below = respond();
  await diets.updateDietPlan({ params: { id: 'd1' }, body: { caloriesMax: 1500 } } as any, below);
  expect(below.status).toHaveBeenCalledWith(400);
  expect(below.json.mock.calls[0][0].message).toBe('Min calories must not be more than max calories');

  await diets.updateDietPlan({ params: { id: 'd1' }, body: { caloriesMin: null, caloriesMax: '' } } as any, respond());
  expect(mockPrisma.dietPlan.update.mock.calls[1][0].data).toEqual({ caloriesMin: null, caloriesMax: null });
  expect(mockPrisma.dietPlan.update).toHaveBeenCalledTimes(2);
});

it('refuses a range upside down or not in whole calories', async () => {
  for (const range of [{ caloriesMin: 2000, caloriesMax: 1500 }, { caloriesMin: 'lots' }, { caloriesMax: 1850.5 }, { caloriesMin: 50 }]) {
    const res = respond();
    await diets.createDietPlan({ body: { name: 'Odd plan', ...range } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
  }
  expect(mockPrisma.dietPlan.create).not.toHaveBeenCalled();
});

it("refuses daily calories no plan should state (users' portions are fitted from them)", async () => {
  for (const calories of [600, 1199, 4501, 'lots']) {
    const res = respond();
    await diets.createDietPlan({ body: { name: 'Crash diet', calories } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].message).toBe('Calories per day must be from 1200 to 4500');
  }
  mockPrisma.dietPlan.findUnique.mockResolvedValue({ id: 'd1', caloriesMin: null, caloriesMax: null });
  const update = respond();
  await diets.updateDietPlan({ params: { id: 'd1' }, body: { calories: 800 } } as any, update);
  expect(update.status).toHaveBeenCalledWith(400);
  expect(mockPrisma.dietPlan.create).not.toHaveBeenCalled();
  expect(mockPrisma.dietPlan.update).not.toHaveBeenCalled();
});
