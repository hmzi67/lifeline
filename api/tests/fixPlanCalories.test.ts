import { calorieFix } from '../src/database/fixPlanCalories';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

const meal = (calories: number) => ({ calories, protein: 10, carbs: 10, fats: 5 });
const plan = (stated: object, dayTotals: number[]) => ({
  calories: null,
  caloriesMin: null,
  caloriesMax: null,
  ...stated,
  dietPlanDays: dayTotals.map((total, index) => ({ dayNumber: index + 1, dietPlanMeals: [meal(total - 400), meal(400)] })),
});

describe("making a plan's calories match its days", () => {
  it('states what the days add up to', () => {
    // The live "30 Day Lean Weight Loss Plan": says 1750, every day is 1850.
    expect(calorieFix(plan({ calories: 1750 }, [1850, 1850, 1850]))).toEqual({ calories: 1850, caloriesMin: null, caloriesMax: null });
  });

  it('leaves a plan alone when its days are within what it says', () => {
    expect(calorieFix(plan({ calories: 1700 }, [1662, 1680, 1714]))).toBeNull();
    expect(calorieFix(plan({ calories: 1600, caloriesMin: 1500, caloriesMax: 1700 }, [1589, 1613, 1615]))).toBeNull();
  });

  it('keeps a range when the days vary more than 5% around the middle', () => {
    expect(calorieFix(plan({ calories: 1500 }, [1600, 1800, 2000]))).toEqual({ calories: 1800, caloriesMin: 1600, caloriesMax: 2000 });
  });

  it('gives a plan with no calories the calories of its days', () => {
    expect(calorieFix(plan({}, [2000, 2010]))).toEqual({ calories: 2010, caloriesMin: null, caloriesMax: null });
  });

  it('has nothing to say about a plan without meals', () => {
    expect(calorieFix({ calories: 1800, caloriesMin: null, caloriesMax: null, dietPlanDays: [] })).toBeNull();
  });
});
