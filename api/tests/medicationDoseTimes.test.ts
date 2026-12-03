export {};

// Each dose of a twice / three / four times daily medicine has its own time, picked in the app.
const mockPrisma: any = {
  medication: { create: jest.fn(async ({ data }: any) => ({ id: 'med-1', ...data })), findUnique: jest.fn(), update: jest.fn(async ({ data }: any) => ({ id: 'med-1', ...data })) },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const jwt = require('jsonwebtoken') as typeof import('jsonwebtoken');
const { config } = require('../src/config/index') as typeof import('../src/config/index');
const { createMedication, updateMedication } = require('../src/controllers/medicationController') as typeof import('../src/controllers/medicationController');
const { parseDoseTimes, dosesPerDay } = require('../src/utils/medicationDoses') as typeof import('../src/utils/medicationDoses');

const createResponse = () => {
  const response: any = { statusCode: 200, body: null };
  response.status = jest.fn((code: number) => { response.statusCode = code; return response; });
  response.json = jest.fn((body: any) => { response.body = body; return response; });
  return response;
};
const authed = (body: unknown, params: Record<string, string> = {}) => ({
  headers: { authorization: `Bearer ${jwt.sign({ userId: 'user-1' }, config.jwt.secret)}` },
  body,
  params,
}) as any;

beforeEach(() => jest.clearAllMocks());

describe('parseDoseTimes', () => {
  it('takes one time per dose, sorted, from an array or a multipart string', () => {
    expect(parseDoseTimes(['21:00', '08:30'], 'Twice daily')).toEqual({ times: ['08:30', '21:00'] });
    expect(parseDoseTimes('["08:00","14:00","20:00"]', 'Three times daily')).toEqual({ times: ['08:00', '14:00', '20:00'] });
    expect(parseDoseTimes('07:00,11:00,15:00,19:00', 'Four times daily')).toEqual({ times: ['07:00', '11:00', '15:00', '19:00'] });
  });

  it('refuses the wrong count, repeats and bad times', () => {
    expect(parseDoseTimes(['08:00'], 'Twice daily').error).toBe('Twice daily needs 2 different dose times');
    expect(parseDoseTimes(['08:00', '08:00'], 'Twice daily').error).toBeDefined();
    expect(parseDoseTimes(['25:00', '08:00'], 'Twice daily').error).toBeDefined();
    expect(parseDoseTimes('not json [', 'Daily').error).toBeDefined();
  });

  it('nothing sent is nothing to change; as needed has no times', () => {
    expect(parseDoseTimes(undefined, 'Daily')).toEqual({});
    expect(parseDoseTimes(['09:00'], 'As needed')).toEqual({ times: [] });
  });

  it('four times daily is four doses', () => {
    expect(dosesPerDay('Four times daily')).toBe(4);
  });
});

describe('medication dose times', () => {
  it('saves the picked times with a new medicine', async () => {
    const res = createResponse();
    await createMedication(authed({ name: 'Metformin', dose: '500 mg', frequency: 'Twice daily', doseTimes: ['09:00', '21:30'] }), res);
    expect(res.statusCode).toBe(201);
    expect(mockPrisma.medication.create.mock.calls[0][0].data.doseTimes).toEqual(['09:00', '21:30']);
  });

  it('refuses times that do not match the frequency', async () => {
    const res = createResponse();
    await createMedication(authed({ name: 'Metformin', dose: '500 mg', frequency: 'Three times daily', doseTimes: ['09:00', '21:30'] }), res);
    expect(res.statusCode).toBe(400);
    expect(mockPrisma.medication.create).not.toHaveBeenCalled();
  });

  it('old app builds send no times: saved empty, later doses come from the reminder time', async () => {
    const res = createResponse();
    await createMedication(authed({ name: 'Vitamin D', dose: '1 tab', frequency: 'Daily', reminderTime: '2026-12-03T08:00:00.000Z' }), res);
    expect(mockPrisma.medication.create.mock.calls[0][0].data.doseTimes).toEqual([]);
  });

  it('an edit keeps saved times that still fit and drops ones that no longer do', async () => {
    const existing = { id: 'med-1', userId: 'user-1', frequency: 'Twice daily', doseTimes: ['08:00', '20:00'], reminderTime: null, quantity: null, icon: null };
    mockPrisma.medication.findUnique.mockResolvedValue(existing);
    await updateMedication(authed({ name: 'Metformin', dose: '850 mg' }, { id: 'med-1' }), createResponse());
    expect(mockPrisma.medication.update.mock.calls[0][0].data.doseTimes).toEqual(['08:00', '20:00']);

    await updateMedication(authed({ name: 'Metformin', dose: '850 mg', frequency: 'Three times daily' }, { id: 'med-1' }), createResponse());
    expect(mockPrisma.medication.update.mock.calls[1][0].data.doseTimes).toEqual([]);

    await updateMedication(authed({ frequency: 'Three times daily', doseTimes: ['07:00', '13:00', '19:00'] }, { id: 'med-1' }), createResponse());
    expect(mockPrisma.medication.update.mock.calls[2][0].data.doseTimes).toEqual(['07:00', '13:00', '19:00']);
  });
});
