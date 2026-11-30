/**
 * Exercises to leave out or take care with for the physical limitations picked in onboarding.
 * General caution for a plan list, not medical advice. "None" restricts nothing.
 */
import { userBmiBand } from './bmiBand.js';

type ExerciseFacts = { name?: string | null; met?: unknown; tags?: unknown };

const HIGH_IMPACT = /\b(burpees?|jump\w*|jacks?|hops?|high knees?|skaters?|sprints?|run|running|jog\w*|skipping|plyo\w*|mountain climbers?|butt kicks?)\b/i;
const FLOOR = /\b(burpees?|planks?|push[ -]?ups?|crunch(es)?|sit[ -]?ups?|bridges?|bird dogs?|dead bugs?|bear crawls?|hollow|superman\w*|mountain climbers?|leg raises?|russian twists?)\b/i;

const tagsOf = (exercise: ExerciseFacts) =>
  (exercise.tags && typeof exercise.tags === 'object' ? exercise.tags : {}) as { position?: string; impact?: string };
const named = (pattern: RegExp) => (exercise: ExerciseFacts) => pattern.test(exercise.name ?? '');
const highImpact = (exercise: ExerciseFacts) => tagsOf(exercise).impact === 'high' || named(HIGH_IMPACT)(exercise);
const onTheFloor = (exercise: ExerciseFacts) => tagsOf(exercise).position === 'floor' || named(FLOOR)(exercise);

const BACK = named(/\b(deadlifts?|good mornings?|sit[ -]?ups?|crunch(es)?|twists?|kettlebell swings?|superman\w*|burpees?|bear crawls?|bent[ -]over|box jumps?)\b/i);
const KNEES = named(/\b(lunges?|split squats?|pistol|step[ -]?ups?|wall sits?)\b/i);
const GRIP = named(/\b(pull[ -]?ups?|chin[ -]?ups?|kettlebell swings?|bear crawls?)\b/i);
const SHOULDERS = named(/\b(overhead|shoulder|push[ -]?ups?|press(es)?|dips?|pull[ -]?ups?|chin[ -]?ups?|pulldowns?|lateral raises?|upright rows?|snatch(es)?|jerks?|handstands?|burpees?|bear crawls?|plank shoulder taps?|jump ropes?)\b/i);
const BALANCE = named(/\b(lunges?|step[ -]?ups?|pistol|split squats?)\b/i);
const HANGING = named(/\b(pull[ -]?ups?|chin[ -]?ups?|bear crawls?)\b/i);
const LEG_PRESS = named(/\bleg press\b/i);

const RULES: { label: string; matches: RegExp; avoid: (exercise: ExerciseFacts) => boolean }[] = [
  { label: 'Back Pain', matches: /back/i, avoid: BACK },
  { label: 'Knee Pain', matches: /knee/i, avoid: (e) => highImpact(e) || KNEES(e) },
  { label: 'Arthritis', matches: /arthritis/i, avoid: (e) => highImpact(e) || GRIP(e) },
  // A leg press is fine for shoulders; chest and overhead presses are not.
  { label: 'Shoulder Injury', matches: /shoulder/i, avoid: (e) => SHOULDERS(e) && !LEG_PRESS(e) },
  { label: 'Limited Mobility', matches: /mobility/i, avoid: (e) => highImpact(e) || onTheFloor(e) || BALANCE(e) },
  // Vigorous work (8 METs and up), whatever it is.
  { label: 'Asthma', matches: /asthma/i, avoid: (e) => Number(e.met) >= 8 || named(HIGH_IMPACT)(e) },
  { label: 'Obesity', matches: /obes/i, avoid: (e) => highImpact(e) || HANGING(e) },
];

/** The user's limitations that restrict exercise, from the stored answer ("Back Pain, Asthma"). */
export const limitationsOf = (answer: string | null | undefined): string[] =>
  RULES.filter((rule) => rule.matches.test(answer ?? '')).map((rule) => rule.label);

type LimitationAnswers = Parameters<typeof userBmiBand>[0] & { physicalLimitations?: string | null };

/**
 * The limitations to plan around: the ones picked in onboarding, plus Obesity when the user's
 * weight and height give an obese BMI (30 or more) though they didn't pick it.
 */
export const userLimitationsOf = (answers: LimitationAnswers | null | undefined): string[] => {
  const picked = limitationsOf(answers?.physicalLimitations);
  if (picked.includes('Obesity') || userBmiBand(answers) !== 'obese') return picked;
  return RULES.filter((rule) => picked.includes(rule.label) || rule.label === 'Obesity').map((rule) => rule.label);
};

type PlanLike = {
  exercisePlanWeeks?: { exercisePlanSchedule?: { exercise?: ExerciseFacts | null }[] }[];
};

/** Each exercise of a plan once, however often it is scheduled. */
const exercisesOf = (plan: PlanLike) => {
  const byName = new Map<string, ExerciseFacts>();
  for (const week of plan.exercisePlanWeeks ?? []) {
    for (const row of week.exercisePlanSchedule ?? []) {
      if (row.exercise?.name) byName.set(row.exercise.name, row.exercise);
    }
  }
  return [...byName.values()];
};

export type LimitationNote = { limitation: string; exercises: string[] };

/** For each limitation, the plan's exercises to take care with. */
export const limitationNotes = (plan: PlanLike, limitations: string[]): LimitationNote[] =>
  RULES.filter((rule) => limitations.includes(rule.label))
    .map((rule) => ({
      limitation: rule.label,
      exercises: exercisesOf(plan).filter(rule.avoid).map((e) => e.name as string),
    }))
    .filter((note) => note.exercises.length > 0);

/** A plan with more than this share of unsuitable exercises is left out of the list. */
export const MAX_UNSUITABLE_SHARE = 1 / 3;

/**
 * The plans for someone with these limitations, most suitable first, each with its notes. Plans
 * that are largely unsuitable are left out, except ones already started (`keepIds`). When none
 * is suitable, the list is only reordered: an empty Exercise tab helps nobody.
 */
export const plansForLimitations = <T extends PlanLike & { id: string }>(
  plans: T[],
  limitations: string[],
  keepIds: string[] = [],
): (T & { limitationNotes?: LimitationNote[] })[] => {
  if (!limitations.length) return plans;
  const ranked = plans.map((plan, index) => {
    const notes = limitationNotes(plan, limitations);
    const unsuitable = new Set(notes.flatMap((note) => note.exercises)).size;
    const share = unsuitable / Math.max(1, exercisesOf(plan).length);
    return { plan: { ...plan, limitationNotes: notes }, share, index };
  });
  const suits = (entry: (typeof ranked)[number]) => entry.share <= MAX_UNSUITABLE_SHARE;
  const shown = ranked.some(suits) ? ranked.filter((entry) => suits(entry) || keepIds.includes(entry.plan.id)) : ranked;
  return shown.sort((a, b) => a.share - b.share || a.index - b.index).map((entry) => entry.plan);
};
