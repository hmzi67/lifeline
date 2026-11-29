/** Same order as the app's utils/exercisePlanDays: week by week, Monday to Sunday. */
const WEEKDAY_ORDER = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

type Row = { id: string; dayOfWeek: string };
type Week<T extends Row> = { weekNumber: number; exercisePlanSchedule: T[] };

const rank = (day: string) => {
  const index = WEEKDAY_ORDER.indexOf(day);
  return index === -1 ? 99 : index;
};

/** The rows of the plan's current day: the first one with a workout not yet finished; empty once all are done. */
export const currentPlanDayRows = <T extends Row>(weeks: Week<T>[], finished: Set<string>): T[] => {
  for (const week of [...weeks].sort((a, b) => a.weekNumber - b.weekNumber)) {
    const byDay = new Map<string, T[]>();
    for (const row of week.exercisePlanSchedule) {
      const day = row.dayOfWeek.toLowerCase();
      byDay.set(day, [...(byDay.get(day) ?? []), row]);
    }
    for (const day of [...byDay.keys()].sort((a, b) => rank(a) - rank(b))) {
      const rows = byDay.get(day)!;
      if (rows.some((row) => !finished.has(row.id))) return rows;
    }
  }
  return [];
};
