import { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { z } from 'zod';
import { AuthenticatedRequest } from '../types/middlewareTypes.js';
import { adjustmentNeedsReset, reviewTargetAdjustmentSafely } from '../utils/targetAdjustment.js';

interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    roleId?: string;
  };
}

// Validation schemas with arrays for multi-value fields
// Same rule as the app's onboarding: users must be 18 to 75 years old.
export const MIN_AGE = 18;
export const MAX_AGE = 75;
export const ageOn = (dateOfBirth: Date, today = new Date()) => {
  let age = today.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const birthdayPassed =
    today.getUTCMonth() > dateOfBirth.getUTCMonth() ||
    (today.getUTCMonth() === dateOfBirth.getUTCMonth() && today.getUTCDate() >= dateOfBirth.getUTCDate());
  return birthdayPassed ? age : age - 1;
};
const dateOfBirthSchema = z
  .string()
  .datetime()
  .optional()
  .or(z.date().optional())
  .refine((value) => {
    if (value === undefined) return true;
    const age = ageOn(new Date(value));
    return age >= MIN_AGE && age <= MAX_AGE;
  }, { message: `Age must be between ${MIN_AGE} and ${MAX_AGE} years` });

/** Same limits as the app's Edit Profile. */
export const MIN_WEIGHT_KG = 20;
export const MAX_WEIGHT_KG = 500;
const WEIGHT_MESSAGE = `Weight must be between ${MIN_WEIGHT_KG} and ${MAX_WEIGHT_KG} kg`;
const weightKgSchema = z.number().min(MIN_WEIGHT_KG, WEIGHT_MESSAGE).max(MAX_WEIGHT_KG, WEIGHT_MESSAGE).optional();

export const HEALTHY_BMI = 18.5;
/**
 * Why a goal weight is unsafe, or null. A goal below a healthy BMI is refused unless it keeps or
 * raises the current weight (someone underweight may gain in steps, never lose).
 */
export const goalWeightProblem = (goalKg?: number | null, heightCm?: number | null, weightKg?: number | null): string | null => {
  if (!goalKg || !heightCm || heightCm < 50 || heightCm > 300) return null;
  const minimum = Math.ceil(HEALTHY_BMI * (heightCm / 100) ** 2);
  if (goalKg >= minimum) return null;
  // Rounded to whole kg/lbs by the app's ruler.
  if (weightKg && goalKg >= weightKg - 0.5 && weightKg < minimum) return null;
  return `That goal is below a healthy weight for your height. Please choose at least ${minimum} kg.`;
};

/**
 * After a weight or height change, the goal weight saved earlier may no longer be a safe one
 * (it was only checked when it was set). The save still goes through; the app is told to ask the
 * user to choose a new goal weight.
 */
export const goalWeightNeedsReview = (
  changed: object,
  saved: { goalWeight?: number | null; height?: number | null; weight?: number | null },
): boolean => {
  const sent = changed as { weight?: unknown; height?: unknown; goalWeight?: unknown };
  return typeof sent.goalWeight !== 'number'
    && (typeof sent.weight === 'number' || typeof sent.height === 'number')
    && !!goalWeightProblem(saved.goalWeight, saved.height, saved.weight);
};

class UnsafeGoalError extends Error {}

const questionnaireSchema = z.object({
  gender: z.string().max(10).optional(), // Changed from enum to string to match VarChar(10)
  goal: z.string().optional(), // Removed max length as it's Text in DB
  dietType: z.array(z.string().max(50)).optional(),
  isDiabetic: z.boolean().optional(),
  allergenFood: z.array(z.string()).optional(), // Removed max length as it's Text[] in DB
  fitnessLevel: z.string().max(20).optional(), // Changed from enum to string to match VarChar(20)
  typicalDayType: z.string().optional(), // Removed max length as it's Text in DB
  physicalLimitations: z.string().optional(), // Removed max length as it's Text in DB
  bodyFocusArea: z.array(z.string()).optional(), // Removed max length as it's Text[] in DB
  dateOfBirth: dateOfBirthSchema,
  height: z.number().positive().optional(), // Float in DB
  heightUnit: z.string().max(10).optional(), // Changed from enum to string to match VarChar(10)
  weight: weightKgSchema, // Float in DB
  weightUnit: z.string().max(10).optional(), // Changed from enum to string to match VarChar(10)
  goalWeight: weightKgSchema, // Float in DB
  motivationFor: z.string().optional(), // Removed max length as it's Text in DB
});

