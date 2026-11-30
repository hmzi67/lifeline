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
const longAgo = '2026-11-20';

describe('planDayOn', () => {
  it('starts on day 1 whatever the weekday, and moves on day by day', () => {
    expect(on({})).toEqual(['a,b', false]);
    expect(on({ a: today })).toEqual(['a,b', false]);
    expect(on({ a: before, b: before })).toEqual(['c', false]);
    // Wednesday to next Monday: five days' rest (see below).
    expect(on({ a: longAgo, b: longAgo, c: longAgo })).toEqual(['d', false]);
  });

  it('stays on a day finished today until tomorrow', () => {
    expect(on({ a: before, b: today })).toEqual(['a,b', true]);
    expect(on({ a: longAgo, b: longAgo, c: longAgo, d: today })).toEqual(['d', true]);
  });

  it('is empty once the plan is done', () => {
    expect(on({ a: before, b: before, c: before, d: before })).toEqual(['', false]);
  });
});

describe('planDayOn rest days', () => {
  const { addDays, restGap } = require('../src/utils/exercisePlanDays') as typeof import('../src/utils/exercisePlanDays');
  // Monday, Wednesday and Friday, over two weeks.
  const mwf = [1, 2].map((weekNumber) => ({
    weekNumber,
    exercisePlanSchedule: ['Monday', 'Wednesday', 'Friday'].map((d) => row(`w${weekNumber}-${d.toLowerCase()}`, d)),
  }));
  const dayOn = (done: Record<string, string>, date: string) => {
    const result = planDayOn(mwf, new Map(Object.entries(done)), date);
    return [result.rows.map((r) => r.id).join(), result.done, !!result.restDay];
  };

  it('works out the gap from the plan weekdays', () => {
    expect(restGap({ weekNumber: 1, weekday: 'monday' }, { weekNumber: 1, weekday: 'wednesday' })).toBe(2);
    expect(restGap({ weekNumber: 1, weekday: 'friday' }, { weekNumber: 2, weekday: 'monday' })).toBe(3);
    expect(restGap({ weekNumber: 1, weekday: 'monday' }, { weekNumber: 1, weekday: 'tuesday' })).toBe(1);
    // Same weekday next week: a week; unknown weekdays and odd orders: at least a day.
    expect(restGap({ weekNumber: 1, weekday: 'monday' }, { weekNumber: 2, weekday: 'monday' })).toBe(7);
    expect(restGap({ weekNumber: 1, weekday: 'monday' }, { weekNumber: 5, weekday: 'monday' })).toBe(7);
    expect(restGap({ weekNumber: 1, weekday: 'day 1' }, { weekNumber: 1, weekday: 'day 2' })).toBe(1);
    expect(addDays('2026-11-30', 2)).toBe('2026-12-02');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('rests between Monday and Wednesday workouts, whenever Monday was done', () => {
    // Monday's workout done on a Tuesday (the 1st): Wednesday's opens on the 3rd.
    expect(dayOn({ 'w1-monday': '2026-12-01' }, '2026-12-01')).toEqual(['w1-monday', true, false]);
    expect(dayOn({ 'w1-monday': '2026-12-01' }, '2026-12-02')).toEqual(['', false, true]);
    expect(dayOn({ 'w1-monday': '2026-12-01' }, '2026-12-03')).toEqual(['w1-wednesday', false, false]);
    // Late is fine: it stays open.
    expect(dayOn({ 'w1-monday': '2026-12-01' }, '2026-12-10')).toEqual(['w1-wednesday', false, false]);
  });

  it('rests two days between Friday and next Monday', () => {
    const done = { 'w1-monday': '2026-11-23', 'w1-wednesday': '2026-11-25', 'w1-friday': '2026-11-27' };
    expect(dayOn(done, '2026-11-28')).toEqual(['', false, true]);
    expect(dayOn(done, '2026-11-29')).toEqual(['', false, true]);
    expect(dayOn(done, '2026-11-30')).toEqual(['w2-monday', false, false]);
  });

  it('has no rest before day 1 or after the last day', () => {
    expect(dayOn({}, '2026-11-30')).toEqual(['w1-monday', false, false]);
    const all = Object.fromEntries(mwf.flatMap((w) => w.exercisePlanSchedule.map((r) => [r.id, '2026-11-01'])));
    expect(dayOn(all, '2026-11-30')).toEqual(['', false, false]);
  });

  it('keeps back-to-back days back to back', () => {
    const daily = [{ weekNumber: 1, exercisePlanSchedule: [row('m', 'Monday'), row('t', 'Tuesday')] }];
    expect(planDayOn(daily, new Map([['m', '2026-11-29']]), '2026-11-30').rows.map((r) => r.id)).toEqual(['t']);
  });
});
