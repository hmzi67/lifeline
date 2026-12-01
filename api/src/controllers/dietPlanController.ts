import { prisma } from '../config/database.js';
import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { verifyAccessToken } from '../utils/accessToken.js';
import { config } from '../config/index.js';
import { canSee, isAdminViewer, listedDietPlans } from '../utils/contentStatus.js';
import { toKg, toMeters } from '../utils/bodyUnits.js';
import { bmiBandOf } from '../utils/bmiBand.js';
import { safeTarget } from '../utils/safeTarget.js';
import { dietPlanProblems } from '../utils/dietPlanProblems.js';
import { portionFactor, scalePlan, userCalorieTarget, viewerUserId } from '../utils/portionScale.js';
import { userExcludedFoods } from '../services/planAllergens.js';
import { userExclusions } from '../utils/allergens.js';
import { forDiabetes, forExclusions, withoutFarPlans } from '../utils/planFit.js';
import { GOAL_NAME_WORDS, PLAN_GOALS, parsePlanGoal, userGoalKey } from '../utils/planGoals.js';
import { parsePlanGender, planSuitsGender, userGenderKey } from '../utils/planGender.js';
import { DIET_TYPES } from '../services/aiGenerator/constants.js';

interface DietPlanQuery {
  query?: string;
  calories?: string;
  duration?: string;
}

interface CreateDietPlanBody {
  name: string;
  goal?: string | null;
  calories?: number;
  caloriesMin?: number | string | null;
  caloriesMax?: number | string | null;
  duration?: string;
  description?: string;
  image?: string;
  cuisineName?: string;
  dietType?: string | null;
  gender?: string;
}

interface UpdateDietPlanBody {
  name?: string;
  goal?: string | null;
  calories?: number;
  caloriesMin?: number | string | null;
  caloriesMax?: number | string | null;
  duration?: string;
  description?: string;
  image?: string;
  cuisineName?: string;
  dietType?: string | null;
  gender?: string;
}

const GOAL_KEYWORDS: Record<string, string[]> = {
  weight_loss: ['weight loss', 'weight_loss', 'lose weight', 'fat loss', 'fat-loss', 'slimming', 'caloric deficit', 'calorie deficit'],
  weight_gain: ['weight gain', 'weight_gain', 'gain weight', 'bulking'],
  build_muscle: ['build muscle', 'muscle gain', 'muscle_gain', 'high protein', 'hypertrophy'],
  muscle_gain: ['muscle gain', 'muscle_gain', 'build muscle', 'high protein', 'hypertrophy'],
  maintenance: ['maintenance', 'maintain', 'balanced'],
  modify_diet: ['modify diet', 'healthy diet', 'balanced'],
  intermittent_fasting: ['intermittent fasting', 'fasting'],
};

const BMI_CATEGORY_KEYWORDS: Record<string, string[]> = {
  underweight: ['underweight', 'bmi underweight', 'low bmi'],
  normal_weight: ['normal weight', 'normal bmi', 'healthy bmi'],
  overweight: ['overweight', 'bmi overweight'],
  obese: ['obese', 'obesity', 'bmi obese'],
};

// Goals an admin can give a plan, with the words the app matches a user's goal against.
// Sent to clients as `category`, which current app builds already search when filtering plans.
export const DIET_PLAN_GOALS = PLAN_GOALS;
const parseGoal = parsePlanGoal;

/**
 * A plan's diet type, saved as the label the app's questionnaire uses (as the AI generator saves
 * it), so it can be matched to the type a user picked: undefined when not sent, null to clear it.
 */
export const parseDietType = (value: unknown): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const wanted = String(value).trim().toLowerCase();
  const label = DIET_TYPES.find((type) => type.toLowerCase() === wanted);
  if (!label) throw new Error(`Diet type must be one of: ${DIET_TYPES.join(', ')}`);
  return label;
};

/** A bound of a plan's daily calorie range: undefined when not sent, null to clear it. */
const parseCalorieBound = (value: unknown, label: string): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const kcal = Number(value);
  if (!Number.isInteger(kcal) || kcal < 1000 || kcal > 5000) throw new Error(`${label} must be a whole number from 1000 to 5000`);
  return kcal;
};

