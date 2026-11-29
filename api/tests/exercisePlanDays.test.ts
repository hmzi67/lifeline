import { currentPlanDayRows } from '../src/utils/exercisePlanDays';

const row = (id: string, dayOfWeek: string) => ({ id, dayOfWeek });
const weeks = [
  { weekNumber: 2, exercisePlanSchedule: [row('d', 'Monday')] },
  { weekNumber: 1, exercisePlanSchedule: [row('c', 'Wednesday'), row('a', 'Monday'), row('b', 'Monday')] },
];
const ids = (done: string[]) => currentPlanDayRows(weeks, new Set(done)).map((r) => r.id);

describe('currentPlanDayRows', () => {
  it('starts on day 1 whatever the weekday, and moves on day by day', () => {
    expect(ids([])).toEqual(['a', 'b']);
    expect(ids(['a'])).toEqual(['a', 'b']);
    expect(ids(['a', 'b'])).toEqual(['c']);
    expect(ids(['a', 'b', 'c'])).toEqual(['d']);
  });
  it('is empty once the plan is done', () => {
    expect(ids(['a', 'b', 'c', 'd'])).toEqual([]);
  });
});
