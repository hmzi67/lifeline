import { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { cursorArgs, cursorPage } from '../utils/pagination.js';
import { canSee, FILLED_EXERCISE_PLANS, isAdminViewer, listedExercisePlans } from '../utils/contentStatus.js';
import { verifyAccessToken } from '../utils/accessToken.js';
import { parsePlanGoal, userGoalKey } from '../utils/planGoals.js';
import { limitationNotes, userLimitationsOf } from '../utils/planLimitations.js';
import { rankPlansFor } from '../utils/planRanking.js';
import { userBmiBand } from '../utils/bmiBand.js';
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

/** The onboarding answers plan lists are matched to. */
const VIEWER_ANSWERS = {
  goal: true,
  gender: true,
  fitnessLevel: true,
  physicalLimitations: true,
  bodyFocusArea: true,
  weight: true,
  weightUnit: true,
  height: true,
  heightUnit: true,
} as const;

const viewerAnswers = async (userId: string | null) =>
  userId ? prisma.questionnaire.findFirst({ where: { userId }, select: VIEWER_ANSWERS }) : null;

type ViewerAnswers = Awaited<ReturnType<typeof viewerAnswers>>;

/** Goals an exercise plan can be for. The others (modify_diet, intermittent_fasting) are about diet. */
const EXERCISE_GOALS = new Set(['weight_loss', 'weight_gain', 'build_muscle', 'manage_stress']);

/** The user's goal when it is one exercise plans are made for; null for diet-only goals and none. */
const exerciseGoalOf = (answers: ViewerAnswers) => {
  const goal = userGoalKey(answers?.goal);
  return goal && EXERCISE_GOALS.has(goal) ? goal : null;
};

/**
 * For a signed-in app user: plans for their exercise goal (or with no goal) and for their gender
 * (or for everyone), plus plans the user has started. When no published plan fits both, gender
 * alone; when none fits that either, everything. A diet-only goal is no exercise goal: those users
 * are filtered by gender only (the ranking puts plans without a goal first). Nothing is filtered
 * for admins, guests, or users without a known goal or gender.
 */
const goalFilterFor = async (userId: string | null, answers: ViewerAnswers) => {
  if (!userId) return {};

  const goal = exerciseGoalOf(answers);
  const gender = userGenderKey(answers?.gender);
  const forGoal = goal ? { OR: [{ goal }, { goal: null }] } : null;
  const forGender = gender ? planGenderWhere(gender) : null;
  // Tried in turn; one of them keeps its plain form, and with both they must hold together.
  const steps = [forGoal && forGender ? { AND: [forGoal, forGender] } : forGoal, forGender].filter(
    (step): step is NonNullable<typeof step> => !!step,
  );

  for (const forUser of steps) {
    if (!(await prisma.exercisePlan.count({ where: { ...FILLED_EXERCISE_PLANS, ...forUser } }))) continue;
    const started = await startedPlanIds(userId);
    const startedPlans = { id: { in: started } };
    return { OR: 'AND' in forUser ? [forUser, startedPlans] : [...forUser.OR, startedPlans] };
  }
  return {};
};

const startedPlanIds = async (userId: string | null): Promise<string[]> => {
  if (!userId) return [];
  const started = await prisma.userActiveExercisePlan.findMany({ where: { userId }, select: { planId: true } });
  return started.map((s) => s.planId);
};

// Get all exercise plans
export const getAllExercisePlans = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = appUserId(req);
    const answers = await viewerAnswers(userId);
    // shortcut: plans are ranked within the page (100 by default, ordered by id), not across the
    // whole catalog; with more published plans than one page, rank in the database or read them all.
    const exercisePlansPage = await prisma.exercisePlan.findMany({
      where: { ...listedExercisePlans(req), ...(await goalFilterFor(userId, answers)) },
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

    // Ranked for the user (utils/planRanking): limitations, goal, fitness level, focus areas.
    const limitations = userLimitationsOf(answers);
    const ranked = userId
      ? rankPlansFor(exercisePlans, {
          fitnessLevel: answers?.fitnessLevel,
          focusAreas: answers?.bodyFocusArea,
          preferNoGoal: !exerciseGoalOf(answers),
          goal: userGoalKey(answers?.goal),
          underweight: userBmiBand(answers) === 'underweight',
          limitations,
          startedIds: limitations.length ? await startedPlanIds(userId) : [],
        })
      : exercisePlans;

    res.status(200).json({
      success: true,
      data: ranked,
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

    const limitations = userLimitationsOf(await viewerAnswers(appUserId(req)));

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
