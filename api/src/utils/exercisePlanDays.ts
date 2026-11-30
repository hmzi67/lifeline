/** Same order as the app's utils/exercisePlanDays: week by week, Monday to Sunday. */
const WEEKDAY_ORDER = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

type Row = { id: string; dayOfWeek: string };
type Week<T extends Row> = { weekNumber: number; exercisePlanSchedule: T[] };
type PlanDay<T> = { weekNumber: number; weekday: string; rows: T[] };

const rank = (day: string) => {
  const index = WEEKDAY_ORDER.indexOf(day);
  return index === -1 ? 99 : index;
};

/**
 * Days of rest the plan puts between two of its days: the weekday gap in its schedule (Monday to
 * Wednesday: 2; Friday to next Monday: 3), at least 1 and at most a week. 1 when a weekday isn't
 * one we know. Kept in step with the app's restGap.
 */
export const restGap = (from: { weekNumber: number; weekday: string }, to: { weekNumber: number; weekday: string }): number => {
  const a = rank(from.weekday);
  const b = rank(to.weekday);
  if (a === 99 || b === 99) return 1;
  const gap = b - a + 7 * (Number(to.weekNumber) - Number(from.weekNumber));
  return Math.min(7, Math.max(1, gap));
};

/** `dateKey` (YYYY-MM-DD) plus `days` days. */
export const addDays = (dateKey: string, days: number): string => {
  const [year, month, date] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
};

const isDateKey = (value: string | undefined): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** The plan's days in order: week by week, Monday to Sunday, each with its rows. */
const daysOf = <T extends Row>(weeks: Week<T>[]): PlanDay<T>[] => {
  const days: PlanDay<T>[] = [];
  for (const week of [...weeks].sort((a, b) => a.weekNumber - b.weekNumber)) {
    const byDay = new Map<string, T[]>();
    for (const row of week.exercisePlanSchedule) {
      const day = row.dayOfWeek.toLowerCase();
      byDay.set(day, [...(byDay.get(day) ?? []), row]);
    }
    for (const day of [...byDay.keys()].sort((a, b) => rank(a) - rank(b))) {
      days.push({ weekNumber: week.weekNumber, weekday: day, rows: byDay.get(day)! });
    }
  }
  return days;
};

/**
 * The plan day on `today` (YYYY-MM-DD): the first one with a workout not yet finished; no rows once
 * all are done. One day per calendar date: a day finished today stays (`done`) until tomorrow.
 * Rest days: the next day opens no earlier than the date the day before it was finished plus the
 * weekday gap between them in the plan (Mon/Wed/Fri: a Monday workout finished on the 1st opens
 * Wednesday's on the 3rd); until then there are no rows and `restDay` is set.
 * `finishedOn`: schedule row id -> the local day it was first finished.
 */
export const planDayOn = <T extends Row>(
  weeks: Week<T>[],
  finishedOn: Map<string, string>,
  today: string,
): { rows: T[]; done: boolean; restDay?: true } => {
  const days = daysOf(weeks);
  // A day is finished with its last workout.
  const finishedDate = (day: PlanDay<T>) => day.rows.map((row) => finishedOn.get(row.id)!).sort().at(-1);
  let finishedToday: T[] | null = null;
  for (const [index, day] of days.entries()) {
    if (day.rows.some((row) => !finishedOn.has(row.id))) {
      if (finishedToday) return { rows: finishedToday, done: true };
      const before = days[index - 1];
      const finished = before && finishedDate(before);
      if (before && isDateKey(finished) && today < addDays(finished, restGap(before, day))) {
        return { rows: [], done: false, restDay: true };
      }
      return { rows: day.rows, done: false };
    }
    if (finishedDate(day) === today) finishedToday = day.rows;
  }
  return finishedToday ? { rows: finishedToday, done: true } : { rows: [], done: false };
};
