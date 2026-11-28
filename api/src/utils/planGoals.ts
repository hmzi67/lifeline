/**
 * Goals an admin can give a diet or exercise plan. The keys are stored on the plan. A diet plan
 * is sent with its goal's label as `category`, and the app keeps a plan only if its text holds
 * the words it looks for for the user's goal, so each label must contain them: "Modify your Diet"
 * is looked for as "modify your diet", "Manage Stress" as "manage stress".
 */
export const PLAN_GOALS: Record<string, string> = {
  weight_loss: 'weight loss',
  weight_gain: 'weight gain',
  build_muscle: 'build muscle',
  modify_diet: 'modify your diet',
  manage_stress: 'manage stress',
  intermittent_fasting: 'intermittent fasting',
};

/**
 * Words in a plan's name that also list it under a goal other than its own, so "Weight Loss
 * Plan - Intermittent Fasting" (goal: intermittent fasting) shows for weight loss too. Narrower
 * than the app's search words: "high protein" alone does not make a plan a muscle plan.
 */
export const GOAL_NAME_WORDS: Record<string, string[]> = {
  weight_loss: ['weight loss', 'lose weight', 'fat loss'],
  weight_gain: ['weight gain', 'gain weight', 'bulking'],
  build_muscle: ['build muscle', 'muscle gain', 'muscle builder', 'muscle building'],
  modify_diet: ['modify diet', 'modify your diet'],
  manage_stress: ['stress'],
  intermittent_fasting: ['intermittent fasting'],
};

/** undefined: not sent; null: cleared; string: a known goal. Throws on an unknown goal. */
export const parsePlanGoal = (value: unknown): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value === 'string' && PLAN_GOALS[value]) return value;
  throw new Error(`goal must be one of: ${Object.keys(PLAN_GOALS).join(', ')}`);
};

/**
 * The plan goal for a user's onboarding answer. The app saves the title it shows ("Lose weight",
 * "Gain Weight", "Build Muscle", "Modify your Diet", "Manage Stress", "Intermittent Fasting");
 * older accounts hold keys like `weight_loss`, `muscle_gain`, `gain-weight` or `maintenance`.
 */
export const userGoalKey = (raw: string | null | undefined): string | null => {
  const goal = (raw || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!goal) return null;
  if (/loss|lose|slim|fat/.test(goal)) return 'weight_loss';
  if (/muscle|strength|hypertrophy/.test(goal)) return 'build_muscle';
  if (goal.includes('gain')) return 'weight_gain';
  if (goal.includes('stress')) return 'manage_stress';
  if (goal.includes('fast')) return 'intermittent_fasting';
  if (/diet|maintain|maintenance/.test(goal)) return 'modify_diet';
  return null;
};
