import jwt from 'jsonwebtoken';

const mockPrisma = {
  refreshToken: {
    create: jest.fn(),
    deleteMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn(),
    delete: jest.fn(),
  },
  appSetting: { deleteMany: jest.fn() },
  $transaction: jest.fn(),
};

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const { logout, refreshToken } = require('../src/controllers/authController') as typeof import('../src/controllers/authController');

const createResponse = () => {
  const response: any = { cookies: {}, cleared: [] as string[], statusCode: 0, body: undefined };
  response.cookie = jest.fn((name: string, value: string, options: any) => {
    response.cookies[name] = { value, options };
    return response;
  });
  response.clearCookie = jest.fn((name: string) => {
    response.cleared.push(name);
    return response;
  });
  response.set = jest.fn(() => response);
  response.status = jest.fn((code: number) => {
    response.statusCode = code;
    return response;
  });
  response.json = jest.fn((body: unknown) => {
    response.body = body;
    return response;
  });
  return response;
};

// The web client sends no body: the refresh token travels only as the httpOnly cookie.
const cookieRequest = (cookie: string) => ({ headers: { cookie }, body: {} }) as any;

describe('refresh token cookie (web)', () => {
  const token = jwt.sign({ userId: 'user-1' }, process.env.JWT_REFRESH_SECRET!, { expiresIn: '7d', jwtid: 'web' });

  beforeEach(() => {
    for (const mock of Object.values(mockPrisma.refreshToken)) mock.mockReset();
    mockPrisma.$transaction.mockReset();
    mockPrisma.refreshToken.deleteMany.mockResolvedValue({ count: 0 });
    mockPrisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(mockPrisma));
    mockPrisma.refreshToken.create.mockResolvedValue({ id: 'next', token: 'next-token' });
    mockPrisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
  });

  it('refreshes a session from the refreshToken cookie alone', async () => {
    mockPrisma.refreshToken.findFirst.mockResolvedValue({
      id: 'stored',
      replacedById: null,
      user: { id: 'user-1', email: 'user@example.com', roleId: null },
    });
    const response = createResponse();

    await refreshToken(cookieRequest(`theme=light; refreshToken=${token}`), response);

    expect(response.statusCode).toBe(200);
    expect(mockPrisma.refreshToken.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ token, userId: 'user-1' }),
    }));
    expect(response.cookies.refreshToken.options).toEqual(expect.objectContaining({ httpOnly: true }));
  });

  it('returns 401 when there is no cookie and no body token', async () => {
    const response = createResponse();

    await refreshToken({ headers: {}, body: {} } as any, response);

    expect(response.statusCode).toBe(401);
  });

  it('treats a malformed cookie as missing', async () => {
    const response = createResponse();

    await refreshToken(cookieRequest('refreshToken=%E0%A4%A'), response);

    expect(response.statusCode).toBe(401);
  });

  it('revokes the cookie token on logout', async () => {
    mockPrisma.refreshToken.findUnique.mockResolvedValue({ id: 'stored', replacedById: null });
    const response = createResponse();

    await logout(cookieRequest(`refreshToken=${token}`), response);

    expect(mockPrisma.refreshToken.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { token } }));
    expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { OR: [{ id: 'stored' }, { replacedById: 'stored' }] },
    });
    expect(response.cleared).toContain('refreshToken');
    expect(mockPrisma.appSetting.deleteMany).not.toHaveBeenCalled();
  });

  it("forgets the signing-out phone's push token for that account only", async () => {
    mockPrisma.appSetting.deleteMany.mockReset();
    mockPrisma.refreshToken.findUnique.mockResolvedValue({ id: 'stored', replacedById: null, userId: 'user-1' });
    const response = createResponse();

    await logout({ headers: {}, body: { refreshToken: token, pushToken: 'fcm-token-1' } } as any, response);

    expect(response.statusCode).toBe(200);
    expect(mockPrisma.appSetting.deleteMany).toHaveBeenCalledWith({
      where: { scope: 'user:user-1', key: 'push_token', value: 'fcm-token-1' },
    });
  });

  it('forgets no push token when the session is unknown', async () => {
    mockPrisma.appSetting.deleteMany.mockReset();
    mockPrisma.refreshToken.findUnique.mockResolvedValue(null);
    const response = createResponse();

    await logout({ headers: {}, body: { refreshToken: 'unknown', pushToken: 'fcm-token-1' } } as any, response);

    expect(response.statusCode).toBe(200);
    expect(mockPrisma.appSetting.deleteMany).not.toHaveBeenCalled();
  });
});