// Individual field schemas for validation
const fieldSchemas = {
  gender: z.object({ gender: z.string().max(10).optional() }),
  goal: z.object({ goal: z.string().optional() }),
  dietType: z.object({ dietType: z.array(z.string().max(50)).optional() }),
  isDiabetic: z.object({ isDiabetic: z.boolean().optional() }),
  allergenFood: z.object({ allergenFood: z.array(z.string()).optional() }),
  fitnessLevel: z.object({ fitnessLevel: z.string().max(20).optional() }),
  typicalDayType: z.object({ typicalDayType: z.string().optional() }),
  physicalLimitations: z.object({ physicalLimitations: z.string().optional() }),
  bodyFocusArea: z.object({ bodyFocusArea: z.array(z.string()).optional() }),
  dateOfBirth: z.object({ dateOfBirth: dateOfBirthSchema }),
  // Merged schemas for height and weight with their units
  heightData: z.object({
    height: z.number().positive().optional(),
    heightUnit: z.string().max(10).optional(),
  }),
  weightData: z.object({
    weight: weightKgSchema,
    weightUnit: z.string().max(10).optional(),
  }),
  // Keep individual schemas for backward compatibility if needed
  height: z.object({ height: z.number().positive().optional() }),
  heightUnit: z.object({ heightUnit: z.string().max(10).optional() }),
  weight: z.object({ weight: weightKgSchema }),
  weightUnit: z.object({ weightUnit: z.string().max(10).optional() }),
  goalWeight: z.object({ goalWeight: weightKgSchema }),
  motivationFor: z.object({ motivationFor: z.string().optional() }),
};

// Split keys into DB fields and virtual (merged) fields
type FieldSchemaKey = keyof typeof fieldSchemas;
type VirtualField = 'heightData' | 'weightData';
type DBField = Exclude<FieldSchemaKey, VirtualField>;

// Use DBField for Prisma queries (only real DB columns)
type QuestionnaireField = DBField;

// Set by the authenticate middleware on every questionnaire route.
const authUserId = (req: Request) => (req as AuthenticatedRequest).user?.id;

const handleError = (res: Response, error: any, operation: string) => {
  if (error instanceof z.ZodError) {
    return res.status(400).json({
      success: false,
      // The app shows `message`, so lead with the actual reason.
      message: error.issues[0]?.message || 'Validation error',
      errors: error.issues.map(err => ({
        field: err.path.join('.'),
        message: err.message,
      })),
    });
  }
  if (error instanceof UnsafeGoalError) {
    return res.status(400).json({ success: false, code: 'UNSAFE_GOAL_WEIGHT', message: error.message });
  }
  console.error(`${operation} error:`, error);
  return res.status(500).json({ success: false, message: 'Internal server error' });
};

const convertDateOfBirth = (dateOfBirth: any) => {
  if (!dateOfBirth) return undefined;
  return typeof dateOfBirth === 'string' ? new Date(dateOfBirth) : dateOfBirth;
};

const normalizeMultiValueField = (field: any): string[] | undefined => {
  if (Array.isArray(field)) return field;
  if (typeof field === 'string')
    return field.trim() === '' ? [] : field.split(',').map(s => s.trim());
  return undefined;
};

const upsertQuestionnaire = async (userId: string, data: any) => {
  const processedData = {
    ...data,
    dateOfBirth: convertDateOfBirth(data.dateOfBirth),
    dietType: normalizeMultiValueField(data.dietType),
    allergenFood: normalizeMultiValueField(data.allergenFood),
    bodyFocusArea: normalizeMultiValueField(data.bodyFocusArea),
  };

  const existing = await prisma.questionnaire.findFirst({ where: { userId } });

  if (typeof data.goalWeight === 'number') {
    const problem = goalWeightProblem(data.goalWeight, data.height ?? existing?.height, data.weight ?? existing?.weight);
    if (problem) throw new UnsafeGoalError(problem);
  }

  // The weight-trend adjustment belongs to one goal: a new goal starts again from the plain target.
  if (existing && adjustmentNeedsReset(existing, processedData)) {
    processedData.calorieAdjustment = 0;
    processedData.calorieAdjustedAt = null;
  }

  const saved = existing
    ? await prisma.questionnaire.update({ where: { id: existing.id }, data: processedData })
    : await prisma.questionnaire.create({ data: { userId, ...processedData } });

  // Keep a weight history (latest reading per day) for the weight trend charts.
  if (typeof processedData.weight === 'number' && processedData.weight > 0) {
    const date = new Date(new Date().toISOString().split('T')[0]);
    const unit = saved.weightUnit ?? null;
    await prisma.weightLog.upsert({
      where: { userId_date: { userId, date } },
      create: { userId, date, weight: processedData.weight, unit },
      update: { weight: processedData.weight, unit, loggedAt: new Date() },
    });
    // A new weigh-in may show the target needs a nudge (never fails the save).
    await reviewTargetAdjustmentSafely(userId);
  }

  return saved;
};

