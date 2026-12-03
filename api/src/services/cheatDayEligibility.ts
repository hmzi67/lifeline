import { prisma } from '../config/database.js';
import { userSafeTarget } from '../utils/portionScale.js';
import { openPlanDay } from '../utils/planDays.js';
import { catchUpDietPlanDay } from './planDayCatchUp.js';
import { isValidTimeZone, localDateAndHour } from './missedActivityReminders.js';

/** Days in a row the diet plan must be followed to earn a cheat day, and the most often there is one. */
export const CHEAT_DAY_STREAK = 7;
/** A cheat day may go this far above the calories that keep the user's weight steady. */
export const CHEAT_DAY_ALLOWANCE = 0.25;
/** One cheat entry above this is a typing mistake, not a meal. */
export const MAX_CHEAT_ENTRY_KCAL = 5000;
/** Without onboarding answers or plan calories, the ceiling is worked out from this. */
const FALLBACK_STEADY_KCAL = 2000;

const DAY_MS = 86400000;
const keyOf = (date: Date) => date.toISOString().slice(0, 10);
const dayStart = (key: string) => new Date(`${key}T00:00:00Z`);
const addDays = (key: string, days: number) => keyOf(new Date(dayStart(key).getTime() + days * DAY_MS));

export type CheatDayEligibility = {
  eligible: boolean;
  /** Days in a row, up to yesterday, the plan was followed (a cheat day within its ceiling counts). */
  streakDays: number;
  required: number;
  hasActivePlan: boolean;
  /** Today already is the cheat day (something was logged as a cheat meal today). */
  isCheatDay: boolean;
  /** The most to eat on a cheat day: steady-weight calories plus 25%. */
  ceiling: number;
  /** Everything eaten today: plan meals, other food and cheat meals. */
  caloriesToday: number;
  /** The last cheat day before today, if any in the last weeks. */
  lastCheatDay: string | null;
  /** The earliest day the next cheat day can be, when it isn't today. */
  nextUnlockOn: string | null;
  /** Why it isn't today: the streak isn't long enough, the week's cheat day was used, or there's no plan. */
  lockedBecause: 'streak' | 'used_this_week' | 'no_plan' | null;
  /** Today is the plan's own free day (generated plans make every 7th plan day one). */
  planFreeDay: boolean;
};

/**
 * The user's local day a cheat meal or check is for: their YYYY-MM-DD when it is a real calendar
 * day within one day of today (UTC), else null. Time zones put a local day at most a day either
 * side of UTC's, so anything further is a made-up date (it could otherwise earn extra cheat days).
 */
export const cheatDayDate = (value: unknown, now = new Date()): string | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || keyOf(day) !== value) return null;
  const today = dayStart(keyOf(now)).getTime();
  return Math.abs(day.getTime() - today) <= DAY_MS ? value : null;
};

/** The cheat-day ceiling for a user whose weight stays steady on `steady` kcal a day. */
export const cheatDayCeiling = (steady: number | null | undefined): number =>
  Math.round(((steady && steady > 0 ? steady : FALLBACK_STEADY_KCAL) * (1 + CHEAT_DAY_ALLOWANCE)) / 10) * 10;

/** The time zone the user's phone last reported (saved with its push token), if any. */
export const userTimeZone = async (userId: string): Promise<string | null> => {
  const row = await prisma.appSetting.findUnique({ where: { id: `user:${userId}:timezone` }, select: { value: true } });
  return row?.value && isValidTimeZone(row.value) ? row.value : null;
};

/** `instant`'s calendar day in `timeZone`, or its UTC day when the zone is unknown. */
export const localDayOf = (instant: Date, timeZone: string | null | undefined): string =>
  timeZone ? localDateAndHour(instant, timeZone).date : keyOf(instant);

/**
 * The local day a cheat entry belongs to: its saved day, or (entries from builds that sent no day)
 * the day it was logged in the user's time zone. UTC put a meal eaten at 2 AM in Pakistan on the day before.
 */
export const cheatEntryDay = (entry: { date?: Date | null; loggedAt?: Date | null }, timeZone?: string | null): string | null =>
  entry.date ? keyOf(entry.date) : entry.loggedAt ? localDayOf(entry.loggedAt, timeZone) : null;

type Inputs = {
  today: string;
  planStartedOn: string | null;
  /** Days on which every meal of one menu day of the plan was logged. */
  followedDays: Set<string>;
  /** Calories eaten on each day that had cheat meals. */
  cheatDays: Map<string, number>;
  ceiling: number;
  /** Today is the plan's own weekly free day: no streak is needed, the once-a-week rule still holds. */
  planFreeDay?: boolean;
};

/**
 * The rule, without the database: a cheat day comes after CHEAT_DAY_STREAK days in a row of the
 * plan, at most once in any CHEAT_DAY_STREAK days. A cheat day kept within its ceiling counts as
 * a followed day, so six plan days and one cheat day make the next week; one over it breaks the
 * streak. Days before the plan started never count.
 */
