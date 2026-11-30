/**
 * Matching exercise plans to how fit the user said they are in onboarding ("Beginner", "Novice",
 * "Somewhat Athletic", "Athletic", "Very Athletic"). Plans have a level of beginner,
 * intermediate or advanced.
 */
const RANK: Record<string, number> = { beginner: 0, intermediate: 1, advanced: 2 };

/** The plan level that suits a user's answer, or null when it isn't one we know. */
export const userLevelKey = (fitnessLevel: string | null | undefined): keyof typeof RANK | null => {
  const answer = (fitnessLevel ?? '').trim().toLowerCase();
  if (/very athletic|^athletic/.test(answer)) return 'advanced';
  if (/somewhat/.test(answer)) return 'intermediate';
  if (/beginner|novice/.test(answer)) return 'beginner';
  return null;
};

/**
 * How many levels a plan is from the user's: 0 at their level, up to 2 (beginner vs advanced).
 * A plan without a known level counts as one away; 0 for everything when the user's level is unknown.
 */
export const levelDistance = (planLevel: string | null | undefined, fitnessLevel: string | null | undefined): number => {
  const level = userLevelKey(fitnessLevel);
  if (!level) return 0;
  const rank = RANK[(planLevel ?? '').trim().toLowerCase()];
  return rank === undefined ? 1 : Math.abs(rank - RANK[level]);
};

/**
 * Plans at the user's level first, then one level away, then two: a beginner sees advanced plans
 * last, never first. Plans without a level sit with the one-level-away ones. The order is
 * otherwise kept.
 */
export const byFitnessLevel = <Plan extends { level?: string | null }>(plans: Plan[], fitnessLevel: string | null | undefined): Plan[] => {
  if (!userLevelKey(fitnessLevel)) return plans;
  return plans
    .map((plan, index) => ({ plan, index, distance: levelDistance(plan.level, fitnessLevel) }))
    .sort((a, b) => a.distance - b.distance || a.index - b.index)
    .map((entry) => entry.plan);
};
