import { prisma } from '../config/database.js';
import { toKg } from './bodyUnits.js';
import { userGoalKey } from './planGoals.js';
import { BodyAnswers, safeTarget, TargetMode } from './safeTarget.js';

const DAY_MS = 86400000;
/** The trend needs at least three weeks of weigh-ins... */
const MIN_SPAN_DAYS = 21;
/** ...with at least two a week on average (one reading a week is mostly noise). */
const MIN_WEIGH_INS_A_WEEK = 2;
/** Give each change two weeks to show before looking again. */
const MIN_DAYS_BETWEEN_CHANGES = 14;
export const ADJUSTMENT_STEP = 100;
export const MAX_ADJUSTMENT = 300;
/** How far back the weight trend is read. */
export const TREND_WINDOW_DAYS = 35;
/** Losing faster than this a week is too fast, whatever the plan says. */
const MAX_SAFE_LOSS_KG_A_WEEK = 1;
/** Keeping steady allows this much drift a week before the target moves. */
const MAINTAIN_DRIFT_KG_A_WEEK = 0.25;

export type WeighIn = { date: Date; kg: number };

/** Weight change a week from a least-squares line through the weigh-ins (kg; negative when losing). */
export const weeklyTrendKg = (weighIns: WeighIn[]): number | null => {
  if (weighIns.length < 2) return null;
  const start = weighIns[0].date.getTime();
  const xs = weighIns.map((w) => (w.date.getTime() - start) / DAY_MS);
  const ys = weighIns.map((w) => w.kg);
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let top = 0;
  let bottom = 0;
  xs.forEach((x, i) => {
    top += (x - meanX) * (ys[i] - meanY);
    bottom += (x - meanX) ** 2;
  });
  return bottom ? (top / bottom) * 7 : null;
};

const clampAdjustment = (kcal: number) => Math.max(-MAX_ADJUSTMENT, Math.min(MAX_ADJUSTMENT, kcal));

/**
 * The calorie adjustment to use after looking at the real weight trend: the current one, or one
 * step of 100 kcal from it (never past 300 either way).
 *
 * It only moves with at least 21 days of weigh-ins, two a week on average, and no sooner than
 * 14 days after the last change. Losing: under half the expected loss lowers the target; over
 * one and a half times it (or more than 1 kg a week) raises it. Gaining or building muscle: under
 * half the expected gain raises it; over one and a half times lowers it. Keeping steady: a drift
 * of more than 0.25 kg a week moves it against the drift.
 */
export const nextAdjustment = ({
  mode,
  expectedWeeklyKg,
  weighIns,
  current,
  lastChangedAt,
  now,
}: {
  mode: TargetMode;
  /** The pace the plan expects a week (negative when losing). */
  expectedWeeklyKg: number;
  weighIns: WeighIn[];
  current: number;
  lastChangedAt: Date | null | undefined;
  now: Date;
}): number => {
  const kept = clampAdjustment(Number.isFinite(current) ? current : 0);
  if (lastChangedAt && now.getTime() - lastChangedAt.getTime() < MIN_DAYS_BETWEEN_CHANGES * DAY_MS) return kept;

  const readings = weighIns
    .filter((w) => Number.isFinite(w.kg) && w.kg > 0 && w.date.getTime() <= now.getTime())
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  if (readings.length < 2) return kept;
  const spanDays = (readings[readings.length - 1].date.getTime() - readings[0].date.getTime()) / DAY_MS;
  if (spanDays < MIN_SPAN_DAYS) return kept;
  if (readings.length < (MIN_WEIGH_INS_A_WEEK * spanDays) / 7) return kept;

  const actual = weeklyTrendKg(readings);
  if (actual === null) return kept;

  let step = 0;
  if (mode === 'loss') {
    const expectedLoss = -expectedWeeklyKg;
    const actualLoss = -actual;
    if (expectedLoss > 0) {
      if (actualLoss > expectedLoss * 1.5 || actualLoss > MAX_SAFE_LOSS_KG_A_WEEK) step = ADJUSTMENT_STEP;
      else if (actualLoss < expectedLoss * 0.5) step = -ADJUSTMENT_STEP;
    }
  } else if (mode === 'gain' || mode === 'muscle') {
    if (expectedWeeklyKg > 0) {
      if (actual < expectedWeeklyKg * 0.5) step = ADJUSTMENT_STEP;
      else if (actual > expectedWeeklyKg * 1.5) step = -ADJUSTMENT_STEP;
    }
  } else if (Math.abs(actual) > MAINTAIN_DRIFT_KG_A_WEEK) {
    step = actual > 0 ? -ADJUSTMENT_STEP : ADJUSTMENT_STEP;
  }
  return clampAdjustment(kept + step);
};

