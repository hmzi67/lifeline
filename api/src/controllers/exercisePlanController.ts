import { byFitnessLevel } from '../utils/planLevel.js';
import { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { cursorArgs, cursorPage } from '../utils/pagination.js';
import { canSee, FILLED_EXERCISE_PLANS, isAdminViewer, listedExercisePlans } from '../utils/contentStatus.js';
import { verifyAccessToken } from '../utils/accessToken.js';
import { parsePlanGoal, userGoalKey } from '../utils/planGoals.js';
import { limitationNotes, limitationsOf, plansForLimitations } from '../utils/planLimitations.js';
import { parsePlanGender, planGenderWhere, userGenderKey } from '../utils/planGender.js';

/** The signed-in app user's id; null for admins, guests and bad tokens. */
const appUserId = (req: Request): string | null => {
  if (isAdminViewer(req)) return null;
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    return verifyAccessToken(header.substring(7)).userId;
  } catch {
    return null;
  }
};

const userLimitations = async (userId: string | null): Promise<string[]> => {
  if (!userId) return [];
  const questionnaire = await prisma.questionnaire.findFirst({ where: { userId }, select: { physicalLimitations: true } });
  return limitationsOf(questionnaire?.physicalLimitations);
};

/**
 * For a signed-in app user: plans for their goal (or with no goal) and for their gender (or for
 * everyone), plus plans the user has started. Nothing is filtered for admins, guests, users
 * without a known goal or gender, or when no published plan would be left.
 */
const goalFilterFor = async (req: Request) => {
  const userId = appUserId(req);
  if (!userId) return {};

  const questionnaire = await prisma.questionnaire.findFirst({ where: { userId }, select: { goal: true, gender: true } });
  const goal = userGoalKey(questionnaire?.goal);
  const gender = userGenderKey(questionnaire?.gender);
  const forGoal = goal ? { OR: [{ goal }, { goal: null }] } : null;
  const forGender = gender ? planGenderWhere(gender) : null;
  // One of them keeps its plain form; both must hold together.
  const forUser = forGoal && forGender ? { AND: [forGoal, forGender] } : forGoal ?? forGender;
  if (!forUser) return {};
  if (!(await prisma.exercisePlan.count({ where: { ...FILLED_EXERCISE_PLANS, ...forUser } }))) return {};

  const started = await prisma.userActiveExercisePlan.findMany({ where: { userId }, select: { planId: true } });
  const startedPlans = { id: { in: started.map((s) => s.planId) } };
  return { OR: 'AND' in forUser ? [forUser, startedPlans] : [...forUser.OR, startedPlans] };
};

