import { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { AuthenticatedRequest } from '../types/middlewareTypes.js';
import { dayAfter, menuDayFor } from '../utils/planDays.js';
import { userCalorieTarget } from '../utils/portionScale.js';
import { adaptDay, dayLimit, isCurrentDate, loadDayIntake, mealKcal, openMenuDayId } from '../utils/dayFit.js';
import { catchUpDietPlanDay } from '../services/planDayCatchUp.js';

const prismaClient = prisma as any;

const getAuthenticatedUserId = (req: Request): string | null => {
  return (req as AuthenticatedRequest).user?.id || null;
};

const parseDateOnly = (value?: unknown): Date | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const todayDateOnly = (): Date => {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
};

const dateOnlyString = (date: Date): string => date.toISOString().slice(0, 10);

// GET /api/diet-meal-logs?date=YYYY-MM-DD
// Returns the user's logged meals for a given date (defaults to today)
export const getLoggedMeals = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const requestedDate = parseDateOnly(req.query.date) ?? todayDateOnly();

    const logs = await prismaClient.dietMealLog.findMany({
      where: {
        userId,
        date: requestedDate,
      },
      orderBy: {
        loggedAt: 'asc',
      },
      include: {
        meal: {
          include: {
            mealType: true,
            day: true,
          },
        },
      },
    });

    res.status(200).json({
      success: true,
      data: logs.map((log: any) => ({
        id: log.id,
        userId: log.userId,
        activePlanId: log.activePlanId,
        mealId: log.mealId,
        mealName: log.mealName || log.meal?.name || null,
        mealType: log.mealType || log.meal?.mealType?.name || null,
        calories: log.calories ?? log.meal?.calories ?? 0,
        date: dateOnlyString(log.date),
        loggedAt: log.loggedAt,
        meal: log.meal,
      })),
      message: 'Meal logs fetched successfully',
    });
  } catch (error) {
    console.error('Error fetching meal logs:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// POST /api/diet-meal-logs
// Logs a meal as consumed. Repeating the same meal for the same date is idempotent.
export const logMeal = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const { activePlanId, mealId, mealName, mealType, calories } = req.body;
    const logDate = parseDateOnly(req.body.date);

    if (!activePlanId || !mealId || !logDate) {
      res.status(400).json({
        success: false,
        message: 'activePlanId, mealId and valid date are required',
      });
      return;
    }

    // The plan follows the calendar: today's meals are today's plan day.
    await catchUpDietPlanDay(userId, req.body.date);
    const [activePlan, meal] = await Promise.all([
      prisma.userActiveDietPlan.findFirst({
        where: {
          id: String(activePlanId),
          userId,
          // Meals can't be logged against a deactivated plan.
          endedAt: null,
        },
      }),
      prisma.dietPlanMeal.findUnique({
        where: {
          id: String(mealId),
        },
        include: {
          // The day's meals give its portion factor.
          day: { include: { dietPlanMeals: { select: { id: true, calories: true, mealType: { select: { name: true } } } } } },
          mealType: true,
        },
      }),
    ]);

    if (!activePlan) {
      res.status(404).json({ success: false, message: 'Active diet plan not found for this user' });
      return;
    }

    if (!meal || meal.day.dietId !== activePlan.dietId) {
      res.status(404).json({ success: false, message: 'Meal does not belong to the active diet plan' });
      return;
    }

    // On the date a day was finished, the next day's meals wait until it opens.
    if (activePlan.dayOpensOn && dayAfter(dateOnlyString(logDate)).getTime() === activePlan.dayOpensOn.getTime()) {
      const days = await prisma.dietPlanDay.findMany({ where: { dietId: activePlan.dietId, dietPlanMeals: { some: {} } }, select: { id: true, dayNumber: true } });
      const finishedDay = menuDayFor(days, activePlan.currentDay - 1);
      if (finishedDay && finishedDay.id !== meal.day.id) {
        res.status(409).json({ success: false, code: 'PLAN_DAY_LOCKED', message: "Today's meals are done. The next day opens tomorrow." });
        return;
      }
    }

    // The meal as this user eats it, the same number the app showed: its day's portions fitted to
    // their daily calories and, on the day they are on today, the meals left made smaller when
    // other food ate into the day (utils/dayFit.ts). Only meals without calories take the app's number.
    const plan = await prisma.dietPlan.findUnique({
      where: { id: activePlan.dietId },
      select: { calories: true, duration: true, dietPlanDays: { select: { id: true, dayNumber: true, dietPlanMeals: { select: { id: true } } } } },
    });
    const target = await userCalorieTarget(userId);
    const dayKey = dateOnlyString(logDate);
    const onOpenDay = !!plan?.dietPlanDays && isCurrentDate(dayKey) && openMenuDayId(activePlan, plan.dietPlanDays, plan.duration, dayKey) === meal.day.id;
    const day = adaptDay({
      meals: meal.day.dietPlanMeals ?? [meal],
      target,
      limit: dayLimit(target, plan?.calories),
      intake: onOpenDay ? await loadDayIntake(userId, dayKey) : null,
      // Logging it again replaces its log, so it counts as not eaten yet.
      skipMealId: meal.id,
    });
    const mealCalories = meal.calories !== null ? mealKcal(day, meal) : Number.isFinite(Number(calories)) ? Number(calories) : null;

    const payload = {
      userId,
      activePlanId: activePlan.id,
      mealId: meal.id,
      mealName: typeof mealName === 'string' && mealName.trim() ? mealName.trim() : meal.name,
      mealType: typeof mealType === 'string' && mealType.trim() ? mealType.trim() : meal.mealType.name,
      calories: mealCalories,
      date: logDate,
    };

    const existing = await prismaClient.dietMealLog.findFirst({
      where: {
        userId,
        mealId: meal.id,
        date: logDate,
      },
    });

    const log = existing
      ? await prismaClient.dietMealLog.update({
          where: { id: existing.id },
          data: payload,
        })
      : await prismaClient.dietMealLog.create({
          data: payload,
        });

    res.status(existing ? 200 : 201).json({
      success: true,
      data: {
        ...log,
        date: dateOnlyString(log.date),
      },
      message: 'Meal logged successfully',
    });
  } catch (error) {
    console.error('Error logging meal:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// DELETE /api/diet-meal-logs/meal/:mealId/date/:date
// Removes the meal log (uncheck)
export const unlogMeal = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const { mealId, date } = req.params;
    const logDate = parseDateOnly(date);

    if (!mealId || !logDate) {
      res.status(400).json({ success: false, message: 'mealId and valid date are required' });
      return;
    }

    const result = await prismaClient.dietMealLog.deleteMany({
      where: {
        userId,
        mealId,
        date: logDate,
      },
    });

    res.status(200).json({
      success: true,
      data: { deleted: result.count },
      message: result.count > 0 ? 'Meal log removed successfully' : 'Meal was not logged',
    });
  } catch (error) {
    console.error('Error unlogging meal:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
