import { prisma } from '../config/database.js';
import { findActiveLicense, findFreeWeek } from './subscriptionAccessService.js';
import { toKg, toMeters } from '../utils/bodyUnits.js';

/** value × scale rounded to one decimal place (scale 100 turns metres into cm). */
const roundTo = (value: number | null, scale: number): number | null =>
  value === null ? null : Math.round(value * scale * 10) / 10;

/** "Recent activity" in the admin's user details covers this many days. */
export const ACTIVITY_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

const latestOf = (...dates: (Date | null | undefined)[]): Date | null =>
  dates.reduce<Date | null>((latest, d) => (d && (!latest || d > latest) ? d : latest), null);

/**
 * When each user was last seen. `last_active_at` is only saved since 2026-12-02, so for people
 * not seen since then this falls back to the newest sign-in/refresh token or logged entry.
 */
export const lastSeenByUser = async (userIds: string[]): Promise<Map<string, Date>> => {
  const seen = new Map<string, Date>();
  if (userIds.length === 0) return seen;
  const where = { userId: { in: userIds } };
  const note = (rows: { userId: string | null; _max: Record<string, Date | null> }[]) => {
    for (const row of rows) {
      const date = latestOf(...Object.values(row._max));
      if (!row.userId || !date) continue;
      const known = seen.get(row.userId);
      if (!known || date > known) seen.set(row.userId, date);
    }
  };
  const groups = await Promise.all([
    prisma.refreshToken.groupBy({ by: ['userId'], where, _max: { createdAt: true } }),
    prisma.dietMealLog.groupBy({ by: ['userId'], where, _max: { loggedAt: true } }),
    prisma.foodLog.groupBy({ by: ['userId'], where, _max: { loggedAt: true } }),
    prisma.weightLog.groupBy({ by: ['userId'], where, _max: { loggedAt: true } }),
    prisma.waterIntakeLog.groupBy({ by: ['userId'], where, _max: { loggedAt: true } }),
    prisma.medicationIntake.groupBy({ by: ['userId'], where, _max: { recordedAt: true } }),
    prisma.userMeditationLog.groupBy({ by: ['userId'], where, _max: { completedAt: true } }),
  ]);
  for (const rows of groups) note(rows as any);
  return seen;
};

/** Fills `lastActiveAt` from the other signs of use when it was never saved (see lastSeenByUser). */
export const withLastSeen = async <T extends { id: string; lastActiveAt: Date | null }>(users: T[]): Promise<T[]> => {
  const missing = users.filter((u) => !u.lastActiveAt).map((u) => u.id);
  if (missing.length === 0) return users;
  const seen = await lastSeenByUser(missing);
  return users.map((u) => (u.lastActiveAt ? u : { ...u, lastActiveAt: seen.get(u.id) ?? null }));
};

