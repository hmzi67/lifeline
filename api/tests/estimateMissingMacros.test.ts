import { cleanSplit, dishKey, gramsFromSplit } from '../src/database/estimateMissingMacros';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

describe('estimating missing macros', () => {
  it('turns a calorie split into grams that add back up to the calories', () => {
    const grams = gramsFromSplit(400, { protein: 30, carbs: 45, fat: 25 });
    expect(grams).toEqual({ protein: 30, carbs: 45, fats: 11.1 });
    expect(Math.round(grams.protein * 4 + grams.carbs * 4 + grams.fats * 9)).toBe(400);
  });

  it('makes any reply a whole-number split of 100 within the usual bounds', () => {
    expect(cleanSplit({ protein: 30, carbs: 45, fat: 25 })).toEqual({ protein: 30, carbs: 45, fat: 25 });
    expect(cleanSplit({ protein: 1, carbs: 1, fat: 1 })).toEqual({ protein: 33, carbs: 34, fat: 33 });
    const odd = cleanSplit({ protein: 90, carbs: 5, fat: 5 })!;
    expect(odd.protein).toBeLessThanOrEqual(60);
    expect(odd.protein + odd.carbs + odd.fat).toBe(100);
  });

  it('refuses replies it cannot use', () => {
    expect(cleanSplit({ protein: 'a', carbs: 50, fat: 20 })).toBeNull();
    expect(cleanSplit({ protein: 0, carbs: 0, fat: 0 })).toBeNull();
    expect(cleanSplit(null)).toBeNull();
  });

  it('asks about a dish once, whatever day it is on', () => {
    expect(dishKey('Day 1 Greek yogurt parfait', 'Breakfast')).toBe(dishKey('Day 22 greek yogurt parfait', 'Breakfast'));
    expect(dishKey('Day 1 Greek yogurt parfait', 'Breakfast')).not.toBe(dishKey('Day 1 Greek yogurt parfait', 'Snack'));
  });
});
