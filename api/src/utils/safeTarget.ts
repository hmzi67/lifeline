import { toKg, toMeters } from './bodyUnits.js';
import { userGoalKey } from './planGoals.js';
import { userGenderKey } from './planGender.js';

/** The onboarding answers a target is worked out from (as stored on the questionnaire). */
export type BodyAnswers = {
  goal?: string | null;
  gender?: string | null;
  dateOfBirth?: Date | null;
  height?: number | null;
  heightUnit?: string | null;
  weight?: number | null;
  weightUnit?: string | null;
  goalWeight?: number | null;
  typicalDayType?: string | null;
  /** Calories added to (or taken from) the target after the weight trend was checked. */
  calorieAdjustment?: number | null;
};

export type TargetMode = 'loss' | 'gain' | 'muscle' | 'maintain';
export type TargetNote = { code: 'underweight' | 'goal_reached' | 'goal_direction' | 'lowest_safe' | 'adjusted'; text: string };
export type SafeTarget = {
  /** Calories to eat a day. */
  calories: number;
  /** Calories that keep this person's weight steady. */
  maintenance: number;
  mode: TargetMode;
  /** Expected change a week at this target: negative when losing. */
  weeklyChangeKg: number;
  /** Weeks to the goal weight at that pace, or null without a goal weight or a pace. */
  weeksToGoal: number | null;
  goalWeightKg: number | null;
  /** Protein to aim for a day, in grams. */
  proteinGrams: number;
  /** The target is the lowest safe amount, not the full deficit. */
  floorApplied: boolean;
  /**
   * How far the weight-trend adjustment actually moved the target (after the safe limits), in
   * kcal: negative when lowered, 0 when there is none.
   */
  adjustmentKcal: number;
  /** Why the target is what it is, in words for the user. */
  notes: TargetNote[];
};

const KCAL_PER_KG = 7700;
/** The one pace the app uses: lose half a percent of body weight a week, never more than 1 kg. */
const LOSS_SHARE_OF_WEIGHT_A_WEEK = 0.005;
const MAX_LOSS_KG_A_WEEK = 1;
/** A deficit is never more than a quarter of what keeps the weight steady. */
const MAX_DEFICIT_SHARE = 0.25;
/** About a quarter of a kilo a week. */
const GAIN_KCAL = 275;
const MUSCLE_KCAL = 250;
const MAX_CALORIES = 4500;
/** A surplus (gaining or building muscle) never goes beyond this over the steady amount. */
const MAX_SURPLUS = 500;
/** Keeping the weight steady may move this far from the worked-out steady amount. */
const MAINTAIN_BAND = 150;
const HEALTHY_BMI = 18.5;
const TOP_HEALTHY_BMI = 25;
const ADULT = 18;
/** Within this of the goal weight counts as there (scales and days vary). */
const AT_GOAL_KG = 0.5;

/** How active the day itself is, without workouts (those are tracked separately). */
const activityFactor = (day: string | null | undefined): number => {
  const text = (day ?? '').toLowerCase().replace(/[_-]+/g, ' ');
  if (/very active|working physically/.test(text)) return 1.6;
  if (/moderately|walking/.test(text)) return 1.45;
  if (/lightly|park/.test(text)) return 1.375;
  if (/office/.test(text)) return 1.3;
  return 1.2;
};

const ageOn = (born: Date, now: Date): number => {
  const age = now.getUTCFullYear() - born.getUTCFullYear();
  const birthday = Date.UTC(now.getUTCFullYear(), born.getUTCMonth(), born.getUTCDate());
  return now.getTime() < birthday ? age - 1 : age;
};

type FixedNote = Exclude<TargetNote['code'], 'adjusted'>;
const NOTES: Record<FixedNote, (kcal: number) => string> = {
  underweight: () => 'Your weight is below the healthy range for your height, so this target keeps your weight steady instead of lowering it.',
  goal_reached: () => 'You are at your goal weight, so this target keeps your weight steady.',
  goal_direction: () => "Your goal weight doesn't match your goal, so this target keeps your weight steady. Update your goal weight to get a pace.",
  lowest_safe: (kcal) => `${kcal} kcal is the lowest amount that is safe to eat a day, so your weight will change more slowly.`,
};

/** Why the target was moved after a look at the weight trend. */
const adjustedText = (mode: TargetMode, kcal: number): string => {
  const lowered = kcal < 0;
  const moved = `We ${lowered ? 'lowered' : 'raised'} your target by ${Math.abs(kcal)} kcal`;
  if (mode === 'loss') {
    return lowered
      ? `${moved} because your weight hasn't moved as expected over the last few weeks.`
      : `${moved} because you're losing weight faster than is safe.`;
  }
  if (mode === 'gain' || mode === 'muscle') {
    return lowered
      ? `${moved} because you're gaining weight faster than planned.`
      : `${moved} because your weight hasn't gone up as expected over the last few weeks.`;
  }
  return lowered
    ? `${moved} because your weight has been creeping up over the last few weeks.`
    : `${moved} because your weight has been going down over the last few weeks.`;
};

/**
 * What this person should eat a day to reach their goal safely, or null when the answers are
 * missing or implausible.
 *
 * Mifflin-St Jeor resting need x activity keeps the weight steady. Losing weight takes half a
 * percent of body weight a week off that (at most 1 kg a week and a quarter of the steady
 * amount), never under the usual safe minimum (women 1200, men 1500). Gaining adds about a
 * quarter of a kilo a week. There is no deficit for anyone underweight or under 18, and none once
 * the goal weight is reached or when it points the other way.
 *
 * `adjustmentKcal` (the body's `calorieAdjustment` when not given) moves the target after the
 * real weight trend was checked, within the same safe limits: losing stays between the larger of
 * the safe minimum and a quarter off, and the steady amount; gaining stays between the steady
 * amount and 500 over it; keeping steady stays within 150 of it (never under it for anyone who
 * must not lose).
 */
