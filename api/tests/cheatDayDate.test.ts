import { cheatDayDate } from '../src/services/cheatDayEligibility';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

describe("a cheat day's date", () => {
  const now = new Date('2026-11-30T21:30:00Z');

  it('is the local day sent, within a day of today', () => {
    // 2:30 AM on 1 December in Pakistan is still 30 November in UTC.
    expect(cheatDayDate('2026-12-01', now)).toBe('2026-12-01');
    expect(cheatDayDate('2026-11-30', now)).toBe('2026-11-30');
    expect(cheatDayDate('2026-11-29', now)).toBe('2026-11-29');
  });

  it('refuses a made-up day far from today (it could earn extra cheat days)', () => {
    expect(cheatDayDate('2027-03-01', now)).toBeNull();
    expect(cheatDayDate('2026-11-23', now)).toBeNull();
  });

  it('refuses days that do not exist and anything that is not a date', () => {
    expect(cheatDayDate('2026-02-30', now)).toBeNull();
    expect(cheatDayDate('30-11-2026', now)).toBeNull();
    expect(cheatDayDate(undefined, now)).toBeNull();
    expect(cheatDayDate(20261130, now)).toBeNull();
  });
});
