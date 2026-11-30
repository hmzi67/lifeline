import { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { portionFactor, scalePlan, userCalorieTarget, viewerUserId } from '../utils/portionScale.js';
import { AdaptedDay, adaptDay, currentDayIntake, dayFactor, dayLimit, fitMeal } from '../utils/dayFit.js';
import { refreshPlanAllergens } from '../services/planAllergens.js';

type DayMeal = { id: string; calories: number | null };
type ViewedMeal = { id: string; calories: number | null; day: { diet: { calories: number | null }; dietPlanMeals?: DayMeal[] } };

/**
 * A meal (with its day and plan) as the signed-in app user eats it: fitted with its day's own
 * factor (`dayMeals` are the whole day), and adapted when `adapted` is the day they are on today.
 * The day's meal list, loaded only for that factor, is left out of the answer.
 */
const forViewer = <M extends ViewedMeal>(meal: M, target: number | null, dayMeals: DayMeal[], adapted?: AdaptedDay | null): M => {
  const day = adapted ?? { dayFactor: dayFactor(target, dayMeals), shrink: 1, logged: new Map<string, number>() };
  const { dietPlanMeals: _dayMeals, ...dayRest } = meal.day;
  return { ...fitMeal(day, meal), day: { ...dayRest, diet: scalePlan(meal.day.diet, portionFactor(target, meal.day.diet.calories), target) } } as M;
};

/** The signed-in app user and their daily target (both null for guests and admins). */
const viewerTarget = async (req: Request): Promise<{ viewer: string | null; target: number | null }> => {
  const viewer = await viewerUserId(req);
  return { viewer, target: viewer ? await userCalorieTarget(viewer) : null };
};

/**
 * A meal by id for the signed-in user. With `?date=YYYY-MM-DD` (their today) and the meal on the
 * day they are on in their active plan, it is adapted to what they ate, as logging it would store.
 */
const mealForViewer = async <M extends ViewedMeal & { day: { id: string; dietId: string } }>(req: Request, meal: M): Promise<M> => {
  const { viewer, target } = await viewerTarget(req);
  const dayMeals = meal.day.dietPlanMeals ?? [meal];
  if (!viewer) return forViewer(meal, target, dayMeals);
  const date = typeof req.query?.date === 'string' ? req.query.date : null;
  const intake = await currentDayIntake(viewer, meal.day.dietId, meal.day.id, date);
  const adapted = intake ? adaptDay({ meals: dayMeals, target, limit: dayLimit(target, meal.day.diet.calories), intake }) : null;
  return forViewer(meal, target, dayMeals, adapted);
};

// Get all meals for a specific day
export const getDietPlanMeals = async (req: Request, res: Response): Promise<void> => {
  try {
    const { dayId } = req.params;

    const meals = await prisma.dietPlanMeal.findMany({
      where: { dayId },
      include: {
        mealType: true,
        day: {
          include: {
            diet: true
          }
        }
      }
    });

    const { target } = await viewerTarget(req);
    res.status(200).json({
      success: true,
      // These are the whole day, so they give its factor.
      data: meals.map((meal) => forViewer(meal, target, meals)),
      message: 'Diet plan meals retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching diet plan meals:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Get meal by ID
export const getDietPlanMealById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const meal = await prisma.dietPlanMeal.findUnique({
      where: { id },
      include: {
        mealType: true,
        day: {
          include: {
            diet: true,
            // The day's meals give its factor.
            dietPlanMeals: { select: { id: true, calories: true } }
          }
        }
      }
    });

    if (!meal) {
      res.status(404).json({
        success: false,
        message: 'Diet plan meal not found'
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: await mealForViewer(req, meal),
      message: 'Diet plan meal retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching diet plan meal:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Create diet plan meal
export const createDietPlanMeal = async (req: Request, res: Response): Promise<void> => {
  try {
    const { dayId, mealTypeId, name, calories, portionSize, image, recipe } = req.body;

    if (!dayId || !mealTypeId || !name) {
      res.status(400).json({
        success: false,
        message: 'Day ID, meal type ID, and name are required'
      });
      return;
    }

    // Column limits from schema.prisma; reject here instead of failing in the database.
    if (String(name).length > 100) {
      res.status(400).json({ success: false, message: 'Meal name must be 100 characters or fewer' });
      return;
    }
    if (portionSize && String(portionSize).length > 150) {
      res.status(400).json({ success: false, message: 'Portion size must be 150 characters or fewer' });
      return;
    }

    // Verify day exists
    const day = await prisma.dietPlanDay.findUnique({
      where: { id: dayId }
    });

    if (!day) {
      res.status(404).json({
        success: false,
        message: 'Diet plan day not found'
      });
      return;
    }

    // Verify meal type exists
    const mealType = await prisma.mealType.findUnique({
      where: { id: mealTypeId }
    });

    if (!mealType) {
      res.status(404).json({
        success: false,
        message: 'Meal type not found'
      });
      return;
    }

    const meal = await prisma.dietPlanMeal.create({
      data: {
        dayId,
        mealTypeId,
        name,
        calories: calories || null,
        portionSize: portionSize || null,
        image: image || null,
        recipe: recipe || null
      },
      include: {
        mealType: true,
        day: true
      }
    });
    // The plan's excluded foods (Dairy, Gluten, Eggs, Fish) follow its meals.
    await refreshPlanAllergens(meal.day.dietId);

    res.status(201).json({
      success: true,
      data: meal,
      message: 'Diet plan meal created successfully'
    });
  } catch (error) {
    console.error('Error creating diet plan meal:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Update diet plan meal
export const updateDietPlanMeal = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { mealTypeId, name, calories, portionSize, image, recipe } = req.body;

    const existingMeal = await prisma.dietPlanMeal.findUnique({
      where: { id }
    });

    if (!existingMeal) {
      res.status(404).json({
        success: false,
        message: 'Diet plan meal not found'
      });
      return;
    }

    const updateData: any = {};
    if (mealTypeId !== undefined) updateData.mealTypeId = mealTypeId;
    if (name !== undefined) updateData.name = name;
    if (calories !== undefined) updateData.calories = calories;
    if (portionSize !== undefined) updateData.portionSize = portionSize;
    if (image !== undefined) updateData.image = image;
    if (recipe !== undefined) updateData.recipe = recipe;

    const meal = await prisma.dietPlanMeal.update({
      where: { id },
      data: updateData,
      include: {
        mealType: true,
        day: true
      }
    });
    await refreshPlanAllergens(meal.day.dietId);

    res.status(200).json({
      success: true,
      data: meal,
      message: 'Diet plan meal updated successfully'
    });
  } catch (error) {
    console.error('Error updating diet plan meal:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Delete diet plan meal
export const deleteDietPlanMeal = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const existingMeal = await prisma.dietPlanMeal.findUnique({
      where: { id }
    });

    if (!existingMeal) {
      res.status(404).json({
        success: false,
        message: 'Diet plan meal not found'
      });
      return;
    }

    await prisma.dietPlanMeal.delete({
      where: { id }
    });
    const day = await prisma.dietPlanDay.findUnique({ where: { id: existingMeal.dayId }, select: { dietId: true } });
    if (day) await refreshPlanAllergens(day.dietId);

    res.status(200).json({
      success: true,
      message: 'Diet plan meal deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting diet plan meal:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};