export const safeTarget = (
  body: BodyAnswers | null | undefined,
  now = new Date(),
  adjustmentKcal?: number | null,
): SafeTarget | null => {
  if (!body?.dateOfBirth) return null;
  const kg = toKg(body.weight, body.weightUnit);
  const meters = toMeters(body.height, body.heightUnit);
  const age = ageOn(body.dateOfBirth, now);
  if (!kg || !meters || kg < 20 || kg > 400 || meters < 1 || meters > 2.5 || age < 10 || age > 110) return null;

  const sex = userGenderKey(body.gender);
  const bySex = sex === 'male' ? 5 : sex === 'female' ? -161 : -78;
  const resting = 10 * kg + 6.25 * meters * 100 - 5 * age + bySex;
  const steady = resting * activityFactor(body.typicalDayType);
  const minimum = sex === 'male' ? 1500 : sex === 'female' ? 1200 : 1350;
  const bmi = kg / (meters * meters);
  // The goal weight is stored like the weight (kg, whatever unit the user sees).
  const goalKg = toKg(body.goalWeight, body.weightUnit);
  const goal = userGoalKey(body.goal);
  const notes: FixedNote[] = [];

  let mode: TargetMode = goal === 'weight_loss' ? 'loss' : goal === 'weight_gain' ? 'gain' : goal === 'build_muscle' ? 'muscle' : 'maintain';
  if (mode === 'loss') {
    if (age < ADULT || bmi < HEALTHY_BMI) {
      mode = 'maintain';
      if (bmi < HEALTHY_BMI) notes.push('underweight');
    } else if (goalKg && Math.abs(goalKg - kg) <= AT_GOAL_KG) {
      mode = 'maintain';
      notes.push('goal_reached');
    } else if (goalKg && goalKg > kg) {
      mode = 'maintain';
      notes.push('goal_direction');
    }
  } else if (mode === 'gain' && goalKg) {
    if (Math.abs(goalKg - kg) <= AT_GOAL_KG) {
      mode = 'maintain';
      notes.push('goal_reached');
    } else if (goalKg < kg) {
      mode = 'maintain';
      notes.push('goal_direction');
    }
  }

  let change = 0;
  if (mode === 'loss') {
    const paceKg = Math.min(MAX_LOSS_KG_A_WEEK, kg * LOSS_SHARE_OF_WEIGHT_A_WEEK);
    change = -Math.min((paceKg * KCAL_PER_KG) / 7, steady * MAX_DEFICIT_SHARE);
  } else if (mode === 'gain') change = GAIN_KCAL;
  else if (mode === 'muscle') change = MUSCLE_KCAL;

  // The safe band for this mode; the weight-trend adjustment never moves the target outside it.
  const noDeficit = age < ADULT || bmi < HEALTHY_BMI;
  let lower: number;
  let upper: number;
  if (mode === 'loss') {
    lower = Math.max(minimum, steady * (1 - MAX_DEFICIT_SHARE));
    upper = Math.max(lower, steady);
  } else if (mode === 'gain' || mode === 'muscle') {
    lower = steady;
    upper = steady + MAX_SURPLUS;
  } else {
    lower = noDeficit ? steady : steady - MAINTAIN_BAND;
    upper = steady + MAINTAIN_BAND;
  }
  const fit = (kcal: number) =>
    Math.round(Math.min(MAX_CALORIES, Math.max(minimum, Math.min(upper, Math.max(lower, kcal)))) / 10) * 10;

  const requested = adjustmentKcal ?? body.calorieAdjustment ?? 0;
  const adjustment = Number.isFinite(requested) ? Math.round(requested) : 0;
  const wanted = steady + change + adjustment;
  const calories = fit(wanted);
  // What the adjustment really changed once the limits are applied.
  const adjustedBy = adjustment ? calories - fit(steady + change) : 0;
  // Half a kcal of slack: without an adjustment the deficit can sit exactly on the quarter line.
  const floorApplied = mode === 'loss' && wanted < lower - 0.5;
  if (floorApplied) notes.push('lowest_safe');

  // The pace the target actually gives (the safe minimum can make it slower than planned).
  const weeklyChangeKg = mode === 'maintain' ? 0 : Math.round((((calories - steady) * 7) / KCAL_PER_KG) * 100) / 100;
  const towardsGoal = goalKg && ((mode === 'loss' && weeklyChangeKg < 0 && goalKg < kg) || (mode === 'gain' && weeklyChangeKg > 0 && goalKg > kg));
  const weeksToGoal = towardsGoal && Math.abs(weeklyChangeKg) >= 0.05 ? Math.ceil(Math.abs(goalKg - kg) / Math.abs(weeklyChangeKg)) : null;

  // Protein per kilo of body weight, counting no more weight than the top of the healthy range.
  const perKg = mode === 'loss' || mode === 'muscle' ? 1.6 : 1.2;
  const proteinGrams = Math.round(Math.min(perKg * Math.min(kg, TOP_HEALTHY_BMI * meters * meters), (calories * 0.35) / 4));

  return {
    calories,
    maintenance: Math.round(steady / 10) * 10,
    mode,
    weeklyChangeKg,
    weeksToGoal,
    goalWeightKg: goalKg ? Math.round(goalKg * 10) / 10 : null,
    proteinGrams,
    floorApplied,
    adjustmentKcal: adjustedBy,
    notes: [
      ...notes.map((code) => ({ code, text: NOTES[code](calories) })),
      ...(adjustedBy ? [{ code: 'adjusted' as const, text: adjustedText(mode, adjustedBy) }] : []),
    ],
  };
};
