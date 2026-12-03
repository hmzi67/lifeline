export {};

const mockPrisma: any = {
  challenge: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
  userChallenge: { findMany: jest.fn() },
  user: { findUnique: jest.fn() },
};

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const mockVerifyAccessToken = jest.fn();
jest.mock('../src/utils/accessToken', () => ({
  verifyAccessToken: (...args: unknown[]) => mockVerifyAccessToken(...args),
}));

const { challengePhase, isChallengeVisible, openOrJoinedChallengeWhere, visibleChallengeWhere } =
  require('../src/services/challengeTimeline') as typeof import('../src/services/challengeTimeline');
const { createChallenge, getAllChallenges, getChallengeById, updateChallenge } =
  require('../src/controllers/challengeController') as typeof import('../src/controllers/challengeController');

const createResponse = () => {
  const response: any = { statusCode: 200, body: null };
  response.status = jest.fn((code: number) => { response.statusCode = code; return response; });
  response.json = jest.fn((body: any) => { response.body = body; return response; });
  return response;
};

const CHALLENGE_ID = 'ckchallenge0000000000000001';

const storedChallenge = (data: Record<string, unknown> = {}) => ({
  id: CHALLENGE_ID,
  name: 'Run',
  status: 'ACTIVE',
  approvalStatus: 'APPROVED',
  createdAt: new Date(),
  scheduledAt: null,
  startDate: null,
  endDate: null,
  durationDays: null,
  dailyFee: null,
  entryFee: null,
  challengeFees: [],
  challengeExercises: [],
  challengeDiets: [],
  _count: { userChallenges: 0 },
  userChallenges: [],
  submittedBy: null,
  ...data,
});

// A signed-in viewer: `role` 'admin' or a regular user.
const signIn = (role: 'admin' | 'user', userId = 'user-1') => {
  mockVerifyAccessToken.mockReturnValue({ userId });
  mockPrisma.user.findUnique.mockResolvedValue({ role: { name: role } });
  return { authorization: 'Bearer token' };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockPrisma.challenge.findMany.mockResolvedValue([]);
  mockPrisma.challenge.count.mockResolvedValue(0);
  mockPrisma.challenge.findFirst.mockResolvedValue(null);
  mockPrisma.userChallenge.findMany.mockResolvedValue([]);
  mockPrisma.challenge.create.mockImplementation(async ({ data }: any) => storedChallenge(data));
  mockPrisma.challenge.update.mockImplementation(async ({ data }: any) => storedChallenge(data));
});

describe('challenge status case', () => {
  it('stores the status in capitals on create', async () => {
    const res = createResponse();
    await createChallenge({ body: { name: 'Run', description: 'Run daily', status: 'active' } } as any, res);
    expect(res.statusCode).toBe(201);
    expect(mockPrisma.challenge.create.mock.calls[0][0].data.status).toBe('ACTIVE');
  });

  it('stores the status in capitals on update', async () => {
    mockPrisma.challenge.findUnique.mockResolvedValue(storedChallenge());
    const res = createResponse();
    await updateChallenge({ params: { id: CHALLENGE_ID }, body: { status: ' Completed ' } } as any, res);
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.challenge.update.mock.calls[0][0].data.status).toBe('COMPLETED');
  });

  it('still refuses an unknown status', async () => {
    const res = createResponse();
    await createChallenge({ body: { name: 'Run', description: 'Run daily', status: 'paused' } } as any, res);
    expect(res.statusCode).toBe(400);
    expect(mockPrisma.challenge.create).not.toHaveBeenCalled();
  });

  it('ends a challenge saved with a length but no end date once its last day is over', () => {
    const challenge = { status: 'ACTIVE', scheduledAt: new Date('2026-12-01T09:00:00Z'), startDate: null, endDate: null, durationDays: 3 };
    // Days: 1, 2 and 3 December.
    expect(challengePhase(challenge, new Date('2026-12-03T20:00:00Z'))).toBe('live');
    expect(challengePhase(challenge, new Date('2026-12-04T00:30:00Z'))).toBe('ended');
    // A 1-day challenge is live on its day only.
    const oneDay = { ...challenge, durationDays: 1 };
    expect(challengePhase(oneDay, new Date('2026-12-01T12:00:00Z'))).toBe('live');
    expect(challengePhase(oneDay, new Date('2026-12-02T00:30:00Z'))).toBe('ended');
  });

  it('reads old lowercase rows the same as capitals', () => {
    const base = { scheduledAt: null, startDate: null, endDate: null };
    expect(challengePhase({ ...base, status: 'completed' })).toBe('ended');
    expect(challengePhase({ ...base, status: 'active' })).toBe('live');
    expect(isChallengeVisible({ approvalStatus: 'APPROVED', status: 'draft' })).toBe(false);
    expect(isChallengeVisible({ approvalStatus: 'APPROVED', status: 'active' })).toBe(true);
  });
});