const getQuestionnaireField = async (
  req: Request,
  res: Response,
  fieldName: QuestionnaireField
) => {
  try {
    const userId = authUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized access' });

    const questionnaire = await prisma.questionnaire.findFirst({
      where: { userId: userId },
      select: { [fieldName]: true },
    });

    return res.status(200).json({
      success: true,
      data: { [fieldName]: questionnaire?.[fieldName] ?? null },
    });
  } catch (error) {
    return handleError(res, error, `Get ${fieldName}`);
  }
};

// New function to get multiple fields (for merged APIs)
const getQuestionnaireFields = async (
  req: Request,
  res: Response,
  fieldNames: DBField[], // Select from DB fields only
  responseKey: string
) => {
  try {
    const userId = authUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized access' });

    const selectObject = fieldNames.reduce(
      (acc, fieldName) => {
        acc[fieldName] = true;
        return acc;
      },
      {} as Record<string, boolean>
    );

    const questionnaire = await prisma.questionnaire.findFirst({
      where: { userId: userId },
      select: selectObject,
    });

    const data = fieldNames.reduce(
      (acc, fieldName) => {
        acc[fieldName] = questionnaire?.[fieldName] ?? null;
        return acc;
      },
      {} as Record<string, any>
    );

    return res.status(200).json({
      success: true,
      data: { [responseKey]: data },
    });
  } catch (error) {
    return handleError(res, error, `Get ${responseKey}`);
  }
};

const updateQuestionnaireField = async (
  req: Request,
  res: Response,
  fieldName: QuestionnaireField
) => {
  try {
    const userId = authUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized access' });

    const schema = fieldSchemas[fieldName];
    if (!schema) return res.status(400).json({ success: false, message: 'Invalid field name' });

    const validatedData = schema.parse(req.body);

    // Normalize arrays if multi-value field
    if (['dietType', 'allergenFood', 'bodyFocusArea'].includes(fieldName)) {
      (validatedData as Record<string, any>)[fieldName] = normalizeMultiValueField(
        (validatedData as Record<string, any>)[fieldName]
      );
    }

    const questionnaire = await upsertQuestionnaire(userId, validatedData);

    return res.status(200).json({
      success: true,
      message: `${fieldName} updated successfully`,
      data: { [fieldName]: questionnaire[fieldName] },
      ...(goalWeightNeedsReview(validatedData, questionnaire) ? { goalWeightNeedsReview: true } : {}),
    });
  } catch (error) {
    return handleError(res, error, `Update ${fieldName}`);
  }
};

// New function for updating multiple fields (for merged APIs)
const updateQuestionnaireFields = async (
  req: Request,
  res: Response,
  schemaKey: VirtualField, // Only virtual keys here
  fieldNames: DBField[], // DB fields underlying the virtual field
  responseKey: string
) => {
  try {
    const userId = authUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized access' });

    const schema = fieldSchemas[schemaKey];
    if (!schema) return res.status(400).json({ success: false, message: 'Invalid schema' });

    const validatedData = schema.parse(req.body);
    const questionnaire = await upsertQuestionnaire(userId, validatedData);

    const responseData = fieldNames.reduce(
      (acc, fieldName) => {
        acc[fieldName] = questionnaire[fieldName];
        return acc;
      },
      {} as Record<string, any>
    );

    return res.status(200).json({
      success: true,
      message: `${responseKey} updated successfully`,
      data: { [responseKey]: responseData },
      ...(goalWeightNeedsReview(validatedData, questionnaire) ? { goalWeightNeedsReview: true } : {}),
    });
  } catch (error) {
    return handleError(res, error, `Update ${responseKey}`);
  }
};

