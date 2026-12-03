import { JOIN_STATUS } from './challengeJoin.js';

export type ChallengePhase = 'live' | 'upcoming' | 'ended';

/** What an admin can set a challenge's status to. Always stored in capitals. */
export const CHALLENGE_STATUSES = ['ACTIVE', 'INACTIVE', 'DRAFT', 'COMPLETED'] as const;

/** Old rows were stored as 'active'; compare without caring about case. */
const statusIs = (status: string | null | undefined, wanted: string) => status?.toUpperCase() === wanted;

/** Whether the admin has closed the challenge. */
export const isChallengeCompleted = (challenge: { status: string | null }) => statusIs(challenge.status, 'COMPLETED');

/** Statuses an admin uses to keep a challenge out of the app. */
export const HIDDEN_CHALLENGE_STATUSES = ['DRAFT', 'INACTIVE'];

/** Prisma filter for challenges users may see. A missing status counts as visible. */
export const visibleChallengeWhere = {
  approvalStatus: 'APPROVED',
  OR: [{ status: null }, { status: { notIn: HIDDEN_CHALLENGE_STATUSES } }],
};

/** Whether users may see (and so join) this challenge. */
export const isChallengeVisible = (challenge: { approvalStatus: string; status: string | null }) =>
  challenge.approvalStatus === 'APPROVED' &&
  (challenge.status === null || !HIDDEN_CHALLENGE_STATUSES.includes(challenge.status.toUpperCase()));

/** Midnight UTC of today: an end date (a calendar day) before this has passed. */
const startOfTodayUtc = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/**
 * Prisma filter for the app's challenge list: challenges still open (not closed by an admin and
 * not past their end date), plus any the user joined, which stay as their history.
 */
export const openOrJoinedChallengeWhere = (userId: string | null, now = new Date()) => {
  const open = {
    AND: [
      { OR: [{ status: null }, { NOT: { status: { equals: 'COMPLETED', mode: 'insensitive' as const } } }] },
      { OR: [{ endDate: null }, { endDate: { gte: startOfTodayUtc(now) } }] },
    ],
  };
  if (!userId) return open;
  return { OR: [open, { userChallenges: { some: { userId, status: JOIN_STATUS.JOINED } } }] };
};

type TimedChallenge = {
  status: string | null;
  scheduledAt: Date | null;
  startDate: Date | null;
  endDate: Date | null;
  /** Used for the last day when there is no end date (challenges the team saved with a length only). */
  durationDays?: number | null;
};

/** Where a challenge is in its timeline, so the app can split "Happening Now" from "Coming up". */
export const challengePhase = (challenge: TimedChallenge, now = new Date()): ChallengePhase => {
  if (isChallengeCompleted(challenge)) return 'ended';
  // The last day is a calendar day (the end date, or start + length); it runs until that day is over.
  // Without the length, a challenge saved with no end date never ended.
  const lastDay = challengeLastDay({ ...challenge, durationDays: challenge.durationDays ?? null });
  if (lastDay && Date.parse(`${lastDay}T23:59:59.999Z`) < now.getTime()) return 'ended';
  const start = challenge.scheduledAt ?? challenge.startDate;
  return start && start > now ? 'upcoming' : 'live';
};

/**
 * The challenge's last day (YYYY-MM-DD), the first on which it can be marked as completed; null
 * when it has no length (no end date or number of days).
 */
export const challengeLastDay = (challenge: Omit<TimedChallenge, 'status'> & { durationDays: number | null }): string | null => {
  if (challenge.endDate) return challenge.endDate.toISOString().slice(0, 10);
  const start = challenge.scheduledAt ?? challenge.startDate;
  if (!start || !challenge.durationDays) return null;
  return new Date(start.getTime() + (challenge.durationDays - 1) * 86_400_000).toISOString().slice(0, 10);
};

/** Whether the last day has begun somewhere on Earth (or the admin closed the challenge). */
export const canCompleteChallenge = (challenge: TimedChallenge & { durationDays: number | null }, now = new Date()): boolean => {
  const lastDay = challengeLastDay(challenge);
  return isChallengeCompleted(challenge) || !lastDay || Date.parse(`${lastDay}T00:00:00Z`) - 14 * 3_600_000 <= now.getTime();
};
