export {};

// In-memory stand-ins for the two certificate tables, so the service's own queries are exercised.
type EventRow = {
  id: string;
  name: string;
  venue: string;
  startsAt: Date;
  endsAt: Date;
  graceMinutes: number;
  isActive: boolean;
  shareMessage: string | null;
};
type CertificateRow = {
  id: string;
  number: number;
  eventId: string;
  userId: string;
  name: string;
  email: string;
  status: string;
  attempts: number;
  lastError: string | null;
  sentAt: Date | null;
  createdAt: Date;
};

let events: EventRow[] = [];
let certificates: CertificateRow[] = [];
let users: Record<string, any> = {};

const mockPrisma: any = {
  user: { findUnique: jest.fn(async ({ where }: any) => users[where.id] ?? null) },
  certificateEvent: {
    findMany: jest.fn(async ({ where, orderBy }: any = {}) => {
      let rows = events.filter((event) =>
        (where?.isActive === undefined || event.isActive === where.isActive)
        && (!where?.startsAt?.lte || event.startsAt <= where.startsAt.lte)
        && (!where?.endsAt?.gte || event.endsAt >= where.endsAt.gte));
      if (orderBy?.startsAt === 'desc') rows = [...rows].sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());
      return rows;
    }),
    findUnique: jest.fn(async ({ where, select }: any) => {
      const event = events.find((row) => row.id === where.id);
      if (!event) return null;
      if (select?._count) return { id: event.id, _count: { certificates: certificates.filter((c) => c.eventId === event.id).length } };
      return event;
    }),
    create: jest.fn(async ({ data }: any) => {
      const row = { id: `event-${events.length + 1}`, ...data };
      events.push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const row = events.find((event) => event.id === where.id)!;
      Object.assign(row, data);
      return row;
    }),
    delete: jest.fn(async ({ where }: any) => {
      events = events.filter((event) => event.id !== where.id);
    }),
  },
  eventCertificate: {
    create: jest.fn(async ({ data }: any) => {
      if (certificates.some((c) => c.eventId === data.eventId && c.userId === data.userId)) {
        const { Prisma } = jest.requireMock('@prisma/client');
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002' });
      }
      const row: CertificateRow = {
        id: `cert-${certificates.length + 1}`,
        number: certificates.length + 1,
        status: 'pending',
        attempts: 0,
        lastError: null,
        sentAt: null,
        createdAt: new Date(),
        ...data,
      };
      certificates.push(row);
      return { id: row.id };
    }),
    findUnique: jest.fn(async ({ where, include }: any) => {
      const row = certificates.find((c) => c.id === where.id);
      if (!row) return null;
      return include?.event ? { ...row, event: events.find((e) => e.id === row.eventId) } : row;
    }),
    findFirst: jest.fn(async ({ where }: any) =>
      certificates.find((c) => c.id === where.id && c.eventId === where.eventId) ?? null),
    findMany: jest.fn(async ({ where }: any) => certificates.filter((c) => c.eventId === where.eventId)),
    update: jest.fn(async ({ where, data }: any) => {
      const row = certificates.find((c) => c.id === where.id)!;
      const { attempts, ...rest } = data;
      Object.assign(row, rest);
      if (attempts?.increment) row.attempts += attempts.increment;
      return row;
    }),
    groupBy: jest.fn(async () => []),
  },
};

jest.mock('@prisma/client', () => {
  class PrismaClientKnownRequestError extends Error {
    code: string;
    constructor(message: string, { code }: { code: string }) {
      super(message);
      this.code = code;
    }
  }
  return { PrismaClient: jest.fn(() => mockPrisma), Prisma: { PrismaClientKnownRequestError } };
});

const mockSendEmail = jest.fn();
jest.mock('../src/services/emailService', () => ({
  sendEventCertificateEmail: (...args: unknown[]) => mockSendEmail(...args),
}));
const mockRender = jest.fn(async () => Buffer.from('%PDF-1.3 test'));
jest.mock('../src/services/certificatePdf', () => ({
  renderCertificate: (...args: unknown[]) => (mockRender as any)(...args),
}));

const mockAuthorizeGate = jest.fn((_req: any, _res: any, next: any) => next());
const mockAuthorize = jest.fn(() => mockAuthorizeGate);
jest.mock('../src/middleware/authenticate', () => ({ __esModule: true, default: jest.fn((_req: any, _res: any, next: any) => next()) }));
jest.mock('../src/middleware/authorize', () => ({ __esModule: true, default: mockAuthorize }));

const { issueEventCertificate, qualifyingEvent, certificateName } =
  require('../src/services/eventCertificates') as typeof import('../src/services/eventCertificates');
const controller = require('../src/controllers/certificateEventController') as typeof import('../src/controllers/certificateEventController');