describe('app challenge list', () => {
  const now = new Date('2026-12-02T15:00:00Z');

  it('keeps only open challenges for a signed-out viewer', () => {
    expect(openOrJoinedChallengeWhere(null, now)).toEqual({
      AND: [
        { OR: [{ status: null }, { NOT: { status: { equals: 'COMPLETED', mode: 'insensitive' } } }] },
        // The end date is a whole day: a challenge ending today is still open.
        { OR: [{ endDate: null }, { endDate: { gte: new Date('2026-12-02T00:00:00Z') } }] },
      ],
    });
  });

  it('keeps challenges the user joined even once they are over', () => {
    const where = openOrJoinedChallengeWhere('user-1', now) as any;
    expect(where.OR).toEqual([
      openOrJoinedChallengeWhere(null, now),
      { userChallenges: { some: { userId: 'user-1', status: 'JOINED' } } },
    ]);
  });

  it('filters the list for a signed-in user', async () => {
    await getAllChallenges({ query: {}, headers: signIn('user') } as any, createResponse());
    const { where } = mockPrisma.challenge.findMany.mock.calls[0][0];
    expect(where.AND).toEqual([visibleChallengeWhere, openOrJoinedChallengeWhere('user-1')]);
    expect(mockPrisma.challenge.count.mock.calls[0][0].where).toBe(where);
  });

  it('shows admins every challenge', async () => {
    await getAllChallenges({ query: { limit: '100' }, headers: signIn('admin') } as any, createResponse());
    const args = mockPrisma.challenge.findMany.mock.calls[0][0];
    expect(args.where.AND).toBeUndefined();
    expect(args.take).toBe(100);
  });

  it('matches a status filter without caring about case', async () => {
    await getAllChallenges({ query: { status: 'ACTIVE' }, headers: signIn('admin') } as any, createResponse());
    expect(mockPrisma.challenge.findMany.mock.calls[0][0].where.status).toEqual({ equals: 'ACTIVE', mode: 'insensitive' });
  });
});

describe('challenge detail', () => {
  const withDiets = () =>
    storedChallenge({
      videoUrl: '/uploads/challenge.mp4',
      challengeDiets: [
        { challengeId: CHALLENGE_ID, dietId: 'd1', diet: { id: 'd1', name: 'Keto', status: 'published' } },
        { challengeId: CHALLENGE_ID, dietId: 'd2', diet: { id: 'd2', name: 'Draft', status: 'draft' } },
      ],
    });

  it('gives the app the video and only published diet plans', async () => {
    mockPrisma.challenge.findUnique.mockResolvedValue(withDiets());
    const res = createResponse();
    await getChallengeById({ params: { id: CHALLENGE_ID }, headers: signIn('user') } as any, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.videoUrl).toBe('/uploads/challenge.mp4');
    expect(res.body.data.challengeDiets.map((cd: any) => cd.dietId)).toEqual(['d1']);
  });

  it('gives admins every attached diet plan', async () => {
    mockPrisma.challenge.findUnique.mockResolvedValue(withDiets());
    const res = createResponse();
    await getChallengeById({ params: { id: CHALLENGE_ID }, headers: signIn('admin') } as any, res);
    expect(res.body.data.challengeDiets).toHaveLength(2);
  });
});
