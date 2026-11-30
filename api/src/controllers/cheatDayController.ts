import { prisma } from '../config/database.js';
import { Request, Response } from 'express';
import { AuthenticatedRequest } from '../types/middlewareTypes.js';
import { getMediaCategory } from '../middleware/upload.js';
import { cursorArgs, cursorPage } from '../utils/pagination.js';
import { cheatDayDate, cheatDayEligibility, cheatEntryDay, localDayOf, MAX_CHEAT_ENTRY_KCAL, userTimeZone } from '../services/cheatDayEligibility.js';

/** "Sunday 7 December" for messages. */
const dayName = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** One cheat entry over MAX_CHEAT_ENTRY_KCAL is a typing mistake; returns the message, or null. */
const entryTooBig = (calories: number | null | undefined) =>
  calories && calories > MAX_CHEAT_ENTRY_KCAL ? `One meal can be at most ${MAX_CHEAT_ENTRY_KCAL} kcal. Please check the number.` : null;

// Get all cheat days for a user
export const getUserCheatDays = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as AuthenticatedRequest).user;
    const { userId } = req.params;

    if (authUser?.id !== userId) {
      res.status(403).json({ success: false, message: 'Forbidden: You can only access your own cheat days' });
      return;
    }

    const cheatDays = await prisma.cheatDay.findMany({
      where: { userId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true
          }
        }
      },
      orderBy: {
        loggedAt: 'desc'
      }
    });

    res.status(200).json({
      success: true,
      data: cheatDays,
      message: 'Cheat days retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching cheat days:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Get cheat day by ID
export const getCheatDayById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const cheatDay = await prisma.cheatDay.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true
          }
        }
      }
    });

    if (!cheatDay) {
      res.status(404).json({
        success: false,
        message: 'Cheat day not found'
      });
      return;
    }

    const authUser = (req as AuthenticatedRequest).user;
    if (authUser?.id !== cheatDay.userId) {
      res.status(403).json({ success: false, message: 'Forbidden: You can only access your own cheat days' });
      return;
    }

    res.status(200).json({
      success: true,
      data: cheatDay,
      message: 'Cheat day retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching cheat day:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Calories/macros arrive as numbers (JSON) or strings (multipart with an image).
 * Returns undefined when absent, null when cleared or invalid.
 */
const nutrient = (value: unknown, integer = false): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return integer ? Math.round(parsed) : parsed;
};

// Log a cheat day meal
export const logCheatDay = async (req: Request, res: Response): Promise<void> => {
  try {
    const { userId, foodName, image, mealType, portionSize, calories, protein, carbs, fat } = req.body;

    const authUser = (req as AuthenticatedRequest).user;
    if (!userId || authUser?.id !== userId) {
      res.status(403).json({ success: false, message: 'Forbidden: You can only log cheat days for yourself' });
      return;
    }

    if (!foodName) {
      res.status(400).json({
        success: false,
        message: 'User ID and food name are required'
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

    // A cheat day is earned by following the diet plan for a week; until then nothing is logged.
    // The user's local day: current builds send it; for older builds it is today in the time zone
    // their phone reported with its push token (UTC only when none is known), and it is saved either way.
    const sentDay = req.body.date === undefined ? null : cheatDayDate(req.body.date);
    if (req.body.date !== undefined && !sentDay) {
      res.status(400).json({ success: false, message: 'Cheat meals can only be logged for today.' });
      return;
    }
    const day = sentDay ?? localDayOf(new Date(), await userTimeZone(userId));
    const tooBig = entryTooBig(nutrient(calories, true));
    if (tooBig) {
      res.status(400).json({ success: false, code: 'CHEAT_ENTRY_TOO_BIG', message: tooBig });
      return;
    }
    const eligibility = await cheatDayEligibility(userId, day);
    if (!eligibility.eligible) {
      const daysToGo = Math.max(eligibility.required - eligibility.streakDays, 0);
      res.status(403).json({
        success: false,
        code: 'CHEAT_DAY_LOCKED',
        message: !eligibility.hasActivePlan
          ? 'Start a diet plan to earn a cheat day.'
          : eligibility.lockedBecause === 'used_this_week' && eligibility.lastCheatDay && eligibility.nextUnlockOn
            ? `You had your cheat day on ${dayName(eligibility.lastCheatDay)}. The next one can be on ${dayName(eligibility.nextUnlockOn)}.`
            : `Follow your diet plan for ${daysToGo} more day${daysToGo === 1 ? '' : 's'} to unlock your cheat day.`,
        data: eligibility,
      });
      return;
    }

    // Handle file upload - construct URL from uploaded file
    let imageUrl = image || null;
    if (req.file) {
      const category = getMediaCategory(req.file.mimetype);
      const relativePath = `/uploads/${category}/${req.file.filename}`;
      const baseUrl = `${req.protocol}://${req.get('host')}`;
      imageUrl = `${baseUrl}${relativePath}`;
    }

    const cheatDay = await prisma.cheatDay.create({
      data: {
        userId,
        foodName,
        image: imageUrl,
        mealType: mealType || null,
        portionSize: portionSize || null,
        calories: nutrient(calories, true) ?? null,
        protein: nutrient(protein) ?? null,
        carbs: nutrient(carbs) ?? null,
        fat: nutrient(fat) ?? null,
        loggedAt: new Date(),
        // The local day it belongs to, for one cheat day a week and its ceiling.
        date: new Date(`${day}T00:00:00Z`)
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true
          }
        }
      }
    });

    // Still saved when the day goes over its ceiling (the numbers stay true); the app says so.
    const caloriesToday = eligibility.caloriesToday + (cheatDay.calories ?? 0);
    res.status(201).json({
      success: true,
      data: cheatDay,
      cheatDay: { caloriesToday, ceiling: eligibility.ceiling, overCeiling: caloriesToday > eligibility.ceiling },
      message: 'Cheat day logged successfully'
    });
  } catch (error) {
    console.error('Error logging cheat day:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Update cheat day
export const updateCheatDay = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { foodName, image, mealType, portionSize, calories, protein, carbs, fat } = req.body;

    const existingCheatDay = await prisma.cheatDay.findUnique({
      where: { id }
    });

    if (!existingCheatDay) {
      res.status(404).json({
        success: false,
        message: 'Cheat day not found'
      });
      return;
    }

    const authUser = (req as AuthenticatedRequest).user;
    if (authUser?.id !== existingCheatDay.userId) {
      res.status(403).json({ success: false, message: 'Forbidden: You can only update your own cheat days' });
      return;
    }

    // Handle file upload - construct URL from uploaded file
    let imageUrl = image !== undefined ? image : existingCheatDay.image;
    if (req.file) {
      const category = getMediaCategory(req.file.mimetype);
      const relativePath = `/uploads/${category}/${req.file.filename}`;
      const baseUrl = `${req.protocol}://${req.get('host')}`;
      imageUrl = `${baseUrl}${relativePath}`;
    }

    const tooBig = entryTooBig(nutrient(calories, true));
    if (tooBig) {
      res.status(400).json({ success: false, code: 'CHEAT_ENTRY_TOO_BIG', message: tooBig });
      return;
    }

    const updateData: any = {};
    if (foodName !== undefined) updateData.foodName = foodName;
    if (imageUrl !== undefined) updateData.image = imageUrl;
    if (mealType !== undefined) updateData.mealType = mealType;
    if (portionSize !== undefined) updateData.portionSize = portionSize;
    for (const [field, value] of Object.entries({ calories: nutrient(calories, true), protein: nutrient(protein), carbs: nutrient(carbs), fat: nutrient(fat) })) {
      if (value !== undefined) updateData[field] = value;
    }

    const tooBigEdit = entryTooBig(updateData.calories);
    if (tooBigEdit) {
      res.status(400).json({ success: false, code: 'CHEAT_ENTRY_TOO_BIG', message: tooBigEdit });
      return;
    }

    const cheatDay = await prisma.cheatDay.update({
      where: { id },
      data: updateData,
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true
          }
        }
      }
    });

    // An edit can take the day over its ceiling too; the app says so, as it does when logging.
    const editedDay = cheatDay.userId ? cheatEntryDay(cheatDay, cheatDay.date ? null : await userTimeZone(cheatDay.userId)) : null;
    const dayState = editedDay && cheatDay.userId ? await cheatDayEligibility(cheatDay.userId, editedDay) : null;
    res.status(200).json({
      success: true,
      data: cheatDay,
      ...(dayState ? { cheatDay: { caloriesToday: dayState.caloriesToday, ceiling: dayState.ceiling, overCeiling: dayState.caloriesToday > dayState.ceiling } } : {}),
      message: 'Cheat day updated successfully'
    });
  } catch (error) {
    console.error('Error updating cheat day:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Delete cheat day
export const deleteCheatDay = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const existingCheatDay = await prisma.cheatDay.findUnique({
      where: { id }
    });

    if (!existingCheatDay) {
      res.status(404).json({
        success: false,
        message: 'Cheat day not found'
      });
      return;
    }

    const authUser = (req as AuthenticatedRequest).user;
    if (authUser?.id !== existingCheatDay.userId) {
      res.status(403).json({ success: false, message: 'Forbidden: You can only delete your own cheat days' });
      return;
    }

    await prisma.cheatDay.delete({
      where: { id }
    });

    res.status(200).json({
      success: true,
      message: 'Cheat day deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting cheat day:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Get all cheat days (admin)
export const getAllCheatDays = async (req: Request, res: Response): Promise<void> => {
  try {
    const cheatDaysPage = await prisma.cheatDay.findMany({
      ...cursorArgs(req.query),
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true
          }
        }
      },
      orderBy: [{ loggedAt: 'desc' }, { id: 'desc' }]
    });
    const { items: cheatDays, nextCursor } = cursorPage(cheatDaysPage, req.query);

    res.status(200).json({
      success: true,
      data: cheatDays,
      nextCursor,
      message: 'All cheat days retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching all cheat days:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};