/**
 * Whether a questionnaire save should clear the adjustment: it was made for one goal, so a new
 * goal (or a change of what the target is doing, like reaching the goal weight) starts again at 0.
 */
export const adjustmentNeedsReset = (
  saved: (BodyAnswers & { calorieAdjustedAt?: Date | null }) | null | undefined,
  changes: Record<string, unknown>,
  now = new Date(),
): boolean => {
  if (!saved || (!saved.calorieAdjustment && !saved.calorieAdjustedAt)) return false;
  if (typeof changes.goal === 'string' && userGoalKey(changes.goal) !== userGoalKey(saved.goal)) return true;
  const defined = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
  const before = safeTarget(saved, now, 0)?.mode;
  const after = safeTarget({ ...saved, ...defined } as BodyAnswers, now, 0)?.mode;
  return !!before && !!after && before !== after;
};

/** The answers a target is worked out from, plus the adjustment and when it last changed. */
const REVIEW_FIELDS = {
  id: true,
  goal: true,
  gender: true,
  dateOfBirth: true,
  height: true,
  heightUnit: true,
  weight: true,
  weightUnit: true,
  goalWeight: true,
  typicalDayType: true,
  calorieAdjustment: true,
  calorieAdjustedAt: true,
} as const;

/**
 * Looks at the user's weight trend of the last five weeks and saves a new calorie adjustment
 * when it calls for one. Returns the adjustment in use afterwards (null without answers).
 */
export const reviewTargetAdjustment = async (userId: string, now = new Date()): Promise<number | null> => {
  const questionnaire = await prisma.questionnaire.findFirst({ where: { userId }, select: REVIEW_FIELDS });
  if (!questionnaire) return null;
  const current = questionnaire.calorieAdjustment ?? 0;
  // The plan's own pace (without the adjustment) is what the trend is held against.
  const planned = safeTarget(questionnaire, now, 0);
  if (!planned) return current;

  const logs = await prisma.weightLog.findMany({
    where: { userId, date: { gte: new Date(now.getTime() - TREND_WINDOW_DAYS * DAY_MS) } },
    orderBy: { date: 'asc' },
    select: { date: true, weight: true, unit: true },
  });
  const weighIns = logs
    .map((log) => ({ date: log.date, kg: toKg(log.weight, log.unit) }))
    .filter((w): w is WeighIn => typeof w.kg === 'number');

  const next = nextAdjustment({
    mode: planned.mode,
    expectedWeeklyKg: planned.weeklyChangeKg,
    weighIns,
    current,
    lastChangedAt: questionnaire.calorieAdjustedAt,
    now,
  });
  if (next === current) return current;
  // A step further out that the safe limits would swallow (already at the lowest safe amount, say)
  // is not saved, so the stored amount never runs ahead of what the target can do. Steps back
  // towards 0 always are.
  const furtherOut = Math.abs(next) > Math.abs(current);
  if (furtherOut && safeTarget(questionnaire, now, next)?.calories === safeTarget(questionnaire, now, current)?.calories) return current;

  await prisma.questionnaire.update({
    where: { id: questionnaire.id },
    data: { calorieAdjustment: next, calorieAdjustedAt: now },
  });
  return next;
};

/** Runs the review after a weigh-in is saved; a failure never fails the save. */
export const reviewTargetAdjustmentSafely = async (userId: string, now = new Date()): Promise<void> => {
  try {
    await reviewTargetAdjustment(userId, now);
  } catch (error) {
    console.error('Review calorie adjustment error:', error);
  }
};
