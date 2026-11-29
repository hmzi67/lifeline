/** Same order as the app's utils/exercisePlanDays: week by week, Monday to Sunday. */
const WEEKDAY_ORDER = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

type Row = { id: string; dayOfWeek: string };
type Week<T extends Row> = { weekNumber: number; exercisePlanSchedule: T[] };

const rank = (day: string) => {
  const index = WEEKDAY_ORDER.indexOf(day);
  return index === -1 ? 99 : index;
};

/**
 * The plan day on `today` (YYYY-MM-DD): the first one with a workout not yet finished; no rows once
 * all are done. One day per calendar date: a day finished today stays (`done`) until tomorrow.
 * `finishedOn`: schedule row id -> the local day it was first finished.
 */
export const planDayOn = <T extends Row>(weeks: Week<T>[], finishedOn: Map<string, string>, today: string): { rows: T[]; done: boolean } => {
  let finishedToday: T[] | null = null;
  for (const week of [...weeks].sort((a, b) => a.weekNumber - b.weekNumber)) {
    const byDay = new Map<string, T[]>();
    for (const row of week.exercisePlanSchedule) {
      const day = row.dayOfWeek.toLowerCase();
      byDay.set(day, [...(byDay.get(day) ?? []), row]);
    }
    for (const day of [...byDay.keys()].sort((a, b) => rank(a) - rank(b))) {
      const rows = byDay.get(day)!;
      if (rows.some((row) => !finishedOn.has(row.id))) {
        return finishedToday ? { rows: finishedToday, done: true } : { rows, done: false };
      }
      // A day is finished with its last workout.
      if (rows.map((row) => finishedOn.get(row.id)!).sort().at(-1) === today) finishedToday = rows;
    }
  }
  return finishedToday ? { rows: finishedToday, done: true } : { rows: [], done: false };
};
