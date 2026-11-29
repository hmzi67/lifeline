import { planDayOn } from '../src/utils/exercisePlanDays';

const row = (id: string, dayOfWeek: string) => ({ id, dayOfWeek });
const weeks = [
  { weekNumber: 2, exercisePlanSchedule: [row('d', 'Monday')] },
  { weekNumber: 1, exercisePlanSchedule: [row('c', 'Wednesday'), row('a', 'Monday'), row('b', 'Monday')] },
];
const today = '2026-11-30';
const on = (done: Record<string, string>) => {
  const { rows, done: isDone } = planDayOn(weeks, new Map(Object.entries(done)), today);
  return [rows.map((r) => r.id).join(), isDone];
};
const before = '2026-11-28';

describe('planDayOn', () => {
  it('starts on day 1 whatever the weekday, and moves on day by day', () => {
    expect(on({})).toEqual(['a,b', false]);
    expect(on({ a: today })).toEqual(['a,b', false]);
    expect(on({ a: before, b: before })).toEqual(['c', false]);
    expect(on({ a: before, b: before, c: before })).toEqual(['d', false]);
  });

  it('stays on a day finished today until tomorrow', () => {
    expect(on({ a: before, b: today })).toEqual(['a,b', true]);
    expect(on({ a: before, b: before, c: before, d: today })).toEqual(['d', true]);
  });

  it('is empty once the plan is done', () => {
    expect(on({ a: before, b: before, c: before, d: before })).toEqual(['', false]);
  });
});
