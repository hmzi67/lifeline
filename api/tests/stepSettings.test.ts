export {};

// Daily step goal and walking reminders are account settings (app_settings, scope user:<id>).
const mockPrisma: any = {
  appSetting: { findMany: jest.fn(), upsert: jest.fn((args: unknown) => args) },
  $transaction: jest.fn(async (ops: unknown[]) => ops),
};

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const jwt = require('jsonwebtoken') as typeof import('jsonwebtoken');
const { config } = require('../src/config/index') as typeof import('../src/config/index');
const { getUserSettings, updateUserSettings, stepGoalOf } =
  require('../src/controllers/userController') as typeof import('../src/controllers/userController');

const createResponse = () => {
  const response: any = { statusCode: 200, body: null };
  response.status = jest.fn((code: number) => { response.statusCode = code; return response; });
  response.json = jest.fn((body: any) => { response.body = body; return response; });
  return response;
};

const authed = (body: unknown = {}) => ({
  headers: { authorization: `Bearer ${jwt.sign({ userId: 'user-1' }, config.jwt.secret)}` },
  body,
}) as any;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('step settings', () => {
  it('defaults to walking reminders on and a 7,000-step goal', async () => {
    mockPrisma.appSetting.findMany.mockResolvedValue([]);
    const res = createResponse();
    await getUserSettings(authed(), res);
    expect(res.body.data).toMatchObject({ walkReminderEnabled: true, dailyStepGoal: 7000 });
  });

  it('returns the stored values', async () => {
    mockPrisma.appSetting.findMany.mockResolvedValue([
      { key: 'walk_reminder_enabled', value: 'false' },
      { key: 'daily_step_goal', value: '10000' },
    ]);
    const res = createResponse();
    await getUserSettings(authed(), res);
    expect(res.body.data).toMatchObject({ walkReminderEnabled: false, dailyStepGoal: 10000 });
  });

  it('saves the goal and the switch', async () => {
    const res = createResponse();
    await updateUserSettings(authed({ dailyStepGoal: 8500, walkReminderEnabled: false }), res);
    expect(res.statusCode).toBe(200);
    const saved = mockPrisma.appSetting.upsert.mock.calls.map(([args]: any[]) => [args.create.key, args.create.value]);
    expect(saved).toEqual(expect.arrayContaining([
      ['walk_reminder_enabled', 'false'],
      ['daily_step_goal', '8500'],
    ]));
    expect(mockPrisma.appSetting.upsert.mock.calls[0][0].where.id).toMatch(/^user:user-1:/);
  });

  it.each([500, 30001, 7000.5, '7000', null])('refuses a goal of %p', async (goal) => {
    const res = createResponse();
    await updateUserSettings(authed({ dailyStepGoal: goal }), res);
    expect(res.statusCode).toBe(400);
    expect(mockPrisma.appSetting.upsert).not.toHaveBeenCalled();
  });

  it('the route keeps both fields (unknown keys are dropped before the controller)', () => {
    const { userSettingsBody } = require('../src/validators/accountSchemas') as typeof import('../src/validators/accountSchemas');
    expect(userSettingsBody.parse({ dailyStepGoal: 8000, walkReminderEnabled: true, other: 1 }))
      .toEqual({ dailyStepGoal: 8000, walkReminderEnabled: true });
  });

  it('falls back to the default for a broken stored goal', () => {
    expect(stepGoalOf(undefined)).toBe(7000);
    expect(stepGoalOf('abc')).toBe(7000);
    expect(stepGoalOf('50')).toBe(7000);
    expect(stepGoalOf('12000')).toBe(12000);
  });
});
