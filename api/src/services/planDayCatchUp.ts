import { prisma } from '../config/database.js';
import { calendarPlanDay, localDayKey, planLengthDays } from '../utils/planDays.js';
import { isValidTimeZone, localDateAndHour } from './missedActivityReminders.js';

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** `instant`'s date where the user's phone is, or its UTC date when the zone is unknown. */
const localDateOf = (instant: Date, timeZone: string | null): string =>
  timeZone ? localDateAndHour(instant, timeZone).date : instant.toISOString().slice(0, 10);

/** The time zone the user's phone last reported, if any. Best effort: UTC dates without it. */
const phoneTimeZone = async (userId: string): Promise<string | null> => {
  try {
    const setting = await prisma.appSetting.findUnique({ where: { id: `user:${userId}:timezone` }, select: { value: true } });
    return setting?.value && isValidTimeZone(setting.value) ? setting.value : null;
  } catch {
    return null;
  }
};

/** The date (where the user's phone is) a plan started on: its day 1. */
export const planStartedOn = async (userId: string, startedAt: Date): Promise<string> => localDateOf(startedAt, await phoneTimeZone(userId));

/**
 * A diet plan follows the calendar (user decision 2026-12-04): on the Nth date since it started the
 * user is on day N, whether or not they logged the days before. Moves the user's open plan forward
 * to that day; days they skipped stay unlogged. Never moves a plan back, so finishing today's meals
 * (which opens the next day tomorrow) still works, and a paused plan stays where it is.
 *
 * `sentDate` is the app's today (YYYY-MM-DD); a past date (Progress history) or none means today
 * where the user's phone is.
 */
export const catchUpDietPlanDay = async (userId: string, sentDate?: unknown): Promise<void> => {
  const plan = await prisma.userActiveDietPlan.findFirst({
    where: { userId, endedAt: null },
    orderBy: { startedAt: 'desc' },
    select: {
      id: true,
      startedAt: true,
      pausedAt: true,
      currentDay: true,
      diet: { select: { duration: true, dietPlanDays: { select: { _count: { select: { dietPlanMeals: true } } } } } },
    },
  });
  if (!plan?.diet || plan.pausedAt) return;

  // Days without meals aren't part of the menu (as in planDays.filledDays).
  const days = Array.isArray(plan.diet.dietPlanDays) ? plan.diet.dietPlanDays : [];
  const menuDays = days.filter((day) => (day._count?.dietPlanMeals ?? 0) > 0).length;
  if (!menuDays) return;
  const length = planLengthDays(plan.diet.duration, menuDays);

  const timeZone = await phoneTimeZone(userId);
  // localDayKey keeps a sent date only when it is today somewhere on Earth.
  const sent = typeof sentDate === 'string' && DAY_KEY.test(sentDate) ? sentDate : null;
  const today = sent && localDayKey(sent) === sent ? sent : localDateOf(new Date(), timeZone);

  const day = calendarPlanDay(localDateOf(plan.startedAt, timeZone), today, length);
  if (day <= plan.currentDay) return;
  // Only if nothing moved it meanwhile (another request, or the app finishing a day).
  await prisma.userActiveDietPlan.updateMany({
    where: { id: plan.id, currentDay: plan.currentDay },
    data: { currentDay: day, dayOpensOn: null },
  });
};
