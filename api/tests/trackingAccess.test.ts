export {};
const mockPrisma: any = { user: { findUnique: jest.fn() } };
const mockLicense = jest.fn();
const mockFreeWeek = jest.fn();
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('../src/config/database', () => ({ prisma: mockPrisma }));
jest.mock('../src/services/subscriptionAccessService', () => ({
  findActiveLicense: (...a: unknown[]) => mockLicense(...a),
  findFreeWeek: (...a: unknown[]) => mockFreeWeek(...a),
}));
jest.mock('../src/utils/accessToken', () => ({
  verifyAccessToken: (t: string) => { if (t !== 'good') throw new Error('bad'); return { userId: 'u1' }; },
}));
import fs from 'node:fs';
import path from 'node:path';
const { default: trackingAccess, isTrackingWrite, TRACKING_PREFIXES } =
  require('../src/middleware/trackingAccess') as typeof import('../src/middleware/trackingAccess');

const run = async (method: string, url: string, authorization = 'Bearer good') => {
  const res: any = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await trackingAccess({ method, path: url, headers: { authorization } } as any, res, next);
  return { res, next };
};

beforeEach(() => {
  mockPrisma.user.findUnique.mockReset().mockResolvedValue({ email: 'a@b.c', role: { name: 'user' } });
  mockLicense.mockReset().mockResolvedValue(null);
  mockFreeWeek.mockReset().mockResolvedValue({ active: false });
});

describe('trackingAccess', () => {
  it('refuses tracking writes and the AI scan once there is no access', async () => {
    for (const url of ['/water-intake', '/food-scan', '/weight-logs', '/medications/x']) {
      const { res, next } = await run('POST', url);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'ACTIVE_SUBSCRIPTION_REQUIRED' }));
      expect(next).not.toHaveBeenCalled();
    }
  });
  it('lets VIP, the free week and admins through', async () => {
    mockLicense.mockResolvedValueOnce({});
    expect((await run('POST', '/water-intake')).next).toHaveBeenCalledWith();
    mockFreeWeek.mockResolvedValueOnce({ active: true });
    expect((await run('POST', '/water-intake')).next).toHaveBeenCalledWith();
    mockPrisma.user.findUnique.mockResolvedValueOnce({ email: 'a@b.c', role: { name: 'admin' } });
    expect((await run('POST', '/challenges')).next).toHaveBeenCalledWith();
  });
  it('never blocks reading, paying, reporting, account and payment routes', () => {
    expect(isTrackingWrite('GET', '/water-intake')).toBe(false);
    for (const url of ['/challenges/c1/checkout', '/challenges/c1/checkout/confirm', '/challenges/c1/report', '/challenges/apple-purchases',
      '/payments/subscriptions', '/iap/sync', '/user/profile/u1', '/questionnaire/weight', '/auth/login', '/subscription/free-week']) {
      expect(isTrackingWrite('POST', url)).toBe(false);
    }
    expect(isTrackingWrite('POST', '/challenges/c1/join')).toBe(true);
  });
  it('leaves missing or bad tokens to authenticate', async () => {
    expect((await run('POST', '/water-intake', 'Bearer bad')).next).toHaveBeenCalledWith();
    expect((await run('POST', '/water-intake', '')).next).toHaveBeenCalledWith();
  });
  it('covers the same routes as the app (checked when the app repo is around)', () => {
    const file = path.join(__dirname, '../../../services/accessGate.ts');
    if (!fs.existsSync(file)) return;
    const app = fs.readFileSync(file, 'utf8');
    const start = app.indexOf('TRACKING_PREFIXES = [');
    const list = app.slice(start, app.indexOf('];', start));
    expect((list.match(/'\/[a-z-]+'/g) ?? []).map((s) => s.slice(1, -1)).sort()).toEqual([...TRACKING_PREFIXES].sort());
  });
});
