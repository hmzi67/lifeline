export {};

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => ({})) }));

const { minutesSlept } = require('../src/controllers/sleepLogController') as typeof import('../src/controllers/sleepLogController');

describe('sleep length', () => {
  it('counts overnight sleep past midnight', () => {
    expect(minutesSlept('23:00', '07:00')).toBe(480);
    expect(minutesSlept('00:30', '06:00')).toBe(330);
  });

  it('handles same-day naps and seconds in the time', () => {
    expect(minutesSlept('13:15', '14:00:00')).toBe(45);
  });
});

describe('a night that can be saved', () => {
  const { sleepTimesProblem } = require('../src/controllers/sleepLogController') as typeof import('../src/controllers/sleepLogController');

  it('accepts ordinary nights and naps', () => {
    expect(sleepTimesProblem('23:00', '07:00')).toBeNull();
    expect(sleepTimesProblem('13:15', '14:00:00')).toBeNull();
    expect(sleepTimesProblem('15:00', '07:00')).toBeNull();
  });

  it('refuses times that are not on a clock', () => {
    expect(sleepTimesProblem('25:00', '07:00')).toBe('Invalid time format. Use HH:mm');
    expect(sleepTimesProblem('7:99', '08:00')).toBe('Invalid time format. Use HH:mm');
    expect(sleepTimesProblem('bedtime', '07:00')).toBe('Invalid time format. Use HH:mm');
  });

  it('refuses the same time twice and nights over 16 hours', () => {
    expect(sleepTimesProblem('07:00', '07:00')).toBe('Bed time and wake time are the same.');
    // Bed 8 AM, wake 7 AM used to save as a 23-hour night.
    expect(sleepTimesProblem('08:00', '07:00')).toBe('That would be 23 hours of sleep. Bed time and wake time may be the wrong way round.');
  });
});
