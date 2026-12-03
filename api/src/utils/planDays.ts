/**
 * A diet plan's menu (its days, in day-number order) repeats until the plan's length is reached:
 * a 30-day plan with a 7-day menu eats menu day 1 again on day 8. The app follows the same rule
 * (utils/planDays.ts in the app).
 */

/** The plan's length in days: its duration ("30 days" or 30), never shorter than the menu. */
export const planLengthDays = (duration: unknown, menuDays: number): number => {
  const stated = typeof duration === 'number' ? duration : Number.parseInt(String(duration ?? ''), 10);
  return Math.max(menuDays, Number.isFinite(stated) && stated > 0 ? Math.floor(stated) : 0);
};

/** The menu's days that have meals (days loaded without their meals all count). */
export const filledDays = <Day extends { dietPlanMeals?: unknown[] }>(days: Day[]): Day[] =>
  days.filter((day) => !day.dietPlanMeals || day.dietPlanMeals.length > 0);

/** The menu day that plan day `planDay` (1 = the first) uses, or undefined outside the plan. */
export const menuDayFor = <Day extends { dayNumber: number; dietPlanMeals?: unknown[] }>(allDays: Day[], planDay: number, duration?: unknown): Day | undefined => {
  // A day without meals could never be finished, so it isn't part of the menu.
  const days = filledDays(allDays);
  if (!days.length || !Number.isFinite(planDay) || planDay < 1) return undefined;
  if (duration !== undefined && planDay > planLengthDays(duration, days.length)) return undefined;
  const menu = [...days].sort((a, b) => a.dayNumber - b.dayNumber);
  return menu[(Math.floor(planDay) - 1) % menu.length];
};

const DAY_MS = 86_400_000;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD of a date-only column (stored as UTC midnight). */
export const dayKeyOf = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * The user's local day: the one the app sent when it is today somewhere on Earth (so a wrong
 * phone clock can't skip ahead), otherwise the server's.
 */
export const localDayKey = (sent: unknown, now = new Date()): string => {
  if (typeof sent === 'string' && DAY_KEY.test(sent)) {
    const day = Date.parse(`${sent}T00:00:00Z`);
    if (day <= now.getTime() + 14 * 3_600_000 && day + DAY_MS > now.getTime() - 12 * 3_600_000) return sent;
  }
  return dayKeyOf(now);
};

/** The date (as stored) the day after `dayKey`. */
export const dayAfter = (dayKey: string): Date => new Date(Date.parse(`${dayKey}T00:00:00Z`) + DAY_MS);

/**
 * The plan day the calendar gives `dayKey`: day 1 on the date the plan started, day 2 the next date,
 * and so on, whether or not meals were logged. One past `length` once the plan's last day is over.
 */
export const calendarPlanDay = (startedOn: string, dayKey: string, length: number): number => {
  const days = Math.floor((Date.parse(`${dayKey}T00:00:00Z`) - Date.parse(`${startedOn}T00:00:00Z`)) / DAY_MS);
  if (!Number.isFinite(days)) return 1;
  return Math.min(Math.max(1, days + 1), Math.max(1, length + 1));
};

/**
 * The days before `beforeDay` whose meals were all logged on that day's date (day N falls on the
 * Nth date from `startedOn`). Days the user skipped aren't in it, so the plan screen doesn't tick them.
 */
export const finishedPlanDays = <Day extends { dayNumber: number; dietPlanMeals?: { id: string }[] }>(
  days: Day[],
  startedOn: string,
  beforeDay: number,
  logs: { mealId: string; date: Date }[],
  duration?: unknown,
): number[] => {
  const loggedOn = new Map<string, Set<string>>();
  logs.forEach((log) => {
    const key = dayKeyOf(log.date);
    if (!loggedOn.has(key)) loggedOn.set(key, new Set());
    loggedOn.get(key)!.add(log.mealId);
  });
  const start = Date.parse(`${startedOn}T00:00:00Z`);
  const finished: number[] = [];
  for (let planDay = 1; planDay < beforeDay; planDay++) {
    const meals = menuDayFor(days, planDay, duration)?.dietPlanMeals ?? [];
    const logged = loggedOn.get(dayKeyOf(new Date(start + (planDay - 1) * DAY_MS)));
    if (meals.length && logged && meals.every((meal) => logged.has(meal.id))) finished.push(planDay);
  }
  return finished;
};

/**
 * The plan day a user is on at `dayKey`. A plan moves one day per calendar date: after a day is
 * finished the next one waits for the following date, and until then the finished day shows.
 */
export const openPlanDay = (plan: { currentDay: number; dayOpensOn: Date | null }, dayKey: string, length: number): number =>
  plan.dayOpensOn && plan.currentDay > 1 && plan.currentDay <= length && dayKeyOf(plan.dayOpensOn) > dayKey
    ? plan.currentDay - 1
    : plan.currentDay;
