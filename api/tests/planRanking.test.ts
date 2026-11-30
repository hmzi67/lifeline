import { bmiBandOf, bmiOf, userBmiBand } from '../src/utils/bmiBand';
import { focusAreasIn, focusOverlap, planFocusAreas, rankPlansFor } from '../src/utils/planRanking';
import { userLimitationsOf } from '../src/utils/planLimitations';

describe('BMI bands', () => {
  it('uses the WHO cut-offs, obese from 30', () => {
    expect([18.4, 18.5, 24.9, 25, 29.9, 30, 36].map(bmiBandOf)).toEqual([
      'underweight', 'normal', 'normal', 'overweight', 'overweight', 'obese', 'obese',
    ]);
    expect(bmiBandOf(null)).toBeNull();
    expect(bmiBandOf(NaN)).toBeNull();
  });

  it('reads the stored units', () => {
    // Stored kg/cm with display units ("165lbs" is how the app shows it).
    expect(bmiOf({ weight: 100, weightUnit: '220lbs', height: 180, heightUnit: '5.9ft' })).toBeCloseTo(30.86, 1);
    // A bare "lbs" means the number itself is pounds.
    expect(bmiOf({ weight: 220, weightUnit: 'lbs', height: 180, heightUnit: 'cm' })).toBeCloseTo(30.8, 1);
    expect(userBmiBand({ weight: 50, weightUnit: 'kg', height: 175, heightUnit: 'cm' })).toBe('underweight');
    expect(userBmiBand({ weight: 70, weightUnit: 'kg', height: null, heightUnit: 'cm' })).toBeNull();
  });

  it('adds Obesity to the limitations for an obese BMI', () => {
    const obese = { weight: 110, weightUnit: 'kg', height: 175, heightUnit: 'cm' };
    expect(userLimitationsOf({ ...obese, physicalLimitations: 'Knee Pain' })).toEqual(['Knee Pain', 'Obesity']);
    expect(userLimitationsOf({ ...obese, physicalLimitations: 'Obesity' })).toEqual(['Obesity']);
    expect(userLimitationsOf({ weight: 70, weightUnit: 'kg', height: 175, heightUnit: 'cm', physicalLimitations: 'None' })).toEqual([]);
    expect(userLimitationsOf(null)).toEqual([]);
  });
});

describe('focus areas', () => {
  it('reads area names in any case and the admin labels', () => {
    expect(focusAreasIn(['Belly / Core', 'LEGS'])).toEqual(['belly', 'legs']);
    expect(focusAreasIn(['Full Body, Arms'])).toEqual(['full body', 'arms']);
    expect(focusAreasIn(['Warm-up'])).toEqual([]);
  });

  it("uses a plan's own areas, else its exercises' purposes", () => {
    const withExercises = (purposes: (string | null)[], focusAreas: string[] = []) => ({
      focusAreas,
      exercisePlanWeeks: [{ exercisePlanSchedule: purposes.map((purpose) => ({ exercise: { purpose } })) }],
    });
    expect(planFocusAreas(withExercises(['Chest, Arms', null, 'Legs']))).toEqual(['chest', 'arms', 'legs']);
    expect(planFocusAreas(withExercises(['Chest'], ['Back']))).toEqual(['back']);
    expect(planFocusAreas({})).toEqual([]);
  });

  it('scores the overlap; Full Body suits everyone but counts less', () => {
    expect(focusOverlap(['arms', 'legs'], ['arms', 'legs'])).toBe(2);
    expect(focusOverlap(['arms'], ['legs'])).toBe(0);
    expect(focusOverlap(['full body'], ['legs'])).toBe(0.5);
    expect(focusOverlap(['arms'], ['full body'])).toBe(0.5);
    expect(focusOverlap(['full body'], ['full body'])).toBe(1);
    expect(focusOverlap([], ['legs'])).toBe(0);
  });
});

describe('rankPlansFor', () => {
  type Plan = { id: string; level?: string; goal?: string | null; name?: string; focusAreas?: string[]; exercisePlanWeeks?: any[] };
  const ids = (plans: Plan[], viewer: Parameters<typeof rankPlansFor>[1]) => rankPlansFor(plans, viewer).map((p) => p.id).join();

  it('ranks by fitness level, then focus overlap, then the database order', () => {
    const plans: Plan[] = [
      { id: 'adv', level: 'advanced' },
      { id: 'beg', level: 'beginner', focusAreas: ['Legs'] },
      { id: 'beg-arms', level: 'beginner', focusAreas: ['Arms'] },
      { id: 'beg-full', level: 'beginner', focusAreas: ['Full Body'] },
      { id: 'int-arms', level: 'intermediate', focusAreas: ['Arms'] },
    ];
    expect(ids(plans, { fitnessLevel: 'Beginner', focusAreas: ['Arms'] })).toBe('beg-arms,beg-full,beg,int-arms,adv');
    // Athletic is advanced, as in onboarding's top two answers.
    expect(ids(plans, { fitnessLevel: 'Athletic', focusAreas: ['Arms'] })).toBe('adv,int-arms,beg-arms,beg-full,beg');
    expect(ids(plans, {})).toBe('adv,beg,beg-arms,beg-full,int-arms');
  });

  it('puts plans without a goal (or for the same goal) first for users with no exercise goal', () => {
    const plans: Plan[] = [{ id: 'muscle', goal: 'build_muscle' }, { id: 'none', goal: null }, { id: 'fast', goal: 'intermittent_fasting' }];
    expect(ids(plans, { preferNoGoal: true, goal: 'intermittent_fasting' })).toBe('none,fast,muscle');
    expect(ids(plans, { preferNoGoal: false })).toBe('muscle,none,fast');
  });

  it('puts weight-loss plans last for underweight users', () => {
    const plans: Plan[] = [
      { id: 'loss', goal: 'weight_loss', level: 'beginner' },
      { id: 'named', goal: null, name: 'Fat Loss Express', level: 'beginner' },
      { id: 'gain', goal: 'weight_gain', level: 'advanced' },
    ];
    expect(ids(plans, { underweight: true, fitnessLevel: 'Beginner' })).toBe('gain,loss,named');
    expect(ids(plans, { underweight: false, fitnessLevel: 'Beginner' })).toBe('loss,named,gain');
  });

  it('puts suitability for limitations before fitness level, and keeps started plans', () => {
    const week = (...names: string[]) => [{ exercisePlanSchedule: names.map((name) => ({ exercise: { name } })) }];
    const plans: Plan[] = [
      { id: 'jumpy-adv', level: 'advanced', exercisePlanWeeks: week('Jump Squats', 'Burpees', 'Lunges') },
      { id: 'mixed-adv', level: 'advanced', exercisePlanWeeks: week('Plank', 'Glute Bridge', 'Bird Dog', 'Lunges') },
      { id: 'calm-beg', level: 'beginner', exercisePlanWeeks: week('Plank', 'Glute Bridge', 'Bird Dog') },
      { id: 'calm-adv', level: 'advanced', exercisePlanWeeks: week('Plank', 'Glute Bridge', 'Bird Dog') },
    ];
    // Athletic with knee pain: knee-friendly plans first (advanced before beginner), the jumpy one left out.
    expect(ids(plans, { fitnessLevel: 'Athletic', limitations: ['Knee Pain'] })).toBe('calm-adv,calm-beg,mixed-adv');
    expect(ids(plans, { fitnessLevel: 'Athletic', limitations: ['Knee Pain'], startedIds: ['jumpy-adv'] })).toBe('calm-adv,calm-beg,mixed-adv,jumpy-adv');
  });
});
