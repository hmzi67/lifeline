export {};

// A day's meals come out in the order they are eaten: the app listed Dinner above Breakfast,
// because the database returns a day's meals in no set order (2026-11-28).
const mockPrisma: any = {
  dietPlanDay: { findMany: jest.fn() },
  userActiveDietPlan: { findFirst: jest.fn() },
  // No onboarding answers: portions stay as written.
  questionnaire: { findFirst: jest.fn(async () => null) },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma), Prisma: {} }));

const { inMealTimeOrder, mealTimeRank } = require('../src/utils/mealOrder') as typeof import('../src/utils/mealOrder');
const days = require('../src/controllers/dietPlanDayController') as typeof import('../src/controllers/dietPlanDayController');
const active = require('../src/controllers/userActiveDietPlanController') as typeof import('../src/controllers/userActiveDietPlanController');

const meal = (id: string, type: string) => ({ id, name: `${type} dish`, mealType: { name: type } });
const types = (meals: { mealType: { name: string } }[]) => meals.map((m) => m.mealType.name);
const respond = () => {
  const res: any = { status: jest.fn(() => res), json: jest.fn(() => res) };
  return res;
};
// As the database returned the live plan's day: Dinner first.
const shuffledDay = () => [meal('m3', 'Dinner'), meal('m1', 'Breakfast'), meal('m2', 'Lunch'), meal('m4', 'Snack')];

it('puts a day in the order it is eaten, workout meals before dinner', () => {
  expect(types(inMealTimeOrder(shuffledDay()))).toEqual(['Breakfast', 'Lunch', 'Snack', 'Dinner']);
  const withWorkout = [meal('a', 'Post-Workout'), meal('b', 'Dinner'), meal('c', 'Pre-Workout'), meal('d', 'Breakfast'), meal('e', 'Snack'), meal('f', 'Lunch')];
  expect(types(inMealTimeOrder(withWorkout))).toEqual(['Breakfast', 'Lunch', 'Snack', 'Pre-Workout', 'Post-Workout', 'Dinner']);
});

it('keeps a morning snack in the morning, unknown types last, and same types in the order added', () => {
  expect(mealTimeRank('Mid-Morning Snack')).toBeLessThan(mealTimeRank('Lunch'));
  expect(mealTimeRank('Evening Snack')).toBeGreaterThan(mealTimeRank('Lunch'));
  expect(types(inMealTimeOrder([meal('x', 'Midnight feast'), meal('y', 'Dinner')]))).toEqual(['Dinner', 'Midnight feast']);
  expect(inMealTimeOrder([meal('b2', 'Breakfast'), meal('b1', 'Breakfast')]).map((m) => m.id)).toEqual(['b1', 'b2']);
});

it("sends the plan screens each day's meals in that order", async () => {
  mockPrisma.dietPlanDay.findMany.mockResolvedValue([{ id: 'd1', dayNumber: 1, dietPlanMeals: shuffledDay() }]);
  const res = respond();

  await days.getDietPlanDays({ params: { dietId: 'p1' } } as any, res);

  expect(types(res.json.mock.calls[0][0].data[0].dietPlanMeals)).toEqual(['Breakfast', 'Lunch', 'Snack', 'Dinner']);
});

it('sends the active plan screen its meals in that order', async () => {
  mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue({
    id: 'a1',
    diet: { id: 'p1', dietPlanDays: [{ id: 'd1', dayNumber: 1, dietPlanMeals: shuffledDay() }] },
  });
  const res = respond();

  await active.getUserActiveDietPlan({ params: { userId: 'u1' } } as any, res);

  expect(res.status).toHaveBeenCalledWith(200);
  expect(types(res.json.mock.calls[0][0].data.diet.dietPlanDays[0].dietPlanMeals)).toEqual(['Breakfast', 'Lunch', 'Snack', 'Dinner']);
});
