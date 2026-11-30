import { dishKey, problemsOf, sharedPictures } from '../src/utils/dietPlanProblems';
import { photoSubject } from '../src/database/fixSharedMealPhotos';
import { cheatEntryDay } from '../src/services/cheatDayEligibility';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

const meal = (name: string, image: string | null) => ({ name, image, calories: 400, protein: 20, carbs: 40, fats: 10 });
const plan = (meals: ReturnType<typeof meal>[]) => ({
  calories: 1200,
  caloriesMin: null,
  caloriesMax: null,
  dietPlanDays: [{ dayNumber: 1, dietPlanMeals: meals }],
});

describe('a picture shared by different dishes', () => {
  it('is a dish without the plan day', () => {
    expect(dishKey('Day 4 Greek yogurt parfait')).toBe('greek yogurt parfait');
    expect(dishKey('Day 12: Apple cinnamon oats')).toBe('apple cinnamon oats');
  });

  it('is reported when one picture stands for three or more different dishes', () => {
    const toast = 'https://images.example/french-toast.jpg';
    const meals = [meal('Day 1 Greek yogurt parfait', toast), meal('Day 2 Spinach mushroom omelette', toast), meal('Day 3 Apple cinnamon oats', toast)];
    expect(sharedPictures(meals)).toEqual([{ image: toast, dishes: ['Greek yogurt parfait', 'Spinach mushroom omelette', 'Apple cinnamon oats'] }]);
    expect(problemsOf(plan(meals))).toContain('One picture is used for 3 different dishes ("Greek yogurt parfait", "Spinach mushroom omelette"…). Give each dish its own picture.');
  });

  it('is fine for the same dish on many days, and for two dishes', () => {
    const parfait = 'https://images.example/parfait.jpg';
    expect(sharedPictures([meal('Day 1 Greek yogurt parfait', parfait), meal('Day 8 Greek yogurt parfait', parfait), meal('Day 15 Greek Yogurt Parfait', parfait)])).toEqual([]);
    expect(sharedPictures([meal('Day 1 Oats', 'x'), meal('Day 2 Porridge', 'x'), meal('Day 3 Eggs', null)])).toEqual([]);
  });
});

describe("a dish's photo subject", () => {
  it('leaves out when the meal is eaten', () => {
    expect(photoSubject('pre-workout oat pilaf')).toBe('oat pilaf');
    expect(photoSubject('recovery seared trout')).toBe('seared trout');
    expect(photoSubject('turkey meatballs lunch bowl')).toBe('turkey meatballs bowl');
    expect(photoSubject('Greek yogurt parfait')).toBe('Greek yogurt parfait');
  });
});

describe("an older cheat entry's day", () => {
  // Logged at 01:30 on 30 November in Pakistan, which is still 29 November in UTC.
  const loggedAt = new Date('2026-11-29T20:30:00Z');

  it("is the day it was logged in the user's time zone", () => {
    expect(cheatEntryDay({ date: null, loggedAt }, 'Asia/Karachi')).toBe('2026-11-30');
  });

  it('is the UTC day when no time zone is known, and the saved day when there is one', () => {
    expect(cheatEntryDay({ date: null, loggedAt })).toBe('2026-11-29');
    expect(cheatEntryDay({ date: new Date('2026-11-28T00:00:00Z'), loggedAt }, 'Asia/Karachi')).toBe('2026-11-28');
  });
});
