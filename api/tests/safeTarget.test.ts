import { safeTarget } from '../src/utils/safeTarget';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

const now = new Date('2026-11-30T00:00:00Z');
// A 30-year-old woman, 165 cm, 67.2 kg, office job: resting 1392.25, steady 1810.
const body = { goal: 'Lose weight', gender: 'female', dateOfBirth: new Date('1996-10-30'), height: 165, heightUnit: '165cm', weight: 67.2, weightUnit: '67kg', goalWeight: 63, typicalDayType: 'At Office' };
const target = (change: object = {}) => safeTarget({ ...body, ...change }, now)!;
const codes = (change: object = {}) => target(change).notes.map((note) => note.code);

describe('safeTarget', () => {
  it('loses half a percent of body weight a week', () => {
    // 0.336 kg a week x 7700 / 7 = 369.6 kcal a day under 1810.
    expect(target()).toMatchObject({ calories: 1440, maintenance: 1810, mode: 'loss', weeklyChangeKg: -0.34, floorApplied: false, notes: [] });
    // 4.2 kg to go at 0.34 kg a week.
    expect(target().weeksToGoal).toBe(13);
  });

  it('never loses more than 1 kg a week or a quarter of the steady amount', () => {
    // 250 kg would be 1.25 kg a week; 1 kg a week is 1100 kcal a day.
    const heavy = target({ gender: 'male', weight: 250, weightUnit: 'kg', height: 180, heightUnit: 'cm', goalWeight: 120, typicalDayType: 'Working Physically' });
    expect(heavy.maintenance - heavy.calories).toBeLessThanOrEqual(1110);
    expect(heavy.weeklyChangeKg).toBeGreaterThanOrEqual(-1.01);
    // A small, inactive woman: a quarter of 1392 x 1.2 is the most that comes off.
    const small = target({ typicalDayType: 'Mostly at Home', weight: 90, weightUnit: 'kg', height: 150, heightUnit: 'cm', goalWeight: 60 });
    expect(small.maintenance - small.calories).toBeLessThanOrEqual(small.maintenance * 0.25 + 10);
  });

  it('stops at the lowest safe amount and says so', () => {
    const low = target({ dateOfBirth: new Date('1956-01-01'), weight: 50, weightUnit: 'kg', height: 150, heightUnit: 'cm', goalWeight: 45, typicalDayType: 'Mostly at Home' });
    expect(low).toMatchObject({ calories: 1200, floorApplied: true });
    expect(low.notes[0]).toEqual({ code: 'lowest_safe', text: '1200 kcal is the lowest amount that is safe to eat a day, so your weight will change more slowly.' });
    expect(target({ gender: 'male', dateOfBirth: new Date('1946-01-01'), weight: 60, weightUnit: 'kg', height: 160, heightUnit: 'cm', goalWeight: 55 }).calories).toBe(1500);
  });

  it('gives no deficit to anyone underweight, at their goal weight, or with a goal weight the other way', () => {
    expect(target({ weight: 48, weightUnit: 'kg', goalWeight: 45 })).toMatchObject({ mode: 'maintain', weeklyChangeKg: 0, weeksToGoal: null });
    expect(codes({ weight: 48, weightUnit: 'kg', goalWeight: 45 })).toEqual(['underweight']);
    expect(target({ goalWeight: 67 })).toMatchObject({ mode: 'maintain', calories: 1810 });
    expect(codes({ goalWeight: 67 })).toEqual(['goal_reached']);
    expect(codes({ goalWeight: 75 })).toEqual(['goal_direction']);
    expect(target({ goalWeight: 75 }).calories).toBe(1810);
  });

  it('still loses weight without a goal weight, with no time to goal', () => {
    expect(target({ goalWeight: null })).toMatchObject({ mode: 'loss', calories: 1440, weeksToGoal: null, goalWeightKg: null });
  });

  it('gains about a quarter of a kilo a week, until the goal weight', () => {
    const gain = target({ goal: 'Gain Weight', goalWeight: 72 });
    expect(gain).toMatchObject({ mode: 'gain', calories: 2080, weeklyChangeKg: 0.25 });
    // 4.8 kg at 0.25 kg a week.
    expect(gain.weeksToGoal).toBe(20);
    expect(target({ goal: 'Gain Weight', goalWeight: 67.5 })).toMatchObject({ mode: 'maintain', calories: 1810 });
    expect(codes({ goal: 'Gain Weight', goalWeight: 60 })).toEqual(['goal_direction']);
  });

  it('adds a little for muscle and nothing for the other goals', () => {
    expect(target({ goal: 'Build Muscle' })).toMatchObject({ mode: 'muscle', calories: 2060, weeksToGoal: null });
    for (const goal of ['Modify your Diet', 'Manage Stress', 'Intermittent Fasting', null]) {
      expect(target({ goal })).toMatchObject({ mode: 'maintain', calories: 1810, weeklyChangeKg: 0, notes: [] });
    }
  });

  it('sets protein by body weight, counting no more than a healthy weight', () => {
    // 1.6 g x 67.2 kg while losing; 1.2 g otherwise.
    expect(target().proteinGrams).toBe(108);
    expect(target({ goal: 'Manage Stress' }).proteinGrams).toBe(81);
    // 120 kg at 165 cm counts as 68 kg (BMI 25).
    expect(target({ weight: 120, weightUnit: 'kg', goalWeight: 90 }).proteinGrams).toBe(109);
  });

  it('says nothing without usable answers', () => {
    expect(safeTarget(null, now)).toBeNull();
    expect(safeTarget({ ...body, dateOfBirth: null }, now)).toBeNull();
    expect(safeTarget({ ...body, weight: 5 }, now)).toBeNull();
  });
});

