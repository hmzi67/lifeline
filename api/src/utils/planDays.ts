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

/** The menu day that plan day `planDay` (1 = the first) uses, or undefined outside the plan. */
export const menuDayFor = <Day extends { dayNumber: number }>(days: Day[], planDay: number, duration?: unknown): Day | undefined => {
  if (!days.length || !Number.isFinite(planDay) || planDay < 1) return undefined;
  if (duration !== undefined && planDay > planLengthDays(duration, days.length)) return undefined;
  const menu = [...days].sort((a, b) => a.dayNumber - b.dayNumber);
  return menu[(Math.floor(planDay) - 1) % menu.length];
};