// Main CRUD Controllers
export const getUserQuestionnaire = async (req: Request, res: Response) => {
  try {
    const userId = authUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized access' });

    const questionnaire = await prisma.questionnaire.findFirst({ where: { userId: userId } });

    // A new user has not answered anything yet; that is a normal state, not a 404.
    return res.status(200).json({ success: true, data: { questionnaire: questionnaire ?? null } });
  } catch (error) {
    return handleError(res, error, 'Get questionnaire');
  }
};

export const createOrUpdateQuestionnaire = async (req: Request, res: Response) => {
  try {
    const userId = authUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized access' });

    const validatedData = questionnaireSchema.parse(req.body);
    const questionnaire = await upsertQuestionnaire(userId, validatedData);

    return res.status(200).json({
      success: true,
      message: 'Questionnaire saved successfully',
      data: { questionnaire },
      ...(goalWeightNeedsReview(validatedData, questionnaire) ? { goalWeightNeedsReview: true } : {}),
    });
  } catch (error) {
    return handleError(res, error, 'Create/Update questionnaire');
  }
};

export const deleteQuestionnaire = async (req: Request, res: Response) => {
  try {
    const userId = authUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized access' });

    const deleted = await prisma.questionnaire.deleteMany({ where: { userId: userId } });

    if (deleted.count === 0)
      return res.status(404).json({ success: false, message: 'Questionnaire not found' });

    return res.status(200).json({ success: true, message: 'Questionnaire deleted successfully' });
  } catch (error) {
    return handleError(res, error, 'Delete questionnaire');
  }
};

// MERGED APIs - New combined endpoints for heightData and weightData
export const getHeightData = (req: Request, res: Response) =>
  getQuestionnaireFields(req, res, ['height', 'heightUnit'], 'heightData');

export const getWeightData = (req: Request, res: Response) =>
  // goalWeight and height ride along so the Home weight card can show progress
  // to goal and a BMI status from one request.
  getQuestionnaireFields(req, res, ['weight', 'weightUnit', 'goalWeight', 'height', 'heightUnit'], 'weightData');

export const updateHeightData = (req: Request, res: Response) =>
  updateQuestionnaireFields(req, res, 'heightData', ['height', 'heightUnit'], 'heightData');

export const updateWeightData = (req: Request, res: Response) =>
  updateQuestionnaireFields(req, res, 'weightData', ['weight', 'weightUnit'], 'weightData');

// Individual GET Endpoints (kept for backward compatibility)
export const getGender = (req: Request, res: Response) => getQuestionnaireField(req, res, 'gender');
export const getGoal = (req: Request, res: Response) => getQuestionnaireField(req, res, 'goal');
export const getDietType = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'dietType');
export const getIsDiabetic = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'isDiabetic');
export const getAllergenFood = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'allergenFood');
export const getFitnessLevel = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'fitnessLevel');
export const getTypicalDayType = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'typicalDayType');
export const getPhysicalLimitations = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'physicalLimitations');
export const getBodyFocusArea = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'bodyFocusArea');
export const getDateOfBirth = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'dateOfBirth');
export const getHeight = (req: Request, res: Response) => getQuestionnaireField(req, res, 'height');
export const getHeightUnit = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'heightUnit');
export const getWeight = (req: Request, res: Response) => getQuestionnaireField(req, res, 'weight');
export const getWeightUnit = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'weightUnit');
export const getGoalWeight = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'goalWeight');
export const getMotivationFor = (req: Request, res: Response) =>
  getQuestionnaireField(req, res, 'motivationFor');

// Individual UPDATE Endpoints (kept for backward compatibility)
export const updateGender = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'gender');
export const updateGoal = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'goal');
export const updateDietType = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'dietType');
export const updateIsDiabetic = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'isDiabetic');
export const updateAllergenFood = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'allergenFood');
export const updateFitnessLevel = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'fitnessLevel');
export const updateTypicalDayType = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'typicalDayType');
export const updatePhysicalLimitations = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'physicalLimitations');
export const updateBodyFocusArea = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'bodyFocusArea');
export const updateDateOfBirth = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'dateOfBirth');
export const updateHeight = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'height');
export const updateHeightUnit = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'heightUnit');
export const updateWeight = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'weight');
export const updateWeightUnit = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'weightUnit');
export const updateGoalWeight = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'goalWeight');
export const updateMotivationFor = (req: Request, res: Response) =>
  updateQuestionnaireField(req, res, 'motivationFor');