describe('safeTarget with a weight-trend adjustment', () => {
  const adjusted = (kcal: number, change: object = {}) => safeTarget({ ...body, ...change }, now, kcal)!;
  const adjustedNote = (t: { notes: { code: string; text: string }[] }) => t.notes.find((note) => note.code === 'adjusted');

  it('has no adjustment and no note by default', () => {
    expect(target()).toMatchObject({ calories: 1440, adjustmentKcal: 0 });
    expect(adjustedNote(target())).toBeUndefined();
  });

  it('raises a losing target but never above what keeps the weight steady', () => {
    const raised = adjusted(300);
    expect(raised).toMatchObject({ calories: 1740, adjustmentKcal: 300, mode: 'loss' });
    // The pace follows the new target: about 70 kcal a day under 1810.
    expect(raised.weeklyChangeKg).toBe(-0.06);
    expect(raised.weeksToGoal).toBeGreaterThan(13);
    expect(adjustedNote(raised)?.text).toBe("We raised your target by 300 kcal because you're losing weight faster than is safe.");
    expect(adjusted(900).calories).toBe(1810);
  });

  it('lowers a losing target but keeps the deficit within a quarter and above the safe minimum', () => {
    // A quarter off 1810 is 1357.5, so only 80 of the 100 can come off.
    const lowered = adjusted(-100);
    expect(lowered).toMatchObject({ calories: 1360, adjustmentKcal: -80 });
    expect(lowered.calories).toBeGreaterThanOrEqual(Math.max(1200, lowered.maintenance * 0.75) - 5);
    expect(adjustedNote(lowered)?.text).toBe("We lowered your target by 80 kcal because your weight hasn't moved as expected over the last few weeks.");
    expect(adjusted(-300).calories).toBe(1360);
    // Already at the safe minimum: nothing changes and no note says otherwise.
    const low = { dateOfBirth: new Date('1956-01-01'), weight: 50, weightUnit: 'kg', height: 150, heightUnit: 'cm', goalWeight: 45, typicalDayType: 'Mostly at Home' };
    for (const kcal of [-300, -100, 100, 300]) {
      expect(adjusted(kcal, low)).toMatchObject({ calories: 1200, adjustmentKcal: 0, floorApplied: true });
      expect(adjustedNote(adjusted(kcal, low))).toBeUndefined();
    }
  });

  it('keeps gaining and muscle targets between the steady amount and 500 over it', () => {
    const gain = { goal: 'Gain Weight', goalWeight: 72 };
    expect(adjusted(100, gain)).toMatchObject({ calories: 2180, adjustmentKcal: 100, weeklyChangeKg: 0.34 });
    expect(adjustedNote(adjusted(100, gain))?.text).toBe("We raised your target by 100 kcal because your weight hasn't gone up as expected over the last few weeks.");
    expect(adjusted(300, gain).calories).toBe(2310);
    expect(adjusted(-300, gain).calories).toBe(1810);
    expect(adjustedNote(adjusted(-100, gain))?.text).toBe("We lowered your target by 100 kcal because you're gaining weight faster than planned.");
    expect(adjusted(-300, { goal: 'Build Muscle' }).calories).toBe(1810);
    expect(adjusted(300, { goal: 'Build Muscle' }).calories).toBe(2310);
  });

  it('keeps a steady target within 150 of the steady amount, and never under it for someone underweight', () => {
    expect(adjusted(-300, { goal: 'Manage Stress' })).toMatchObject({ calories: 1660, adjustmentKcal: -150, weeklyChangeKg: 0 });
    expect(adjustedNote(adjusted(-300, { goal: 'Manage Stress' }))?.text).toBe('We lowered your target by 150 kcal because your weight has been creeping up over the last few weeks.');
    expect(adjusted(300, { goal: 'Manage Stress' }).calories).toBe(1960);
    const underweight = adjusted(-300, { weight: 48, weightUnit: 'kg', goalWeight: 45 });
    expect(underweight).toMatchObject({ mode: 'maintain', calories: underweight.maintenance, adjustmentKcal: 0 });
    expect(adjusted(100, { weight: 48, weightUnit: 'kg', goalWeight: 45 }).adjustmentKcal).toBe(100);
  });

  it('reads the adjustment saved on the answers unless one is given', () => {
    expect(target({ calorieAdjustment: 200 })).toMatchObject({ calories: 1640, adjustmentKcal: 200 });
    expect(safeTarget({ ...body, calorieAdjustment: 200 }, now, 0)!.calories).toBe(1440);
    expect(target({ calorieAdjustment: null }).calories).toBe(1440);
  });
});
