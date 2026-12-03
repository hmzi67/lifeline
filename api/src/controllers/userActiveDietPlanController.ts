import { Prisma } from '@prisma/client';
import { prisma } from '../config/database.js';
import { Request, Response } from 'express';
import { isPublished } from '../utils/contentStatus.js';
import { dayAfter, dayKeyOf, filledDays, finishedPlanDays, localDayKey, openPlanDay, planLengthDays } from '../utils/planDays.js';
import { withMealsInTimeOrder } from '../utils/mealOrder.js';
import { catchUpDietPlanDay, planStartedOn } from '../services/planDayCatchUp.js';
import { userCalorieTarget } from '../utils/portionScale.js';
import { AdaptedDay, adaptDay, dayLimit, fitPlanWithDays, loadDayIntake, openMenuDayId } from '../utils/dayFit.js';
import { userExcludedFoods, withExcludedNote } from '../services/planAllergens.js';
import { forExclusions } from '../utils/planFit.js';

/** The user's current plan: the one not ended. A unique index keeps it to one per user. */
const openPlanWhere = (userId: string) => ({ userId, endedAt: null });

const planInclude = {
  user: { select: { id: true, email: true, username: true } },
  diet: true,
} as const;

// Get user's active diet plan
export const getUserActiveDietPlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const { userId } = req.params;
    // The plan follows the calendar: on its Nth date the user is on day N.
    await catchUpDietPlanDay(userId, req.query?.date);

    const activePlan = await prisma.userActiveDietPlan.findFirst({
      where: openPlanWhere(userId),
      orderBy: { startedAt: 'desc' },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true
          }
        },
        diet: {
          include: {
            dietPlanDays: {
              include: {
                dietPlanMeals: {
                  include: {
                    mealType: true
                  }
                }
              },
              orderBy: {
                dayNumber: 'asc'
              }
            }
          }
        }
      }
    });

    if (!activePlan) {
      res.status(404).json({
        success: false,
        message: 'No active diet plan found for this user'
      });
      return;
    }

    // The plan as this user eats it: each day's portions fitted to their daily calories, and the
    // day they are on (at ?date=YYYY-MM-DD, their today; the server's without it) adapted to what
    // they ate, so the meals left still fit the day. Logging a meal stores the same number.
    const target = await userCalorieTarget(userId);
    let adapted: { dayId: string; day: AdaptedDay } | null = null;
    let dayNote: string | null = null;
    if (activePlan.diet) {
      const dayKey = localDayKey(req.query?.date);
      const dayId = openMenuDayId(activePlan, activePlan.diet.dietPlanDays, activePlan.diet.duration, dayKey);
      const openDay = activePlan.diet.dietPlanDays.find((day) => day.id === dayId);
      if (openDay) {
        const day = adaptDay({ meals: openDay.dietPlanMeals, target, limit: dayLimit(target, activePlan.diet.calories), intake: await loadDayIntake(userId, dayKey) });
        adapted = { dayId: openDay.id, day };
        dayNote = day.dayNote;
      }
    }
    // The days before today's whose meals were all eaten (skipped days aren't), for the day strip.
    // Best effort: without it the app falls back to ticking every earlier day.
    let finishedDays: number[] | undefined;
    if (activePlan.diet && activePlan.startedAt) {
      try {
        const dayKey = localDayKey(req.query?.date);
        const length = planLengthDays(activePlan.diet.duration, filledDays(activePlan.diet.dietPlanDays).length);
        const [startedOn, logs] = await Promise.all([
          planStartedOn(userId, activePlan.startedAt),
          prisma.dietMealLog.findMany({ where: { activePlanId: activePlan.id }, select: { mealId: true, date: true } }),
        ]);
        finishedDays = finishedPlanDays(activePlan.diet.dietPlanDays, startedOn, openPlanDay(activePlan, dayKey, length), logs, activePlan.diet.duration);
      } catch (error) {
        console.error('Error working out finished plan days:', error);
      }
    }
    const fitted = activePlan.diet ? fitPlanWithDays(activePlan.diet, target, adapted) : null;
    // With a note on each meal that holds a food the user excludes, and on the plan.
    const excluded = await userExcludedFoods(userId);
    const diet = fitted && excluded.length
      ? {
          ...forExclusions([fitted], excluded)[0],
          dietPlanDays: fitted.dietPlanDays.map((day) => ({ ...day, dietPlanMeals: day.dietPlanMeals.map((meal) => withExcludedNote(meal, excluded)) })),
        }
      : fitted;

    res.status(200).json({
      success: true,
      // Each day's meals in the order they are eaten (breakfast first), as the app lists them.
      // dayNote: why today's meals are smaller (or that they won't fit), for the plan screen.
      data: diet
        ? { ...activePlan, diet: { ...diet, dietPlanDays: withMealsInTimeOrder(diet.dietPlanDays ?? []) }, dayNote, dayNoteFor: adapted?.dayId ?? null, finishedDays }
        : activePlan,
      message: 'Active diet plan retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching active diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Start a new active diet plan
export const startActiveDietPlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const { userId, dietId, currentDay } = req.body;
    // The app sends this after the user agreed to deactivate their current plan.
    const replaceActive = req.body?.replaceActive === true;

    if (!userId || !dietId) {
      res.status(400).json({
        success: false,
        message: 'User ID and diet ID are required'
      });
      return;
    }

    // Verify user exists
    const user = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (!user) {
      res.status(404).json({
        success: false,
        message: 'User not found'
      });
      return;
    }

    // Verify diet plan exists
    const diet = await prisma.dietPlan.findUnique({
      where: { id: dietId }
    });

    if (!diet || !isPublished(diet)) {
      res.status(404).json({
        success: false,
        message: 'Diet plan not found'
      });
      return;
    }

    // One plan at a time (paused plans count: they can be resumed).
    const existingActivePlan = await prisma.userActiveDietPlan.findFirst({
      where: openPlanWhere(userId),
      orderBy: { startedAt: 'desc' },
      include: { diet: { select: { id: true, name: true } } },
    });

    if (existingActivePlan && existingActivePlan.dietId === dietId) {
      // Already following this plan: nothing to start.
      const plan = await prisma.userActiveDietPlan.findUnique({ where: { id: existingActivePlan.id }, include: planInclude });
      res.status(200).json({ success: true, data: plan, message: 'This diet plan is already active' });
      return;
    }

    if (existingActivePlan && !replaceActive) {
      res.status(409).json({
        success: false,
        code: 'ACTIVE_DIET_PLAN_EXISTS',
        message: `You're already following "${existingActivePlan.diet?.name ?? 'another diet plan'}". Deactivate it to start this one.`,
        data: {
          activePlan: {
            id: existingActivePlan.id,
            dietId: existingActivePlan.dietId,
            dietName: existingActivePlan.diet?.name ?? null,
            currentDay: existingActivePlan.currentDay,
            startedAt: existingActivePlan.startedAt,
          },
        },
      });
      return;
    }

    // End the old plan and start the new one together, so the user is never left with none or two.
    const now = new Date();
    const activePlan = await prisma.$transaction(async (tx) => {
      if (existingActivePlan) {
        await tx.userActiveDietPlan.updateMany({ where: openPlanWhere(userId), data: { endedAt: now } });
      }
      return tx.userActiveDietPlan.create({
        data: {
          userId,
          dietId,
          currentDay: currentDay || 1,
          startedAt: now
        },
        include: planInclude
      });
    });

    res.status(201).json({
      success: true,
      data: activePlan,
      message: 'Active diet plan started successfully'
    });
  } catch (error) {
    // Two starts at once: the one-open-plan-per-user index rejects the second.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      res.status(409).json({
        success: false,
        code: 'ACTIVE_DIET_PLAN_EXISTS',
        message: 'You already have an active diet plan. Deactivate it to start this one.'
      });
      return;
    }
    console.error('Error starting active diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Pause active diet plan
export const pauseActiveDietPlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const activePlan = await prisma.userActiveDietPlan.findUnique({
      where: { id }
    });

    if (!activePlan) {
      res.status(404).json({
        success: false,
        message: 'Active diet plan not found'
      });
      return;
    }

    if (activePlan.endedAt) {
      res.status(400).json({ success: false, message: 'This diet plan has been deactivated' });
      return;
    }

    if (activePlan.pausedAt) {
      res.status(400).json({
        success: false,
        message: 'Diet plan is already paused'
      });
      return;
    }

    const updatedPlan = await prisma.userActiveDietPlan.update({
      where: { id },
      data: {
        pausedAt: new Date()
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true
          }
        },
        diet: true
      }
    });

    res.status(200).json({
      success: true,
      data: updatedPlan,
      message: 'Active diet plan paused successfully'
    });
  } catch (error) {
    console.error('Error pausing active diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Resume active diet plan
export const resumeActiveDietPlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const activePlan = await prisma.userActiveDietPlan.findUnique({
      where: { id }
    });

    if (!activePlan) {
      res.status(404).json({
        success: false,
        message: 'Active diet plan not found'
      });
      return;
    }

    if (activePlan.endedAt) {
      res.status(400).json({ success: false, message: 'This diet plan has been deactivated' });
      return;
    }

    if (!activePlan.pausedAt) {
      res.status(400).json({
        success: false,
        message: 'Diet plan is not paused'
      });
      return;
    }

    const updatedPlan = await prisma.userActiveDietPlan.update({
      where: { id },
      data: {
        pausedAt: null
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true
          }
        },
        diet: true
      }
    });

    res.status(200).json({
      success: true,
      data: updatedPlan,
      message: 'Active diet plan resumed successfully'
    });
  } catch (error) {
    console.error('Error resuming active diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Update current day
export const updateCurrentDay = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const currentDay = Math.floor(Number(req.body.currentDay));

    if (!Number.isFinite(currentDay) || currentDay < 1) {
      res.status(400).json({
        success: false,
        message: 'Current day is required'
      });
      return;
    }

    let activePlan = await prisma.userActiveDietPlan.findUnique({
      where: { id }
    });

    if (!activePlan) {
      res.status(404).json({
        success: false,
        message: 'Active diet plan not found'
      });
      return;
    }
    // Compare with today's day by the calendar, not a day the user skipped.
    if (!activePlan.endedAt) {
      await catchUpDietPlanDay(activePlan.userId, req.body.date);
      activePlan = (await prisma.userActiveDietPlan.findUnique({ where: { id } })) ?? activePlan;
    }

    // A plan moves on one day per calendar date. Going back (start again, or a meal unticked after
    // the day was finished) opens that day straight away.
    let dayOpensOn: Date | null = null;
    if (currentDay === activePlan.currentDay) {
      dayOpensOn = activePlan.dayOpensOn;
    } else if (currentDay > activePlan.currentDay) {
      const today = localDayKey(req.body.date);
      if (currentDay > activePlan.currentDay + 1) {
        res.status(409).json({ success: false, code: 'PLAN_DAY_LOCKED', message: 'Finish the current day first.' });
        return;
      }
      if (activePlan.dayOpensOn && dayKeyOf(activePlan.dayOpensOn) > today) {
        res.status(409).json({ success: false, code: 'PLAN_DAY_LOCKED', message: `Day ${activePlan.currentDay} opens tomorrow.` });
        return;
      }
      dayOpensOn = dayAfter(today);
    }
    // Going back (start again, or unticking a meal of a day finished today) restarts the calendar so
    // today is that day; otherwise the plan would jump forward again on the next read.
    const startedAt = currentDay < activePlan.currentDay ? new Date(Date.now() - (currentDay - 1) * 86_400_000) : undefined;

    const updatedPlan = await prisma.userActiveDietPlan.update({
      where: { id },
      data: { currentDay, dayOpensOn, ...(startedAt ? { startedAt } : {}) },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true
          }
        },
        diet: true
      }
    });

    res.status(200).json({
      success: true,
      data: updatedPlan,
      message: 'Current day updated successfully'
    });
  } catch (error) {
    console.error('Error updating current day:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Deactivate (end) the plan. Unlike delete, its meal logs stay as history.
export const endActiveDietPlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const activePlan = await prisma.userActiveDietPlan.findUnique({ where: { id } });
    if (!activePlan) {
      res.status(404).json({ success: false, message: 'Active diet plan not found' });
      return;
    }

    const updatedPlan = activePlan.endedAt
      ? await prisma.userActiveDietPlan.findUnique({ where: { id }, include: planInclude })
      : await prisma.userActiveDietPlan.update({ where: { id }, data: { endedAt: new Date() }, include: planInclude });

    res.status(200).json({
      success: true,
      data: updatedPlan,
      message: 'Diet plan deactivated'
    });
  } catch (error) {
    console.error('Error deactivating diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Delete active diet plan
export const deleteActiveDietPlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const activePlan = await prisma.userActiveDietPlan.findUnique({
      where: { id }
    });

    if (!activePlan) {
      res.status(404).json({
        success: false,
        message: 'Active diet plan not found'
      });
      return;
    }

    await prisma.userActiveDietPlan.delete({
      where: { id }
    });

    res.status(200).json({
      success: true,
      message: 'Active diet plan deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting active diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};