/** Whole years between the date of birth and now; null when unknown or not believable. */
export const ageOn = (dateOfBirth: Date | null | undefined, now: Date): number | null => {
  if (!dateOfBirth) return null;
  let age = now.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const beforeBirthday = now.getUTCMonth() < dateOfBirth.getUTCMonth()
    || (now.getUTCMonth() === dateOfBirth.getUTCMonth() && now.getUTCDate() < dateOfBirth.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 && age < 130 ? age : null;
};

export type SignInMethod = 'email' | 'google' | 'apple';

/** Everything the admin's user details pop-up shows about one user, or null if there is no such user. */
export const getAdminUserDetails = async (userId: string, now = new Date()) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      displayName: true,
      phone: true,
      password: true,
      googleId: true,
      subject: true,
      isEmailVerified: true,
      createdAt: true,
      lastActiveAt: true,
      trialUsedAt: true,
      role: { select: { name: true } },
      referredByCode: { select: { code: true } },
      referralUsages: { orderBy: { usedAt: 'desc' }, take: 1, select: { usedAt: true, referralCode: { select: { code: true } } } },
      referralCodes: { orderBy: { createdAt: 'desc' }, select: { code: true, currentUses: true, maxUses: true, isActive: true } },
      onboardingProgress: { select: { isComplete: true, completedAt: true, lastRoute: true } },
    },
  });
  if (!user) return null;

  const since = new Date(now.getTime() - ACTIVITY_DAYS * DAY_MS);
  const sinceDate = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()));

  const [answers, latestWeight, license, latestPayment, freeWeek, dietPlan, exercisePlan, lastSeen, counts] = await Promise.all([
    prisma.questionnaire.findFirst({
      where: { userId },
      select: {
        gender: true, dateOfBirth: true, height: true, heightUnit: true, weight: true, weightUnit: true, goalWeight: true,
        goal: true, dietType: true, isDiabetic: true, allergenFood: true, fitnessLevel: true, bodyFocusArea: true,
        physicalLimitations: true, motivationFor: true,
      },
    }),
    prisma.weightLog.findFirst({ where: { userId }, orderBy: { date: 'desc' }, select: { weight: true, unit: true, date: true } }),
    findActiveLicense(userId, now),
    // The newest completed payment; only when there is none, the newest attempt (a checkout left pending, a failure).
    prisma.subscriptionPayment.findMany({
      where: { userId },
      orderBy: { createdAt: { sort: 'desc', nulls: 'last' } },
      take: 20,
      select: { planName: true, amount: true, method: true, status: true, createdAt: true, currentPeriodEnd: true },
    }).then((payments) => payments.find((p) => p.status?.toUpperCase() === 'COMPLETED') ?? payments[0] ?? null),
    findFreeWeek(user.email, now),
    prisma.userActiveDietPlan.findFirst({
      where: { userId, endedAt: null },
      orderBy: { startedAt: 'desc' },
      select: { currentDay: true, startedAt: true, pausedAt: true, diet: { select: { name: true, duration: true } } },
    }),
    prisma.userActiveExercisePlan.findFirst({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      select: { currentWeek: true, startedAt: true, pausedAt: true, plan: { select: { name: true, durationWeeks: true } } },
    }),
    user.lastActiveAt ? Promise.resolve(new Map<string, Date>()) : lastSeenByUser([userId]),
    Promise.all([
      prisma.dietMealLog.count({ where: { userId, date: { gte: sinceDate } } }),
      prisma.foodLog.count({ where: { userId, date: { gte: sinceDate } } }),
      prisma.waterIntakeLog.count({ where: { userId, date: { gte: sinceDate } } }),
      prisma.sleepLog.count({ where: { userId, date: { gte: sinceDate } } }),
      prisma.weightLog.count({ where: { userId, date: { gte: sinceDate } } }),
      prisma.fastingLog.count({ where: { userId, date: { gte: sinceDate } } }),
      prisma.medicationIntake.count({ where: { userId, date: { gte: sinceDate }, status: 'TAKEN' } }),
      prisma.userMeditationLog.count({ where: { userId, completedAt: { gte: since } } }),
      prisma.userExerciseProgress.count({ where: { userId, completedAt: { gte: since } } }),
      prisma.userChallenge.count({ where: { userId } }),
    ]),
  ]);

  const signInMethods: SignInMethod[] = [];
  if (user.password) signInMethods.push('email');
  if (user.googleId) signInMethods.push('google');
  if (user.subject) signInMethods.push('apple');

  const [meals, foods, water, sleep, weights, fasts, medicationDoses, meditations, workouts, challenges] = counts;

  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    phone: user.phone,
    role: user.role?.name ?? null,
    isEmailVerified: user.isEmailVerified,
    signedUpAt: user.createdAt,
    signInMethods,
    lastActiveAt: user.lastActiveAt ?? lastSeen.get(userId) ?? null,
    onboarding: user.onboardingProgress,
    profile: answers && {
      ...answers,
      age: ageOn(answers.dateOfBirth, now),
      // Stored as cm/kg with the user's own entry ("5.8ft", "173lbs") in the unit field; older rows hold bare units.
      heightCm: roundTo(toMeters(answers.height, answers.heightUnit), 100),
      weightKg: roundTo(toKg(answers.weight, answers.weightUnit), 1),
      latestWeight: latestWeight && { ...latestWeight, kg: roundTo(toKg(latestWeight.weight, latestWeight.unit), 1) },
    },
    subscription: {
      vip: Boolean(license),
      vipUntil: license?.expiresAt ?? null,
      cancelsAtPeriodEnd: license?.payment?.cancelAtPeriodEnd ?? false,
      method: license?.payment?.method ?? null,
      latestPayment: latestPayment && { ...latestPayment, amount: latestPayment.amount === null ? null : Number(latestPayment.amount) },
      freeWeek,
      trialUsedAt: user.trialUsedAt,
    },
    activeDietPlan: dietPlan && {
      name: dietPlan.diet.name,
      duration: dietPlan.diet.duration,
      currentDay: dietPlan.currentDay,
      startedAt: dietPlan.startedAt,
      pausedAt: dietPlan.pausedAt,
    },
    activeExercisePlan: exercisePlan && {
      name: exercisePlan.plan.name,
      durationWeeks: exercisePlan.plan.durationWeeks,
      currentWeek: exercisePlan.currentWeek,
      startedAt: exercisePlan.startedAt,
      pausedAt: exercisePlan.pausedAt,
    },
    referral: {
      usedCode: user.referredByCode?.code ?? user.referralUsages[0]?.referralCode.code ?? null,
      ownCodes: user.referralCodes,
    },
    activity: {
      days: ACTIVITY_DAYS,
      meals, foods, water, sleep, weights, fasts, medicationDoses, meditations, workouts, challenges,
    },
  };
};

export type AdminUserDetails = NonNullable<Awaited<ReturnType<typeof getAdminUserDetails>>>;