/** What a plan may say it gives a day. Users see it fitted to their own calories, within 0.5-2x. */
export const MIN_PLAN_CALORIES = 1200;
export const MAX_PLAN_CALORIES = 4500;

/** A plan's daily calories: undefined when not sent, null to clear. Throws a message for the admin. */
const parsePlanCalories = (value: unknown): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || value === '' || value === 0 || value === '0') return null;
  const kcal = Number(value);
  if (!Number.isFinite(kcal) || kcal < MIN_PLAN_CALORIES || kcal > MAX_PLAN_CALORIES) {
    throw new Error(`Calories per day must be from ${MIN_PLAN_CALORIES} to ${MAX_PLAN_CALORIES}`);
  }
  return Math.round(kcal);
};

/**
 * The calorie range to save, checked against what the plan has now (an update may send one bound):
 * min not above max. Throws a message for the admin.
 */
const parseCalorieRange = (body: { caloriesMin?: unknown; caloriesMax?: unknown }, current: { caloriesMin: number | null; caloriesMax: number | null } | null) => {
  const caloriesMin = parseCalorieBound(body.caloriesMin, 'Min calories');
  const caloriesMax = parseCalorieBound(body.caloriesMax, 'Max calories');
  const min = caloriesMin === undefined ? current?.caloriesMin ?? null : caloriesMin;
  const max = caloriesMax === undefined ? current?.caloriesMax ?? null : caloriesMax;
  if (min !== null && max !== null && min > max) throw new Error('Min calories must not be more than max calories');
  return { caloriesMin, caloriesMax };
};

const withCategory = <T extends { goal?: string | null }>(plan: T): T & { category: string | null } => ({
  ...plan,
  category: plan.goal ? DIET_PLAN_GOALS[plan.goal] ?? null : null,
});

const normalizeText = (value: string | null | undefined): string => {
  return (value || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
};

const buildPlanSearchText = (plan: {
  name: string | null;
  description: string | null;
  cuisineName: string | null;
  dietType?: string | null;
  category?: string | null;
}): string => {
  // The diet type set on the plan counts, so a Keto plan ranks first for a Keto user even when
  // its name doesn't say so.
  return normalizeText([plan.name, plan.description, plan.cuisineName, plan.dietType, plan.category].filter(Boolean).join(' '));
};

const includesAnyKeyword = (text: string, keywords: string[]): boolean => {
  return keywords.some((keyword) => text.includes(normalizeText(keyword)));
};

const getGoalKeywords = (rawGoal: string | null | undefined): string[] | null => {
  const goal = normalizeText(rawGoal);
  if (!goal) return null;

  if (goal.includes('loss') || goal.includes('lose') || goal.includes('slim') || goal.includes('fat')) {
    return GOAL_KEYWORDS.weight_loss;
  }
  if (goal.includes('gain') && !goal.includes('muscle')) {
    return GOAL_KEYWORDS.weight_gain;
  }
  if (goal.includes('muscle') || goal.includes('strength') || goal.includes('hypertrophy')) {
    return GOAL_KEYWORDS.build_muscle;
  }
  if (goal.includes('maintain') || goal.includes('maintenance')) {
    return GOAL_KEYWORDS.maintenance;
  }
  if (goal.includes('fast')) {
    return GOAL_KEYWORDS.intermittent_fasting;
  }

  return GOAL_KEYWORDS[goal] || [goal];
};

const parseUserIdFromToken = (authorizationHeader?: string): string | null => {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return null;
  }

  try {
    const token = authorizationHeader.substring(7);
    const decoded = verifyAccessToken(token) as { userId?: string };
    return decoded.userId || null;
  } catch {
    return null;
  }
};

// The shared WHO bands (obese from 30, as in the app); BMI_CATEGORY_KEYWORDS calls normal "normal_weight".
const getBmiCategory = (bmi: number): string => {
  const band = bmiBandOf(bmi) ?? 'normal';
  return band === 'normal' ? 'normal_weight' : band;
};

