/**
 * Exercise calories from intensity (MET) instead of a per-exercise guess.
 *
 * kcal = MET x 3.5 x body weight (kg) / 200 per minute (the standard ACSM formula), over the
 * time actually spent exercising: sets x time per set for per-set rows ("45 sec"), or the whole
 * time for timed rows ("28 min"). Rest between sets is not counted. The app has the same maths
 * in utils/exerciseCalories.ts; keep the two in step.
 */

/** Weight used when the user's weight is unknown. */
export const DEFAULT_WEIGHT_KG = 70;
/** MET for an exercise nobody has rated: moderate bodyweight training. */
export const DEFAULT_MET = 4;

/**
 * Typical MET values (Compendium of Physical Activities, 2011/2024), matched on the exercise
 * name. Order matters: the first match wins, so specific names come before general ones.
 */
const MET_BY_NAME: [RegExp, number][] = [
  [/\b(stretch\w*|mobility|cool[ -]?down|breath\w*|foam roll\w*|(arm|hip|ankle|neck|shoulder|knee|wrist)s? (circle|roll|rotation)s?|warm[ -]?up|cat[ -]cow)\b/i, 2.5],
  [/\b(burpees?|jump(ing)?[ -]?(squats?|lunges?|ropes?)|skipping|tuck jumps?|box jumps?|sprints?|jumping jacks?|star jumps?|high knees?|mountain climbers?|skaters?|butt kicks?|plyo\w*)\b/i, 8],
  [/\b(planks?|crunch(es)?|sit[ -]?ups?|bridges?|dead bugs?|bird dogs?|hollow|leg raises?|twists?|rotations?|superman|supermans|core|abs?)\b/i, 3.8],
  [/\b(run|runs|running|jog|jogging)\b/i, 9],
  [/\b(cycling|bike|biking|spin|spinning|rowing machine|rower|ergometer|swim|swimming)\b/i, 7],
  [/\b(kettlebell swings?|thrusters?|cleans?|snatch(es)?)\b/i, 6],
  [/\b(squats?|lunges?|step[ -]?ups?|deadlifts?|hinges?|good mornings?|wall sits?)\b/i, 5],
  [/\b(push[ -]?ups?|press(es)?|dips?|pull[ -]?ups?|chin[ -]?ups?|rows?|curls?|raises?|fly|flyes|flies|extensions?|shrugs?)\b/i, 4],
  [/\b(march|marching|marches|walk|walks|walking|step touch(es)?|side steps?)\b/i, 3.5],
  [/\b(yoga|pilates)\b/i, 3],
];

/** A typical MET for an exercise, from its name (and purpose, e.g. "cardio"). */
export const metForExercise = (name: string | null | undefined, purpose?: string | null): number => {
  const text = name ?? '';
  for (const [pattern, met] of MET_BY_NAME) {
    if (pattern.test(text)) return met;
  }
  if (/cardio|hiit/i.test(purpose ?? '')) return 7;
  return DEFAULT_MET;
};

const isSecondsText = (value: unknown) => typeof value === 'string' && /sec|\d\s*s\b/i.test(value);

/** Seconds in a duration: "45 sec", "28 min", "1:30", "2 min 30 sec", "1 hr"; a bare number is minutes. */
export const durationSeconds = (value: unknown): number => {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value * 60) : 0;
  const text = String(value ?? '').toLowerCase();
  const clock = text.trim().match(/^(?:(\d+):)?(\d+):([0-5]\d)$/);
  if (clock) return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  const minSec = text.match(/(\d+(?:\.\d+)?)\s*m(?:in(?:ute)?s?)?\b\D*?(\d+)\s*s(?:ec(?:ond)?s?)?\b/);
  if (minSec) return Math.round(Number(minSec[1]) * 60 + Number(minSec[2]));
  const match = text.match(/(\d+(?:\.\d+)?)/);
  const amount = match ? Number(match[1]) : 0;
  if (!(amount > 0)) return 0;
  if (isSecondsText(text)) return Math.round(amount);
  if (/\bh(ou)?rs?\b|\dh\b/.test(text)) return Math.round(amount * 3600);
  return Math.round(amount * 60);
};

/** Seconds of actual exercise in a plan row: sets x time per set, or the row's whole time. */
export const activeSeconds = (row: { sets?: unknown; duration?: unknown }, fallbackDuration?: unknown): number => {
  const time = durationSeconds(row.duration) > 0 ? row.duration : fallbackDuration;
  const seconds = durationSeconds(time);
  if (!seconds) return 0;
  if (!isSecondsText(time)) return seconds;
  return Math.max(1, Math.floor(Number(row.sets) || 1)) * seconds;
};

/** kcal burned at `met` for `seconds`, for someone weighing `weightKg`. */
export const exerciseKcal = (met: unknown, seconds: number, weightKg: unknown = DEFAULT_WEIGHT_KG): number => {
  const intensity = Number(met);
  const weight = Number(weightKg);
  const kg = Number.isFinite(weight) && weight >= 25 && weight <= 350 ? weight : DEFAULT_WEIGHT_KG;
  if (!(intensity > 0) || !(seconds > 0)) return 0;
  return Math.round(((intensity * 3.5 * kg) / 200) * (seconds / 60));
};

/** kcal for one plan row (an exercise with its sets and time) at the given weight. */
export const rowKcal = (
  row: { sets?: unknown; duration?: unknown; exercise?: { met?: unknown; duration?: unknown; name?: string | null; purpose?: string | null } | null },
  weightKg?: unknown,
): number => {
  const exercise = row.exercise ?? {};
  const met = Number(exercise.met) > 0 ? Number(exercise.met) : metForExercise(exercise.name, exercise.purpose);
  return exerciseKcal(met, activeSeconds(row, exercise.duration), weightKg);
};
