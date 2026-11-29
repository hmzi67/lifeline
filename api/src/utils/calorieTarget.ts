import { BodyAnswers, safeTarget } from './safeTarget.js';

export type { BodyAnswers } from './safeTarget.js';

/**
 * Calories a day for this person and goal, or null when the answers are missing or implausible.
 * The rules (pace, safe minimum, who gets no deficit) are in `safeTarget`.
 */
export const dailyCalorieTarget = (body: BodyAnswers | null | undefined, now = new Date()): number | null => safeTarget(body, now)?.calories ?? null;
