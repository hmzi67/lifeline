import { toKg, toMeters } from './bodyUnits.js';
import { userGoalKey } from './planGoals.js';
import { userGenderKey } from './planGender.js';

export type BodyAnswers = {
  goal?: string | null;
  gender?: string | null;
  dateOfBirth?: Date | null;
  height?: number | null;
  heightUnit?: string | null;
  weight?: number | null;
  weightUnit?: string | null;
  typicalDayType?: string | null;
};

/** Calories added to or taken from what keeps the weight steady. */
const GOAL_CHANGE: Record<string, number> = { weight_loss: -500, weight_gain: 300, build_muscle: 250 };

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

const HEALTHY_BMI = 18.5;
const ADULT = 18;

/**
 * Calories a day for this person and goal, or null when the answers are missing or implausible.
 * Mifflin-St Jeor resting need x activity, then the goal's change, never under the usual safe
 * minimum (women 1200, men 1500) and with no deficit for minors or anyone already underweight.
 */
export const dailyCalorieTarget = (body: BodyAnswers | null | undefined, now = new Date()): number | null => {
  if (!body?.dateOfBirth) return null;
  const kg = toKg(body.weight, body.weightUnit);
  const meters = toMeters(body.height, body.heightUnit);
  const age = ageOn(body.dateOfBirth, now);
  if (!kg || !meters || kg < 20 || kg > 400 || meters < 1 || meters > 2.5 || age < 10 || age > 110) return null;

  const sex = userGenderKey(body.gender);
  const bySex = sex === 'male' ? 5 : sex === 'female' ? -161 : -78;
  const resting = 10 * kg + 6.25 * meters * 100 - 5 * age + bySex;
  const steady = resting * activityFactor(body.typicalDayType);

  let change = GOAL_CHANGE[userGoalKey(body.goal) ?? ''] ?? 0;
  if (change < 0 && (age < ADULT || kg / (meters * meters) < HEALTHY_BMI)) change = 0;
  const minimum = sex === 'male' ? 1500 : sex === 'female' ? 1200 : 1350;
  return Math.round(Math.min(4500, Math.max(minimum, steady + change)) / 10) * 10;
};
