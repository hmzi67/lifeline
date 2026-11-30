import { cheatDayCeiling, cheatDayState, cheatEntryDay } from '../src/services/cheatDayEligibility';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

const days = (from: string, count: number) =>
  Array.from({ length: count }, (_, i) => new Date(new Date(`${from}T00:00:00Z`).getTime() + i * 86400000).toISOString().slice(0, 10));
const state = (over: Partial<Parameters<typeof cheatDayState>[0]> = {}) =>
  cheatDayState({ today: '2026-11-30', planStartedOn: '2026-11-01', followedDays: new Set(), cheatDays: new Map(), ceiling: 2260, ...over });

describe('the cheat-day ceiling', () => {
  it('is the calories that keep the weight steady plus 25%', () => {
    // Demo Person: steady at 1810 kcal.
    expect(cheatDayCeiling(1810)).toBe(2260);
    expect(cheatDayCeiling(2600)).toBe(3250);
    expect(cheatDayCeiling(null)).toBe(2500);
  });
});

describe('when a cheat day unlocks', () => {
  it('after 7 days in a row of the plan', () => {
    expect(state({ followedDays: new Set(days('2026-11-23', 7)) })).toMatchObject({ eligible: true, streakDays: 7, lockedBecause: null });
  });

  it('not before, and says when it can be', () => {
    expect(state({ followedDays: new Set(days('2026-11-26', 4)) })).toMatchObject({ eligible: false, streakDays: 4, lockedBecause: 'streak', nextUnlockOn: '2026-12-03' });
    // A missed day yesterday restarts the count.
    expect(state({ followedDays: new Set(days('2026-11-22', 7)) }).streakDays).toBe(0);
  });

  it('counts no day from before the plan started', () => {
    expect(state({ planStartedOn: '2026-11-27', followedDays: new Set(days('2026-11-20', 10)) }).streakDays).toBe(3);
  });

  it('once a week: six plan days and a cheat day within its ceiling make the next one', () => {
    // Cheat day on the 23rd (2000 kcal, under 2260), then the plan for six days.
    const week = state({ cheatDays: new Map([['2026-11-23', 2000]]), followedDays: new Set(days('2026-11-24', 6)) });
    expect(week).toMatchObject({ eligible: true, streakDays: 7, lastCheatDay: '2026-11-23' });
  });

  it('not twice in the same week, and says when the next one is', () => {
    const tooSoon = state({ cheatDays: new Map([['2026-11-27', 2000]]), followedDays: new Set([...days('2026-11-20', 7), ...days('2026-11-28', 2)]) });
    expect(tooSoon).toMatchObject({ eligible: false, lockedBecause: 'used_this_week', nextUnlockOn: '2026-12-04' });
  });

  it('a cheat day over its ceiling breaks the streak', () => {
    const over = state({ cheatDays: new Map([['2026-11-23', 4200]]), followedDays: new Set(days('2026-11-24', 6)) });
    expect(over).toMatchObject({ eligible: false, streakDays: 6 });
  });

  it("opens on the plan's own weekly free day without a streak, still once a week", () => {
    expect(state({ planFreeDay: true })).toMatchObject({ eligible: true, streakDays: 0 });
    expect(state({ planFreeDay: true, cheatDays: new Map([['2026-11-27', 2000]]) })).toMatchObject({ eligible: false, lockedBecause: 'used_this_week' });
  });

  it('stays open all of the cheat day once it has started', () => {
    expect(state({ cheatDays: new Map([['2026-11-30', 900]]) })).toMatchObject({ eligible: true, isCheatDay: true });
  });
});

describe('the day a cheat entry belongs to', () => {
  it('is its saved local day, or for older entries the day it was logged', () => {
    expect(cheatEntryDay({ date: new Date('2026-11-30T00:00:00Z'), loggedAt: new Date('2026-11-29T21:30:00Z') })).toBe('2026-11-30');
    expect(cheatEntryDay({ date: null, loggedAt: new Date('2026-11-29T21:30:00Z') })).toBe('2026-11-29');
  });
});