const pkt = (time: string) => new Date(`2026-12-09T${time}:00+05:00`);
const flush = () => new Promise((resolve) => setImmediate(resolve));

const wellnessDay: EventRow = {
  id: 'event-wellness',
  name: 'Lifeline Wellness Day',
  venue: 'Kinnaird College for Women, Lahore',
  startsAt: pkt('13:00'),
  endsAt: pkt('15:00'),
  graceMinutes: 120,
  isActive: true,
  shareMessage: 'Tag us @lifeline',
};

const addUser = (id: string, createdAt: Date, extra: Record<string, unknown> = {}) => {
  users[id] = { email: `${id}@example.com`, displayName: 'Ayesha Khan', username: id, subject: null, createdAt, ...extra };
};

const mockResponse = () => {
  const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
  res.status = jest.fn((code: number) => { res.statusCode = code; return res; });
  res.json = jest.fn((body: unknown) => { res.body = body; return res; });
  res.send = jest.fn((body: unknown) => { res.body = body; return res; });
  res.setHeader = jest.fn((name: string, value: string) => { res.headers[name] = value; });
  return res;
};

beforeEach(() => {
  events = [{ ...wellnessDay }];
  certificates = [];
  users = {};
  mockSendEmail.mockReset().mockResolvedValue(undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('who gets a certificate', () => {
  it('someone who signs up during the event and finishes onboarding then', async () => {
    addUser('ayesha', pkt('13:20'));
    const notice = await issueEventCertificate('ayesha', pkt('13:45'));
    expect(notice).toEqual({ eventName: 'Lifeline Wellness Day', email: 'ayesha@example.com', shareMessage: 'Tag us @lifeline' });
    expect(certificates).toHaveLength(1);
    expect(certificates[0]).toMatchObject({ eventId: 'event-wellness', userId: 'ayesha', name: 'Ayesha Khan', email: 'ayesha@example.com' });

    await flush();
    expect(mockSendEmail).toHaveBeenCalledWith('ayesha@example.com', 'Ayesha Khan', 'Lifeline Wellness Day', expect.any(Buffer));
    expect(certificates[0]).toMatchObject({ status: 'sent', attempts: 1, lastError: null });
    expect(certificates[0].sentAt).toBeInstanceOf(Date);
  });

  it('within the grace period after the event, but not after it', async () => {
    addUser('late', pkt('14:55'));
    expect(await issueEventCertificate('late', pkt('16:59'))).not.toBeNull();
    addUser('too-late', pkt('14:55'));
    expect(await issueEventCertificate('too-late', pkt('17:01'))).toBeNull();
  });

  it('nobody whose account was made before or after the window', async () => {
    addUser('early', pkt('12:59'));
    addUser('after', pkt('15:01'));
    expect(await issueEventCertificate('early', pkt('13:30'))).toBeNull();
    expect(await issueEventCertificate('after', pkt('15:30'))).toBeNull();
    expect(certificates).toHaveLength(0);
  });

  it('nobody while the event is switched off', async () => {
    events[0].isActive = false;
    addUser('ayesha', pkt('13:20'));
    expect(await issueEventCertificate('ayesha', pkt('13:45'))).toBeNull();
  });

  it('only once per event, however often onboarding is completed', async () => {
    addUser('ayesha', pkt('13:20'));
    expect(await issueEventCertificate('ayesha', pkt('13:45'))).not.toBeNull();
    expect(await issueEventCertificate('ayesha', pkt('13:50'))).toBeNull();
    await flush();
    expect(certificates).toHaveLength(1);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  it('not to the address Apple sign-in makes up when Apple gave no email', async () => {
    addUser('apple', pkt('13:20'), { email: 'apple-sub@privaterelay.appleid.com', subject: 'apple-sub' });
    expect(await issueEventCertificate('apple', pkt('13:45'))).toBeNull();
    // A real "Hide My Email" address forwards mail, so it does get one.
    addUser('hidden', pkt('13:20'), { email: 'x7k2p9@privaterelay.appleid.com', subject: 'other-sub' });
    expect(await issueEventCertificate('hidden', pkt('13:45'))).not.toBeNull();
  });

  it('picks the event that started last when two overlap', async () => {
    events.push({ ...wellnessDay, id: 'event-later', name: 'Second Session', startsAt: pkt('14:00'), endsAt: pkt('16:00') });
    expect((await qualifyingEvent(pkt('14:30'), pkt('14:45')))?.id).toBe('event-later');
    expect((await qualifyingEvent(pkt('13:30'), pkt('14:45')))?.id).toBe('event-wellness');
  });

  it('prints the typed name, else the username, else the email name', () => {
    expect(certificateName({ displayName: ' Sana Ali ', username: 'sana', email: 's@x.co' })).toBe('Sana Ali');
    expect(certificateName({ displayName: null, username: 'sana99', email: 's@x.co' })).toBe('Sana');
    expect(certificateName({ displayName: null, username: null, email: 'sana.ali@x.co' })).toBe('Sana Ali');
    expect(certificateName({ displayName: 'Saad Zafar 2009', username: null, email: 's@x.co' })).toBe('Saad Zafar');
    expect(certificateName({ displayName: '123', username: '456', email: '789@x.co' })).toBe('Participant');
  });
});

describe('sending', () => {
  it('marks a failed email, retries once a minute later, then leaves it for Resend', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    mockSendEmail.mockRejectedValue(new Error('SMTP connection refused'));
    addUser('ayesha', pkt('13:20'));

    expect(await issueEventCertificate('ayesha', pkt('13:45'))).not.toBeNull();
    await flush();
    expect(certificates[0]).toMatchObject({ status: 'failed', attempts: 1, lastError: 'SMTP connection refused' });

    mockSendEmail.mockResolvedValue(undefined);
    jest.advanceTimersByTime(60_000);
    await flush();
    await flush();
    expect(certificates[0]).toMatchObject({ status: 'sent', attempts: 2, lastError: null });
  });
});

describe('admin endpoints', () => {
  it('are admin-only', () => {
    require('../src/routes/certificateEventRoutes');
    expect(mockAuthorize).toHaveBeenCalledWith(['admin']);
  });

  it('create an event from Pakistan times', async () => {
    const res = mockResponse();
    await controller.createCertificateEvent({
      body: { name: ' Wellness Day ', venue: 'LCWU', startsAt: '2026-12-16T13:00:00+05:00', endsAt: '2026-12-16T15:00:00+05:00', shareMessage: '' },
    } as any, res);
    expect(res.statusCode).toBe(201);
    expect(mockPrisma.certificateEvent.create).toHaveBeenCalledWith({
      data: {
        name: 'Wellness Day',
        venue: 'LCWU',
        startsAt: new Date('2026-12-16T08:00:00.000Z'),
        endsAt: new Date('2026-12-16T10:00:00.000Z'),
        graceMinutes: 120,
        isActive: false,
        shareMessage: null,
      },
    });
    expect(res.body.data).toMatchObject({ name: 'Wellness Day', certificateCount: 0 });
  });

  it('refuse an event that ends before it starts', async () => {
    const res = mockResponse();
    await controller.createCertificateEvent({
      body: { name: 'Day', venue: 'LCWU', startsAt: '2026-12-16T15:00:00+05:00', endsAt: '2026-12-16T13:00:00+05:00' },
    } as any, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toBe('The end time must be after the start time');
  });

  it('check the window against the saved times when only one end changes', async () => {
    const res = mockResponse();
    await controller.updateCertificateEvent({ params: { id: 'event-wellness' }, body: { endsAt: '2026-12-09T12:00:00+05:00' } } as any, res);
    expect(res.statusCode).toBe(400);

    const ok = mockResponse();
    await controller.updateCertificateEvent({ params: { id: 'event-wellness' }, body: { isActive: false } } as any, ok);
    expect(ok.statusCode).toBe(200);
    expect(events[0].isActive).toBe(false);
    // Switching it off keeps the share message.
    expect(events[0].shareMessage).toBe('Tag us @lifeline');
  });

  it('do not delete an event that sent certificates', async () => {
    addUser('ayesha', pkt('13:20'));
    await issueEventCertificate('ayesha', pkt('13:45'));
    const res = mockResponse();
    await controller.deleteCertificateEvent({ params: { id: 'event-wellness' } } as any, res);
    expect(res.statusCode).toBe(409);
    expect(events).toHaveLength(1);
  });

  it('resend a failed certificate', async () => {
    mockSendEmail.mockRejectedValueOnce(new Error('timeout'));
    addUser('ayesha', pkt('13:20'));
    await issueEventCertificate('ayesha', pkt('13:45'));
    await flush();
    expect(certificates[0].status).toBe('failed');

    const res = mockResponse();
    await controller.resendEventCertificate({ params: { id: 'event-wellness', certId: certificates[0].id } } as any, res);
    expect(res.statusCode).toBe(200);
    expect(certificates[0]).toMatchObject({ status: 'sent', attempts: 2 });

    const missing = mockResponse();
    await controller.resendEventCertificate({ params: { id: 'other-event', certId: certificates[0].id } } as any, missing);
    expect(missing.statusCode).toBe(404);
  });

  it('preview the certificate as a PDF', async () => {
    const res = mockResponse();
    await controller.previewEventCertificate({ params: { id: 'event-wellness' } } as any, res);
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(mockRender).toHaveBeenCalledWith(expect.objectContaining({ name: 'Your Name', eventName: 'Lifeline Wellness Day' }));
  });
});
