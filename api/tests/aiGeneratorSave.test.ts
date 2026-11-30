export {};

/** What the generator writes when it saves a draft plan (fields the app reads). */

const mockTx: any = {
  exercisePlan: { create: jest.fn(async () => ({ id: 'plan-1' })), update: jest.fn() },
  exercisePlanWeek: { create: jest.fn(async () => ({ id: 'week-1' })), deleteMany: jest.fn() },
  exercisePlanSchedule: { createMany: jest.fn(), deleteMany: jest.fn() },
  dietPlan: { create: jest.fn(async () => ({ id: 'diet-1' })), update: jest.fn() },
  dietPlanDay: { create: jest.fn(async () => ({ id: 'day-1' })), deleteMany: jest.fn() },
  dietPlanMeal: { createMany: jest.fn(), deleteMany: jest.fn() },
};
const mockPrisma: any = {
  ...mockTx,
  $transaction: jest.fn((fn: (tx: any) => unknown) => fn(mockTx)),
  exercise: { findMany: jest.fn() },
  mealType: { findMany: jest.fn(async () => [{ id: 't1', name: 'Lunch' }]) },
};
jest.mock('../src/config/database', () => ({ prisma: mockPrisma }));
jest.mock('../src/services/aiGenerator/usda', () => ({ lookupFood: jest.fn(), nutritionFor: jest.fn() }));

import { library, runExerciseTool } from '../src/services/aiGenerator/exerciseTools';
import { saveRejectedDietPlan } from '../src/services/aiGenerator/dietTools';

const baseState = (spec: Record<string, unknown>) =>
  ({ ctx: {}, batchId: 'batch-1', spec, costUsd: 0, log: [], planId: null, lastCheck: null, lastPlan: null, createdExerciseIds: [], existingPlanNames: new Map() }) as any;

beforeEach(() => jest.clearAllMocks());

describe('saving an exercise plan', () => {
  const spec = { level: 'beginner', focusArea: 'Legs', weeks: 1, daysPerWeek: 1, minutesPerSession: 10, goal: 'weight_loss', gender: 'female' };

  it('saves who it is for and its focus area, and several sets of minutes in seconds', async () => {
    mockPrisma.exercise.findMany.mockResolvedValue([
      { id: 'warm', name: 'Marching in Place', difficulty: 'beginner', purpose: 'warm up', tags: null, met: { toString: () => '3.5' } },
      { id: 'squat', name: 'Squat', difficulty: 'beginner', purpose: 'strength', tags: null, met: null },
      { id: 'lunge', name: 'Lunge', difficulty: 'beginner', purpose: 'strength', tags: null, met: null },
    ]);
    const state = baseState(spec);
    const plan = {
      name: 'Leg Day Starter',
      description: 'A gentle start for your legs.',
      weeks: [
        {
          weekNumber: 1,
          days: [
            {
              dayOfWeek: 'Monday',
              exercises: [
                { exerciseId: 'warm', sets: 1, reps: null, duration: '2 min' },
                { exerciseId: 'squat', sets: 3, reps: '10', duration: '1 min' },
                { exerciseId: 'lunge', sets: 2, reps: '8 each side', duration: '45 sec' },
              ],
            },
          ],
        },
      ],
    };

    const outcome = await runExerciseTool(state, 'save_exercise_plan', plan);

    expect(outcome.summary).toMatch(/^saved/);
    expect(mockTx.exercisePlan.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ goal: 'weight_loss', gender: 'female', level: 'beginner', focusAreas: ['Legs'], status: 'draft' }),
      select: { id: true },
    });
    const rows = mockTx.exercisePlanSchedule.createMany.mock.calls[0][0].data;
    expect(rows.map((row: any) => row.duration)).toEqual(['2 min', '60 sec', '45 sec']);
    // The library keeps each exercise's MET as a number for the intensity check.
    expect((await library(state)).get('warm')?.met).toBe(3.5);
  });
});

describe('saving a diet plan', () => {
  const meal = { mealType: 'Lunch', name: 'Daal chawal', recipe: 'Cook it.', ingredients: ['lentils'], ingredientList: [{ name: 'lentils', grams: 200 }], missing: [], grams: 200, kcal: 500, protein: 25, carbs: 70, fat: 10, sources: [] };
  const stateWith = (spec: Record<string, unknown>) => {
    const state = baseState({ goal: 'weight_loss', dietType: 'Vegetarian', days: 1, mealsPerDay: 1, ...spec });
    state.rejectedDiet = { plan: { name: 'Veg', description: 'Vegetarian meals.', days: [{ dayNumber: 1, meals: [] }] }, days: [{ dayNumber: 1, meals: [meal] }], errors: [] };
    return state;
  };
  const savedFields = () => mockTx.dietPlan.create.mock.calls[0][0].data;

  it('marks every 7th plan day as the free day', async () => {
    expect(await saveRejectedDietPlan(stateWith({ freeDay: true }))).toBe(true);
    expect(savedFields().freeDayEvery).toBe(7);
  });

  it('gives plans of batches made before the choice a free day too', async () => {
    await saveRejectedDietPlan(stateWith({}));
    expect(savedFields().freeDayEvery).toBe(7);
  });

  it('leaves it out when the admin turned it off', async () => {
    await saveRejectedDietPlan(stateWith({ freeDay: false }));
    expect(savedFields().freeDayEvery).toBeNull();
  });
});