// Get all diet plans
export const getAllDietPlans = async (req: Request, res: Response): Promise<void> => {
  try {
    const dietPlans = await prisma.dietPlan.findMany({
      where: listedDietPlans(req),
      // shortcut: personalization filters and ranks every plan in memory, so it reads at most 500 rows; page it in the database if the catalog outgrows that.
      take: 500,
      include: {
        // Counts only: these routes are public, so never list who is assigned.
        _count: { select: { userDietPlans: true } },
        challengeDiets: {
          include: {
            challenge: {
              select: {
                id: true,
                name: true,
                status: true
              }
            }
          }
        }
      }
    });

    let personalizedDietPlans = dietPlans.map(withCategory);

    const userId = parseUserIdFromToken(req.headers.authorization);
    if (userId) {
      const questionnaire = await prisma.questionnaire.findFirst({
        where: { userId },
        select: {
          goal: true,
          gender: true,
          dietType: true,
          height: true,
          heightUnit: true,
          weight: true,
          weightUnit: true,
          dateOfBirth: true,
          typicalDayType: true,
          goalWeight: true,
          calorieAdjustment: true,
          allergenFood: true,
          isDiabetic: true,
        },
      });

      if (questionnaire) {
        const target = safeTarget(questionnaire)?.calories ?? null;
        const goalKeywords = getGoalKeywords(questionnaire.goal);
        const selectedCuisine = normalizeText(questionnaire.dietType?.[0]);

        const weightKg = toKg(questionnaire.weight, questionnaire.weightUnit);
        const heightMeters = toMeters(questionnaire.height, questionnaire.heightUnit);

        let bmiCategory: string | null = null;
        if (weightKg && heightMeters) {
          const bmi = weightKg / (heightMeters * heightMeters);
          if (Number.isFinite(bmi) && bmi > 0) {
            bmiCategory = getBmiCategory(bmi);
          }
        }

        if (goalKeywords) {
          const goalKey = userGoalKey(questionnaire.goal);
          const forGoal = personalizedDietPlans.filter((plan) => {
            // A plan with a goal is listed for that goal, and for any goal its name states.
            if (plan.goal && goalKey) {
              return plan.goal === goalKey || includesAnyKeyword(normalizeText(plan.name), GOAL_NAME_WORDS[goalKey]);
            }
            // Plans without one are still found by the words in their name and description.
            return includesAnyKeyword(buildPlanSearchText(plan), goalKeywords);
          });
          // No plan for this goal yet: every plan, since portions are fitted to the user's calories
          // below (an empty Diet tab helped no one).
          if (forGoal.length || !target) personalizedDietPlans = forGoal;
        }

        // Plans for everyone and for the user's gender; something rather than nothing if none fit.
        const genderKey = userGenderKey(questionnaire.gender);
        const forGender = personalizedDietPlans.filter((plan) => planSuitsGender(plan.gender, genderKey));
        if (forGender.length) personalizedDietPlans = forGender;

        if (bmiCategory || selectedCuisine || target) {
          const categoryKeywords = bmiCategory ? BMI_CATEGORY_KEYWORDS[bmiCategory] : [];
          personalizedDietPlans = [...personalizedDietPlans].sort((a, b) => {
            const aText = buildPlanSearchText(a);
            const bText = buildPlanSearchText(b);
            const aScore =
              (selectedCuisine && includesAnyKeyword(aText, [selectedCuisine]) ? 2 : 0) +
              (categoryKeywords.length > 0 && includesAnyKeyword(aText, categoryKeywords) ? 1 : 0);
            const bScore =
              (selectedCuisine && includesAnyKeyword(bText, [selectedCuisine]) ? 2 : 0) +
              (categoryKeywords.length > 0 && includesAnyKeyword(bText, categoryKeywords) ? 1 : 0);
            if (aScore !== bScore) return bScore - aScore;
            // Then the plans closest to what the user needs a day.
            return target && a.calories && b.calories ? Math.abs(a.calories - target) - Math.abs(b.calories - target) : 0;
          });
        }

        if (!isAdminViewer(req)) {
          // With diabetes: plans written for it first, none written to pack in calories.
          if (questionnaire.isDiabetic) personalizedDietPlans = forDiabetes(personalizedDietPlans);
          // Foods the user excludes (Dairy, Gluten, Eggs, Fish): plans free of them when there
          // are any, otherwise every plan labelled with what it contains.
          personalizedDietPlans = forExclusions(personalizedDietPlans, userExclusions(questionnaire.allergenFood));
          if (target) {
            // Plans whose portions would have to change too much are left out while enough closer
            // ones remain; then each plan as this user eats it, portions fitted to their calories.
            personalizedDietPlans = withoutFarPlans(personalizedDietPlans, target).map((plan) => scalePlan(plan, portionFactor(target, plan.calories), target));
          }
        }
      }
    }

    // Admins see what is wrong with a plan's content (days that don't match its calories, missing macros).
    const problems = isAdminViewer(req) ? await dietPlanProblems(personalizedDietPlans.map((plan) => plan.id)) : null;

    res.status(200).json({
      success: true,
      data: problems ? personalizedDietPlans.map((plan) => ({ ...plan, problems: problems.get(plan.id) ?? [] })) : personalizedDietPlans,
      message: 'Diet plans retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching diet plans:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Get diet plan by ID
export const getDietPlanById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const dietPlan = await prisma.dietPlan.findUnique({
      where: { id },
      include: {
        // Counts only: these routes are public, so never list who is assigned.
        _count: { select: { userDietPlans: true } },
        challengeDiets: {
          include: {
            challenge: {
              select: {
                id: true,
                name: true,
                status: true
              }
            }
          }
        }
      }
    });

    if (!dietPlan || !canSee(req, dietPlan)) {
      res.status(404).json({
        success: false,
        message: 'Diet plan not found'
      });
      return;
    }

    const viewer = isAdminViewer(req) ? null : await viewerUserId(req);
    const target = viewer ? await userCalorieTarget(viewer) : null;
    // With what the plan holds of the foods this user excludes.
    const [forViewer] = forExclusions([withCategory(dietPlan)], await userExcludedFoods(viewer));
    res.status(200).json({
      success: true,
      data: scalePlan(forViewer, portionFactor(target, dietPlan.calories), target),
      message: 'Diet plan retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Create new diet plan
export const createDietPlan = async (req: Request<{}, {}, CreateDietPlanBody>, res: Response): Promise<void> => {
  try {
    const { name, calories, duration, description, image, cuisineName, gender } = req.body;

    // Validation
    if (!name) {
      res.status(400).json({
        success: false,
        message: 'Diet plan name is required'
      });
      return;
    }

    let goal: string | null | undefined;
    let range: ReturnType<typeof parseCalorieRange>;
    let targetGender: string | null | undefined;
    let dietType: string | null | undefined;
    let planCalories: number | null | undefined;
    try {
      goal = parseGoal(req.body.goal);
      planCalories = parsePlanCalories(calories);
      range = parseCalorieRange(req.body, null);
      targetGender = parsePlanGender(gender);
      dietType = parseDietType(req.body.dietType);
    } catch (e) {
      res.status(400).json({ success: false, message: (e as Error).message });
      return;
    }

    const dietPlan = await prisma.dietPlan.create({
      data: {
        name,
        calories: planCalories ?? null,
        caloriesMin: range.caloriesMin ?? null,
        caloriesMax: range.caloriesMax ?? null,
        duration: duration || null,
        description: description || null,
        image: image || null,
        cuisineName: cuisineName || null,
        gender: targetGender ?? null,
        dietType: dietType ?? null,
        goal: goal ?? null,
      }
    });

    res.status(201).json({
      success: true,
      data: withCategory(dietPlan),
      message: 'Diet plan created successfully'
    });
  } catch (error) {
    console.error('Error creating diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Update diet plan
export const updateDietPlan = async (req: Request<{ id: string }, {}, UpdateDietPlanBody>, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { name, calories, duration, description, image, cuisineName, gender } = req.body;

    // Check if diet plan exists
    const existingDietPlan = await prisma.dietPlan.findUnique({
      where: { id }
    });

    if (!existingDietPlan) {
      res.status(404).json({
        success: false,
        message: 'Diet plan not found'
      });
      return;
    }

    let goal: string | null | undefined;
    let range: ReturnType<typeof parseCalorieRange>;
    let targetGender: string | null | undefined;
    let dietType: string | null | undefined;
    let planCalories: number | null | undefined;
    try {
      goal = parseGoal(req.body.goal);
      planCalories = parsePlanCalories(calories);
      range = parseCalorieRange(req.body, existingDietPlan);
      targetGender = parsePlanGender(gender);
      dietType = parseDietType(req.body.dietType);
    } catch (e) {
      res.status(400).json({ success: false, message: (e as Error).message });
      return;
    }

    const updateData: Partial<Omit<CreateDietPlanBody, 'calories' | 'caloriesMin' | 'caloriesMax' | 'gender'>> & {
      calories?: number | null;
      caloriesMin?: number | null;
      caloriesMax?: number | null;
      gender?: string | null;
    } = {};
    if (goal !== undefined) updateData.goal = goal;
    if (name !== undefined) updateData.name = name;
    if (planCalories !== undefined) updateData.calories = planCalories;
    if (range.caloriesMin !== undefined) updateData.caloriesMin = range.caloriesMin;
    if (range.caloriesMax !== undefined) updateData.caloriesMax = range.caloriesMax;
    if (duration !== undefined) updateData.duration = duration;
    if (description !== undefined) updateData.description = description;
    if (image !== undefined) updateData.image = image;
    if (cuisineName !== undefined) updateData.cuisineName = cuisineName;
    // Null clears it: the plan is then for everyone.
    if (targetGender !== undefined) updateData.gender = targetGender;
    if (dietType !== undefined) updateData.dietType = dietType;

    const updatedDietPlan = await prisma.dietPlan.update({
      where: { id },
      data: updateData
    });

    res.status(200).json({
      success: true,
      data: withCategory(updatedDietPlan),
      message: 'Diet plan updated successfully'
    });
  } catch (error) {
    console.error('Error updating diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Delete diet plan
export const deleteDietPlan = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    // Check if diet plan exists
    const existingDietPlan = await prisma.dietPlan.findUnique({
      where: { id }
    });

    if (!existingDietPlan) {
      res.status(404).json({
        success: false,
        message: 'Diet plan not found'
      });
      return;
    }

    // Days, meals and user links reference the plan without ON DELETE CASCADE, so a
    // bare delete fails on the foreign keys. Refuse while users follow it, have saved it,
    // or a challenge uses it (deleting would silently take it from them); otherwise
    // remove the plan's own days and meals with it.
    const [activeCount, savedCount, challengeCount] = await Promise.all([
      prisma.userActiveDietPlan.count({ where: { dietId: id } }),
      prisma.userDietPlan.count({ where: { dietId: id } }),
      prisma.challengeDiet.count({ where: { dietId: id } }),
    ]);
    if (activeCount > 0 || savedCount > 0 || challengeCount > 0) {
      const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
      const usedBy = [
        activeCount > 0 ? `followed by ${plural(activeCount, 'user')}` : null,
        savedCount > 0 ? `saved by ${plural(savedCount, 'user')}` : null,
        challengeCount > 0 ? `used in ${plural(challengeCount, 'challenge')}` : null,
      ].filter(Boolean).join(', ');
      res.status(409).json({
        success: false,
        message: `This diet plan is ${usedBy}, so it can't be deleted.`
      });
      return;
    }

    await prisma.$transaction([
      prisma.dietPlanMeal.deleteMany({ where: { day: { dietId: id } } }),
      prisma.dietPlanDay.deleteMany({ where: { dietId: id } }),
      prisma.dietPlan.delete({ where: { id } }),
    ]);

    res.status(200).json({
      success: true,
      message: 'Diet plan deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting diet plan:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Search diet plans
export const searchDietPlans = async (req: Request<{}, {}, {}, DietPlanQuery>, res: Response): Promise<void> => {
  try {
    const { query, calories, duration } = req.query;

    const whereClause: any = { ...listedDietPlans(req) };

    if (query) {
      whereClause.name = {
        contains: query,
        mode: 'insensitive'
      };
    }

    if (calories) {
      whereClause.calories = parseInt(calories);
    }

    if (duration) {
      whereClause.duration = duration;
    }

    const dietPlans = await prisma.dietPlan.findMany({
      // shortcut: search results are ranked in memory, so it reads at most 500 rows; page it in the database if the catalog outgrows that.
      take: 500,
      where: whereClause,
      include: {
        // Counts only: these routes are public, so never list who is assigned.
        _count: { select: { userDietPlans: true } }
      }
    });

    res.status(200).json({
      success: true,
      data: dietPlans.map(withCategory),
      message: 'Diet plans search completed successfully'
    });
  } catch (error) {
    console.error('Error searching diet plans:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};
