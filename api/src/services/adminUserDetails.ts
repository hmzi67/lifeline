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

export type ActivityKind =
  | 'meal' | 'food' | 'water' | 'sleep' | 'weight' | 'fast' | 'medication' | 'meditation' | 'workout' | 'challenge';

export interface ActivityItem {
  kind: ActivityKind;
  at: Date;
  title: string;
  detail: string | null;
}

/** The most entries the admin's activity list returns. */
export const ACTIVITY_LIMIT = 200;

const joinDetail = (...parts: (string | number | null | undefined | false)[]) =>
  parts.filter((p) => p !== null && p !== undefined && p !== false && p !== '').join(' · ') || null;

const hoursAndMinutes = (minutes: number | null | undefined) => {
  if (!minutes || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
};

const kcal = (calories: number | null | undefined) => (calories ? `${calories} kcal` : null);

/** Everything the user logged in the last ACTIVITY_DAYS days, newest first (the admin's View Activity list). */
export const getAdminUserActivity = async (userId: string, now = new Date()): Promise<ActivityItem[]> => {
  const since = new Date(now.getTime() - ACTIVITY_DAYS * DAY_MS);
  const sinceDate = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()));
  const take = ACTIVITY_LIMIT;
  const byDate = { userId, date: { gte: sinceDate } };

  const [meals, foods, water, sleep, weights, fasts, doses, meditations, workouts, challenges] = await Promise.all([
    prisma.dietMealLog.findMany({
      where: byDate, orderBy: { loggedAt: 'desc' }, take,
      select: { mealName: true, mealType: true, calories: true, loggedAt: true, meal: { select: { name: true } } },
    }),
    prisma.foodLog.findMany({
      where: byDate, orderBy: { loggedAt: 'desc' }, take,
      select: { name: true, mealType: true, calories: true, source: true, loggedAt: true },
    }),
    prisma.waterIntakeLog.findMany({
      where: byDate, orderBy: [{ date: 'desc' }, { loggedAt: 'desc' }], take,
      select: { amount: true, unit: true, drinkType: true, date: true, loggedAt: true },
    }),
    prisma.sleepLog.findMany({
      where: byDate, orderBy: { date: 'desc' }, take,
      select: { durationMinutes: true, sleepQuality: true, date: true },
    }),
    prisma.weightLog.findMany({
      where: byDate, orderBy: { date: 'desc' }, take,
      select: { weight: true, unit: true, date: true, loggedAt: true },
    }),
    prisma.fastingLog.findMany({
      where: byDate, orderBy: { date: 'desc' }, take,
      select: { durationMinutes: true, targetMinutes: true, status: true, date: true, startedAt: true },
    }),
    prisma.medicationIntake.findMany({
      where: byDate, orderBy: { recordedAt: 'desc' }, take,
      select: { status: true, doseIndex: true, recordedAt: true, medication: { select: { name: true, dose: true } } },
    }),
    prisma.userMeditationLog.findMany({
      where: { userId, completedAt: { gte: since } }, orderBy: { completedAt: 'desc' }, take,
      select: { durationSeconds: true, completedAt: true, meditation: { select: { name: true } } },
    }),
    prisma.userExerciseProgress.findMany({
      where: { userId, completedAt: { gte: since } }, orderBy: { completedAt: 'desc' }, take,
      select: {
        completedAt: true, progressPercent: true,
        exerciseSchedule: { select: { sets: true, reps: true, duration: true, exercise: { select: { name: true } } } },
      },
    }),
    prisma.userChallenge.findMany({
      where: { userId, OR: [{ joinedAt: { gte: since } }, { requestedAt: { gte: since } }, { completedAt: { gte: since } }] },
      orderBy: { requestedAt: { sort: 'desc', nulls: 'last' } }, take,
      select: { status: true, joinedAt: true, requestedAt: true, completedAt: true, challenge: { select: { name: true } } },
    }),
  ]);

  const items: ActivityItem[] = [
    ...meals.map((m) => ({
      kind: 'meal' as const, at: m.loggedAt,
      title: `Plan meal: ${m.mealName || m.meal?.name || 'meal'}`,
      detail: joinDetail(m.mealType, kcal(m.calories)),
    })),
    ...foods.map((f) => ({
      kind: 'food' as const, at: f.loggedAt,
      title: `Food: ${f.name}`,
      detail: joinDetail(f.mealType, kcal(f.calories), f.source),
    })),
    ...water.flatMap((w) => (w.loggedAt ?? w.date ? [{
      kind: 'water' as const, at: (w.loggedAt ?? w.date) as Date,
      title: `Water: ${w.amount ?? '?'}${w.unit ? ` ${w.unit}` : ''}`,
      // A plain "water" drink type would only repeat the title.
      detail: joinDetail(w.drinkType?.toLowerCase() === 'water' ? null : w.drinkType),
    }] : [])),
    ...sleep.flatMap((s) => (s.date ? [{
      kind: 'sleep' as const, at: s.date,
      title: `Sleep: ${hoursAndMinutes(s.durationMinutes) ?? 'logged'}`,
      detail: joinDetail(s.sleepQuality),
    }] : [])),
    ...weights.map((w) => ({
      kind: 'weight' as const, at: w.loggedAt ?? w.date,
      title: `Weigh-in: ${w.weight}${w.unit ? ` ${w.unit}` : ' kg'}`,
      detail: null,
    })),
    ...fasts.flatMap((f) => (f.startedAt ?? f.date ? [{
      kind: 'fast' as const, at: (f.startedAt ?? f.date) as Date,
      title: `Fast: ${hoursAndMinutes(f.durationMinutes) ?? (f.status ? f.status.toLowerCase() : 'logged')}`,
      detail: joinDetail(f.targetMinutes ? `target ${hoursAndMinutes(f.targetMinutes)}` : null, f.durationMinutes ? f.status?.toLowerCase() : null),
    }] : [])),
    ...doses.map((d) => ({
      kind: 'medication' as const, at: d.recordedAt,
      title: `${d.status === 'TAKEN' ? 'Took' : 'Skipped'} ${d.medication?.name || 'medicine'}`,
      detail: joinDetail(d.medication?.dose, `dose ${d.doseIndex + 1}`),
    })),
    ...meditations.map((m) => ({
      kind: 'meditation' as const, at: m.completedAt,
      title: `Meditation: ${m.meditation?.name || 'session'}`,
      detail: joinDetail(m.durationSeconds ? `${Math.max(1, Math.round(m.durationSeconds / 60))} min` : null),
    })),
    ...workouts.flatMap((w) => (w.completedAt ? [{
      kind: 'workout' as const, at: w.completedAt,
      title: `Workout: ${w.exerciseSchedule?.exercise?.name || 'exercise'}`,
      detail: joinDetail(
        w.exerciseSchedule?.sets && w.exerciseSchedule.reps ? `${w.exerciseSchedule.sets} × ${w.exerciseSchedule.reps}` : null,
        w.exerciseSchedule?.duration,
      ),
    }] : [])),
    ...challenges.flatMap((c) => {
      const at = c.completedAt ?? c.joinedAt ?? c.requestedAt;
      // requested_at was filled in for old rows by a later migration: judge the entry by the date shown.
      return at && at >= since ? [{
        kind: 'challenge' as const, at,
        title: `Challenge: ${c.challenge?.name || 'challenge'}`,
        detail: c.status.toLowerCase().replace(/_/g, ' '),
      }] : [];
    }),
  ];

  return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, ACTIVITY_LIMIT);
};
