export {};

import { menuDayFor, planLengthDays } from '../src/utils/planDays';

const menu = [3, 1, 2].map((dayNumber) => ({ dayNumber }));

it('repeats the menu until the plan ends', () => {
  expect([1, 2, 3, 4, 5, 7].map((day) => menuDayFor(menu, day)?.dayNumber)).toEqual([1, 2, 3, 1, 2, 1]);
  expect(menuDayFor(menu, 30, '30 days')?.dayNumber).toBe(3);
  expect(menuDayFor(menu, 31, '30 days')).toBeUndefined();
});

it('has no menu day before the start or for an empty plan', () => {
  expect(menuDayFor(menu, 0)).toBeUndefined();
  expect(menuDayFor([], 1)).toBeUndefined();
});

it("takes the plan's length from its duration, never shorter than the menu", () => {
  expect(planLengthDays('30 days', 7)).toBe(30);
  expect(planLengthDays(45, 7)).toBe(45);
  expect(planLengthDays('7 days', 14)).toBe(14);
  expect(planLengthDays(null, 7)).toBe(7);
});
