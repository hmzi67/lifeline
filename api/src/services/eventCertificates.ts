import { Prisma } from '@prisma/client';
import { prisma } from '../config/database.js';
import { renderCertificate } from './certificatePdf.js';
import { sendEventCertificateEmail } from './emailService.js';

/**
 * Certificates of participation for campus sign-up events (owner decision 2026-12-04). Someone who
 * creates their account inside an active event's window and finishes onboarding by the end time
 * plus the event's grace period gets one certificate per event, by email. The EventCertificate row
 * is the "sent once" record; sending happens after the onboarding response and never fails it.
 */

const MINUTE_MS = 60_000;
const RETRY_AFTER_MS = 60_000;

export interface IssuedCertificate {
  eventName: string;
  email: string;
  shareMessage: string | null;
}

/** The address Apple sign-in falls back to when Apple gave no email; it can't receive mail. */
const isUndeliverable = (email: string, subject: string | null): boolean =>
  !email || (subject !== null && email.toLowerCase() === `${subject}@privaterelay.appleid.com`.toLowerCase());

/** Digits and the separators handles use are not part of a name. */
const lettersOnly = (value: string): string => value.replace(/[\p{N}._-]+/gu, ' ').replace(/\s+/g, ' ').trim();

const capitalise = (value: string): string => value.replace(/(^| )\p{Ll}/gu, (start) => start.toUpperCase());

/**
 * The name printed on the certificate, never with numbers: the one typed at sign-up, else the
 * username, else the email's name part (the last two capitalised).
 */
export const certificateName = (user: { displayName: string | null; username: string | null; email: string }): string =>
  lettersOnly(user.displayName ?? '') ||
  capitalise(lettersOnly(user.username ?? '') || lettersOnly(user.email.split('@')[0])) ||
  'Participant';

/**
 * The active event whose window holds `createdAt` and whose grace period hasn't run out at `now`.
 * When events overlap, the one that started last.
 */
export const qualifyingEvent = async (createdAt: Date, now = new Date()) => {
  const events = await prisma.certificateEvent.findMany({
    where: { isActive: true, startsAt: { lte: createdAt }, endsAt: { gte: createdAt } },
    orderBy: { startsAt: 'desc' },
  });
  return events.find((event) => now.getTime() <= event.endsAt.getTime() + event.graceMinutes * MINUTE_MS) ?? null;
};

/** Builds the PDF and emails it, recording the outcome. Returns the row after this attempt. */
export const deliverCertificate = async (certificateId: string) => {
  const certificate = await prisma.eventCertificate.findUnique({
    where: { id: certificateId },
    include: { event: true },
  });
  if (!certificate) return null;

  try {
    const pdf = await renderCertificate({
      name: certificate.name,
      eventName: certificate.event.name,
      venue: certificate.event.venue,
      date: certificate.event.startsAt,
      number: certificate.number,
    });
    await sendEventCertificateEmail(certificate.email, certificate.name, certificate.event.name, pdf);
    return prisma.eventCertificate.update({
      where: { id: certificate.id },
      data: { status: 'sent', sentAt: new Date(), attempts: { increment: 1 }, lastError: null },
    });
  } catch (error) {
    console.error('Event certificate email failed:', error);
    const message = error instanceof Error ? error.message : String(error);
    return prisma.eventCertificate.update({
      where: { id: certificate.id },
      data: { status: 'failed', attempts: { increment: 1 }, lastError: message.slice(0, 500) },
    });
  }
};

/** First attempt now, one more a minute later if that failed; after that the admin can Resend. */
const sendInBackground = (certificateId: string): void => {
  void deliverCertificate(certificateId)
    .then((result) => {
      if (result?.status !== 'failed') return;
      setTimeout(() => {
        void deliverCertificate(certificateId).catch((error) => console.error('Event certificate retry failed:', error));
      }, RETRY_AFTER_MS).unref();
    })
    .catch((error) => console.error('Event certificate delivery failed:', error));
};

/**
 * Called when a user finishes onboarding. Issues their certificate if they qualify and haven't had
 * one for that event; returns what the app shows in its pop-up, or null.
 */
export const issueEventCertificate = async (userId: string, now = new Date()): Promise<IssuedCertificate | null> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, displayName: true, username: true, subject: true, createdAt: true },
  });
  if (!user || isUndeliverable(user.email, user.subject)) return null;

  const event = await qualifyingEvent(user.createdAt, now);
  if (!event) return null;

  let certificateId: string;
  try {
    const created = await prisma.eventCertificate.create({
      data: { eventId: event.id, userId, name: certificateName(user).slice(0, 150), email: user.email },
      select: { id: true },
    });
    certificateId = created.id;
  } catch (error) {
    // Already issued for this event (onboarding can be completed more than once).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
    throw error;
  }

  sendInBackground(certificateId);
  return { eventName: event.name, email: user.email, shareMessage: event.shareMessage };
};
