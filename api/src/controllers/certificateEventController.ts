import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { renderCertificate } from '../services/certificatePdf.js';
import { deliverCertificate } from '../services/eventCertificates.js';
import { certificateEventCreateBody as createSchema, certificateEventUpdateBody as updateSchema } from '../validators/certificateEventSchemas.js';

/**
 * Admin: campus sign-up events and the certificates of participation sent for them
 * (see services/eventCertificates.ts). Times arrive as ISO strings; the admin page sends
 * Pakistan time (+05:00).
 */

const MAX_WINDOW_MS = 7 * 24 * 60 * 60_000;

/** A window that ends after it starts and lasts at most a week. */
const windowProblem = (startsAt: Date, endsAt: Date): string | null => {
  if (endsAt.getTime() <= startsAt.getTime()) return 'The end time must be after the start time';
  if (endsAt.getTime() - startsAt.getTime() > MAX_WINDOW_MS) return 'An event can last at most 7 days';
  return null;
};

const validationError = (res: Response, error: z.ZodError) =>
  res.status(400).json({
    success: false,
    message: error.issues[0]?.message ?? 'Validation error',
    errors: error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
  });

const certificateFields = {
  id: true,
  number: true,
  name: true,
  email: true,
  status: true,
  attempts: true,
  lastError: true,
  sentAt: true,
  createdAt: true,
} as const;

/** The event with its certificate counts, as the admin page lists it. */
const withCounts = async <Event extends { id: string }>(events: Event[]) => {
  const groups = events.length
    ? await prisma.eventCertificate.groupBy({
        by: ['eventId', 'status'],
        where: { eventId: { in: events.map((event) => event.id) } },
        _count: { _all: true },
      })
    : [];
  return events.map((event) => {
    const count = (status: string) =>
      groups.find((group) => group.eventId === event.id && group.status === status)?._count._all ?? 0;
    const sentCount = count('sent');
    const failedCount = count('failed');
    const pendingCount = count('pending');
    return { ...event, certificateCount: sentCount + failedCount + pendingCount, sentCount, failedCount, pendingCount };
  });
};

export const listCertificateEvents = async (_req: Request, res: Response) => {
  try {
    const events = await prisma.certificateEvent.findMany({ orderBy: { startsAt: 'desc' } });
    return res.json({ success: true, data: await withCounts(events) });
  } catch (error) {
    console.error('listCertificateEvents error:', error);
    return res.status(500).json({ success: false, message: 'Could not load events' });
  }
};

export const createCertificateEvent = async (req: Request, res: Response) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const { startsAt, endsAt, ...rest } = parsed.data;
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const problem = windowProblem(start, end);
  if (problem) return res.status(400).json({ success: false, message: problem });

  try {
    const event = await prisma.certificateEvent.create({ data: { ...rest, startsAt: start, endsAt: end } });
    const [result] = await withCounts([event]);
    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    console.error('createCertificateEvent error:', error);
    return res.status(500).json({ success: false, message: 'Could not create the event' });
  }
};

export const updateCertificateEvent = async (req: Request, res: Response) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);

  try {
    const existing = await prisma.certificateEvent.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: 'Event not found' });

    const { startsAt, endsAt, ...rest } = parsed.data;
    const start = startsAt ? new Date(startsAt) : existing.startsAt;
    const end = endsAt ? new Date(endsAt) : existing.endsAt;
    const problem = windowProblem(start, end);
    if (problem) return res.status(400).json({ success: false, message: problem });

    const event = await prisma.certificateEvent.update({
      where: { id: existing.id },
      data: { ...rest, startsAt: start, endsAt: end },
    });
    const [result] = await withCounts([event]);
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('updateCertificateEvent error:', error);
    return res.status(500).json({ success: false, message: 'Could not update the event' });
  }
};

export const deleteCertificateEvent = async (req: Request, res: Response) => {
  try {
    const event = await prisma.certificateEvent.findUnique({
      where: { id: req.params.id },
      select: { id: true, _count: { select: { certificates: true } } },
    });
    if (!event) return res.status(404).json({ success: false, message: 'Event not found' });
    if (event._count.certificates > 0) {
      return res.status(409).json({
        success: false,
        message: 'Certificates were already sent for this event. Switch it off instead of deleting it.',
      });
    }
    await prisma.certificateEvent.delete({ where: { id: event.id } });
    return res.json({ success: true, message: 'Event deleted' });
  } catch (error) {
    console.error('deleteCertificateEvent error:', error);
    return res.status(500).json({ success: false, message: 'Could not delete the event' });
  }
};

export const listEventCertificates = async (req: Request, res: Response) => {
  try {
    const event = await prisma.certificateEvent.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!event) return res.status(404).json({ success: false, message: 'Event not found' });
    const certificates = await prisma.eventCertificate.findMany({
      where: { eventId: event.id },
      orderBy: { createdAt: 'desc' },
      select: certificateFields,
    });
    return res.json({ success: true, data: certificates });
  } catch (error) {
    console.error('listEventCertificates error:', error);
    return res.status(500).json({ success: false, message: 'Could not load certificates' });
  }
};

export const resendEventCertificate = async (req: Request, res: Response) => {
  try {
    const certificate = await prisma.eventCertificate.findFirst({
      where: { id: req.params.certId, eventId: req.params.id },
      select: { id: true },
    });
    if (!certificate) return res.status(404).json({ success: false, message: 'Certificate not found' });
    await deliverCertificate(certificate.id);
    const result = await prisma.eventCertificate.findUnique({ where: { id: certificate.id }, select: certificateFields });
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('resendEventCertificate error:', error);
    return res.status(500).json({ success: false, message: 'Could not resend the certificate' });
  }
};

/** A sample of this event's certificate, for checking wording and design. */
export const previewEventCertificate = async (req: Request, res: Response) => {
  try {
    const event = await prisma.certificateEvent.findUnique({ where: { id: req.params.id } });
    if (!event) return res.status(404).json({ success: false, message: 'Event not found' });
    const pdf = await renderCertificate({
      name: 'Your Name',
      eventName: event.name,
      venue: event.venue,
      date: event.startsAt,
      number: 0,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="certificate-preview.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(pdf);
  } catch (error) {
    console.error('previewEventCertificate error:', error);
    return res.status(500).json({ success: false, message: 'Could not build the preview' });
  }
};