// Get all exercise plans
export const getAllExercisePlans = async (req: Request, res: Response): Promise<void> => {
  try {
    const exercisePlansPage = await prisma.exercisePlan.findMany({
      where: { ...listedExercisePlans(req), ...(await goalFilterFor(req)) },
      ...cursorArgs(req.query),
      orderBy: { id: 'asc' },
      include: {
        exercisePlanWeeks: {
          include: {
            exercisePlanSchedule: {
              include: {
                exercise: true
              }
            }
          }
        },
        // Counts only: these routes are public, so never list who is assigned.
        _count: { select: { userActiveExercisePlan: true } }
      }
    });
    const { items: exercisePlans, nextCursor } = cursorPage(exercisePlansPage, req.query);

    // Plans that suit the user's physical limitations, the most suitable first.
    const userId = appUserId(req);
    const limitations = await userLimitations(userId);
    const started = limitations.length
      ? await prisma.userActiveExercisePlan.findMany({ where: { userId: userId! }, select: { planId: true } })
      : [];

    // Plans at the user's fitness level first; a beginner sees advanced plans last.
    const fitness = userId ? await prisma.questionnaire.findFirst({ where: { userId }, select: { fitnessLevel: true } }) : null;
    const forLevel = byFitnessLevel(exercisePlans, fitness?.fitnessLevel);

    res.status(200).json({
      success: true,
      data: plansForLimitations(forLevel, limitations, started.map((s) => s.planId)),
      nextCursor,
      message: 'Exercise plans retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching exercise plans:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Get exercise plan by ID
export const getExercisePlanById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const exercisePlan = await prisma.exercisePlan.findUnique({
      where: { id },
      include: {
        exercisePlanWeeks: {
          include: {
            exercisePlanSchedule: {
              include: {
                exercise: true
              },
              orderBy: {
                orderIndex: 'asc'
              }
            }
          },
          orderBy: {
            weekNumber: 'asc'
          }
        }
      }
    });

    if (!exercisePlan || !canSee(req, exercisePlan)) {
      res.status(404).json({
        success: false,
        message: 'Exercise plan not found'
      });
      return;
    }

    const limitations = await userLimitations(appUserId(req));

    res.status(200).json({
      success: true,
      data: limitations.length ? { ...exercisePlan, limitationNotes: limitationNotes(exercisePlan, limitations) } : exercisePlan,
      message: 'Exercise plan retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching exercise plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Create exercise plan
export const createExercisePlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, description, image, level, durationWeeks } = req.body;

    if (!name) {
      res.status(400).json({
        success: false,
        message: 'Exercise plan name is required'
      });
      return;
    }

    let goal: string | null | undefined;
    let gender: string | null | undefined;
    try {
      goal = parsePlanGoal(req.body.goal);
      gender = parsePlanGender(req.body.gender);
    } catch (e) {
      res.status(400).json({ success: false, message: (e as Error).message });
      return;
    }

    const exercisePlan = await prisma.exercisePlan.create({
      data: {
        name,
        description: description || null,
        image: image || null,
        level: level || null,
        durationWeeks: durationWeeks || null,
        goal: goal ?? null,
        gender: gender ?? null
      }
    });

    res.status(201).json({
      success: true,
      data: exercisePlan,
      message: 'Exercise plan created successfully'
    });
  } catch (error) {
    console.error('Error creating exercise plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Update exercise plan
export const updateExercisePlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { name, description, image, level, durationWeeks } = req.body;

    const existingPlan = await prisma.exercisePlan.findUnique({
      where: { id }
    });

    if (!existingPlan) {
      res.status(404).json({
        success: false,
        message: 'Exercise plan not found'
      });
      return;
    }

    let goal: string | null | undefined;
    let gender: string | null | undefined;
    try {
      goal = parsePlanGoal(req.body.goal);
      gender = parsePlanGender(req.body.gender);
    } catch (e) {
      res.status(400).json({ success: false, message: (e as Error).message });
      return;
    }

    const updateData: any = {};
    if (goal !== undefined) updateData.goal = goal;
    if (gender !== undefined) updateData.gender = gender;
    if (name !== undefined) updateData.name = name;
    if (description !== undefined) updateData.description = description;
    if (image !== undefined) updateData.image = image;
    if (level !== undefined) updateData.level = level;
    if (durationWeeks !== undefined) updateData.durationWeeks = durationWeeks;

    const exercisePlan = await prisma.exercisePlan.update({
      where: { id },
      data: updateData
    });

    res.status(200).json({
      success: true,
      data: exercisePlan,
      message: 'Exercise plan updated successfully'
    });
  } catch (error) {
    console.error('Error updating exercise plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Delete exercise plan
export const deleteExercisePlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const existingPlan = await prisma.exercisePlan.findUnique({
      where: { id }
    });

    if (!existingPlan) {
      res.status(404).json({
        success: false,
        message: 'Exercise plan not found'
      });
      return;
    }

    // Weeks and workouts reference the plan without ON DELETE CASCADE, so a bare delete fails.
    // Refuse while users follow the plan or have progress on it; otherwise remove its content too.
    const [activeUsers, progressRows] = await Promise.all([
      prisma.userActiveExercisePlan.count({ where: { planId: id } }),
      prisma.userExerciseProgress.count({ where: { exerciseSchedule: { week: { planId: id } } } }),
    ]);
    if (activeUsers > 0 || progressRows > 0) {
      res.status(409).json({
        success: false,
        message: activeUsers > 0
          ? `This exercise plan is in use by ${activeUsers} user${activeUsers === 1 ? '' : 's'} and can't be deleted.`
          : "Users have progress on this exercise plan, so it can't be deleted."
      });
      return;
    }

    await prisma.$transaction([
      prisma.exercisePlanSchedule.deleteMany({ where: { week: { planId: id } } }),
      prisma.exercisePlanWeek.deleteMany({ where: { planId: id } }),
      prisma.exercisePlan.delete({ where: { id } }),
    ]);

    res.status(200).json({
      success: true,
      message: 'Exercise plan deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting exercise plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};
