import { calorieFit, forDiabetes, forExclusions, mealContainsExcluded, withoutFarPlans } from '../src/utils/planFit';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

const plan = (name: string, allergens: string[], allergensChecked = true) => ({ name, allergens, allergensChecked });

describe('plans for someone who excludes a food', () => {
  const plans = [plan('Desi', ['Dairy', 'Gluten']), plan('Vegan bowl', []), plan('Old plan', [], false), plan('Fish week', ['Fish'])];

  it('lists only the plans known to be free of it, when there are any', () => {
    expect(forExclusions(plans, ['Dairy']).map((p) => p.name)).toEqual(['Vegan bowl', 'Fish week']);
    expect(forExclusions(plans, ['Dairy', 'Fish']).map((p) => p.name)).toEqual(['Vegan bowl']);
  });

  it('lists every plan with what it contains when none is free of it', () => {
    const all = forExclusions([plan('Desi', ['Dairy', 'Gluten']), plan('Old plan', [], false), plan('Lahori', ['Dairy'])], ['Dairy', 'Gluten']);
    expect(all.map((p) => [p.name, p.containsExcluded, p.allergensNotChecked])).toEqual([
      ['Old plan', [], true],
      ['Lahori', ['Dairy'], false],
      ['Desi', ['Dairy', 'Gluten'], false],
    ]);
  });

  it('changes nothing for someone who eats everything', () => {
    expect(forExclusions(plans, [])).toBe(plans);
  });

  it('says which of a meal\'s foods the user excludes', () => {
    expect(mealContainsExcluded(['Dairy', 'Gluten'], ['Dairy', 'Fish'])).toEqual(['Dairy']);
    expect(mealContainsExcluded(null, ['Dairy'])).toEqual([]);
  });
});

describe('plans for someone with diabetes', () => {
  it('puts diabetes plans first and leaves high-calorie plans out while others remain', () => {
    const plans = [{ name: 'Bulk', dietType: 'High Calories' }, { name: 'Balanced' }, { name: 'Steady Sugar', dietType: 'Diabetes type 2' }, { name: 'Diabetic friendly desi' }];
    expect(forDiabetes(plans).map((p) => p.name)).toEqual(['Steady Sugar', 'Diabetic friendly desi', 'Balanced']);
    expect(forDiabetes([{ name: 'Bulk', dietType: 'High Calories' }]).map((p) => p.name)).toEqual(['Bulk']);
  });
});

describe('plans far from what the user needs', () => {
  it('knows exact, fitted and far', () => {
    expect(calorieFit(1440, 1450)).toBe('exact');
    expect(calorieFit(1440, 1850)).toBe('fitted');
    // 1440 on a 3150 kcal plan is under half portions.
    expect(calorieFit(1440, 3150)).toBe('far');
    expect(calorieFit(null, 1850)).toBe('exact');
  });

  it('leaves far plans out only when three closer ones remain', () => {
    const plans = [{ calories: 1600 }, { calories: 1700 }, { calories: 1850 }, { calories: 3150 }];
    expect(withoutFarPlans(plans, 1440).map((p) => p.calories)).toEqual([1600, 1700, 1850]);
    expect(withoutFarPlans(plans.slice(2), 1440).map((p) => [p.calories, p.fit])).toEqual([[1850, 'fitted'], [3150, 'far']]);
  });
});