export const cheatDayState = ({ today, planStartedOn, followedDays, cheatDays, ceiling, planFreeDay = false }: Inputs) => {
  const isCheatDay = cheatDays.has(today);
  const earlier = [...cheatDays.keys()].filter((day) => day < today).sort();
  const lastCheatDay = earlier.length ? earlier[earlier.length - 1] : null;

  let streakDays = 0;
  for (let back = 1; back <= CHEAT_DAY_STREAK; back += 1) {
    const day = addDays(today, -back);
    if (!planStartedOn || day < planStartedOn) break;
    const cheatKcal = cheatDays.get(day);
    const kept = cheatKcal !== undefined ? cheatKcal <= ceiling : followedDays.has(day);
    if (!kept) break;
    streakDays += 1;
  }

  const usedThisWeek = !!lastCheatDay && addDays(lastCheatDay, CHEAT_DAY_STREAK) > today;
  const eligible = isCheatDay || ((planFreeDay || streakDays >= CHEAT_DAY_STREAK) && !usedThisWeek);
  let nextUnlockOn: string | null = null;
  let lockedBecause: CheatDayEligibility['lockedBecause'] = null;
  if (!eligible) {
    lockedBecause = usedThisWeek ? 'used_this_week' : 'streak';
    const afterStreak = addDays(today, CHEAT_DAY_STREAK - streakDays);
    const afterWeek = lastCheatDay ? addDays(lastCheatDay, CHEAT_DAY_STREAK) : today;
    nextUnlockOn = afterStreak > afterWeek ? afterStreak : afterWeek;
  }
  return { eligible, streakDays, isCheatDay, lastCheatDay, nextUnlockOn, lockedBecause };
};

/**
 * Whether today (YYYY-MM-DD, the user's local day) can be a cheat day, with its ceiling and what
 * was eaten so far today.
 */
export const cheatDayEligibility = async (userId: string, today: string): Promise<CheatDayEligibility> => {
  await catchUpDietPlanDay(userId, today);
  const plan = await prisma.userActiveDietPlan.findFirst({
    where: { userId, endedAt: null },
    orderBy: { startedAt: 'desc' },
    select: { id: true, startedAt: true, currentDay: true, dayOpensOn: true, diet: { select: { calories: true, freeDayEvery: true } } },
  });
  const [target, timeZone] = await Promise.all([userSafeTarget(userId), userTimeZone(userId)]);
  const ceiling = cheatDayCeiling(target?.maintenance ?? plan?.diet.calories);

  const windowStart = dayStart(addDays(today, -2 * CHEAT_DAY_STREAK));
  const todayEnd = dayStart(addDays(today, 1));
  const [mealLogs, foodLogs, cheats] = await Promise.all([
    prisma.dietMealLog.findMany({
      where: { userId, date: { gte: windowStart, lt: todayEnd } },
      select: { date: true, calories: true, mealId: true, activePlanId: true, meal: { select: { dayId: true } } },
    }),
    prisma.foodLog.findMany({ where: { userId, date: { gte: windowStart, lt: todayEnd } }, select: { date: true, calories: true } }),
    prisma.cheatDay.findMany({
      where: { userId, OR: [{ date: { gte: windowStart, lt: todayEnd } }, { date: null, loggedAt: { gte: windowStart, lt: todayEnd } }] },
      select: { date: true, loggedAt: true, calories: true },
    }),
  ]);

  // A day was followed when every meal of one menu day of the active plan was logged on it (the
  // menu repeats, and the plan moves one menu day per date, so menu days and dates don't line up).
  const dayIds = [...new Set(mealLogs.filter((log) => log.activePlanId === plan?.id).map((log) => log.meal.dayId))];
  const mealsPerMenuDay = new Map(
    (await prisma.dietPlanMeal.groupBy({ by: ['dayId'], where: { dayId: { in: dayIds } }, _count: { _all: true } })).map((row) => [row.dayId, row._count._all]),
  );
  const loggedByDateAndMenuDay = new Map<string, Set<string>>();
  for (const log of mealLogs) {
    if (log.activePlanId !== plan?.id) continue;
    const key = `${keyOf(log.date)}|${log.meal.dayId}`;
    loggedByDateAndMenuDay.set(key, (loggedByDateAndMenuDay.get(key) ?? new Set()).add(log.mealId));
  }
  const followedDays = new Set<string>();
  for (const [key, meals] of loggedByDateAndMenuDay) {
    const [date, dayId] = key.split('|');
    if (meals.size >= (mealsPerMenuDay.get(dayId) ?? Infinity)) followedDays.add(date);
  }

  // Everything eaten on each day, for the cheat days' ceilings and today's total.
  const eatenOn = new Map<string, number>();
  const add = (day: string | null, kcal: number | null) => day && eatenOn.set(day, (eatenOn.get(day) ?? 0) + (kcal ?? 0));
  mealLogs.forEach((log) => add(keyOf(log.date), log.calories));
  foodLogs.forEach((log) => add(keyOf(log.date), log.calories));
  cheats.forEach((entry) => add(cheatEntryDay(entry, timeZone), entry.calories));
  const cheatDays = new Map<string, number>();
  for (const entry of cheats) {
    const day = cheatEntryDay(entry, timeZone);
    if (day) cheatDays.set(day, eatenOn.get(day) ?? 0);
  }

  if (!plan) {
    return {
      eligible: false, streakDays: 0, required: CHEAT_DAY_STREAK, hasActivePlan: false, isCheatDay: false, ceiling,
      caloriesToday: eatenOn.get(today) ?? 0, lastCheatDay: null, nextUnlockOn: null, lockedBecause: 'no_plan', planFreeDay: false,
    };
  }
  // The plan day the user is on today (it moves one per date) decides the plan's own free day.
  const every = plan.diet.freeDayEvery;
  const planDay = openPlanDay(plan, today, Number.MAX_SAFE_INTEGER);
  const planFreeDay = !!every && every > 0 && planDay > 0 && planDay % every === 0;
  const state = cheatDayState({ today, planStartedOn: keyOf(plan.startedAt), followedDays, cheatDays, ceiling, planFreeDay });
  return { ...state, required: CHEAT_DAY_STREAK, hasActivePlan: true, ceiling, caloriesToday: eatenOn.get(today) ?? 0, planFreeDay };
};
