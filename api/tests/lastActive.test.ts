export {};

const mockPrisma: any = { user: { update: jest.fn(() => Promise.resolve({ id: 'u1' })) } };
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const { markActive, resetLastActive } = require('../src/utils/lastActive') as typeof import('../src/utils/lastActive');

beforeEach(() => {
  jest.clearAllMocks();
  resetLastActive();
});

it('saves the time once, then at most every 10 minutes per user', () => {
  const t0 = Date.UTC(2026, 11, 2, 10, 0);
  markActive('u1', t0);
  markActive('u1', t0 + 9 * 60_000);
  expect(mockPrisma.user.update).toHaveBeenCalledTimes(1);
  expect(mockPrisma.user.update.mock.calls[0][0]).toMatchObject({ where: { id: 'u1' }, data: { lastActiveAt: new Date(t0) } });

  markActive('u1', t0 + 10 * 60_000);
  markActive('u2', t0);
  expect(mockPrisma.user.update).toHaveBeenCalledTimes(3);
});

it('never throws, and tries again next time after a failed save', async () => {
  mockPrisma.user.update.mockImplementationOnce(() => Promise.reject(new Error('db down')));
  const t0 = Date.UTC(2026, 11, 2, 10, 0);
  expect(() => markActive('u1', t0)).not.toThrow();
  await new Promise((resolve) => setImmediate(resolve));
  markActive('u1', t0 + 1000);
  expect(mockPrisma.user.update).toHaveBeenCalledTimes(2);
});
