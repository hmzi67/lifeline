import { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { cursorArgs, cursorPage } from '../utils/pagination.js';
import { canSee, visibleTo } from '../utils/contentStatus.js';
import { durationSeconds, exerciseKcal, metForExercise } from '../utils/exerciseCalories.js';

/** A usable MET from the request, if any. */
const metFrom = (value: unknown): number | null => {
  const met = Number(value);
  return Number.isFinite(met) && met >= 1 && met <= 20 ? Math.round(met * 10) / 10 : null;
};

/** kcal for the exercise's own duration at 70 kg (what older app builds show), or null if untimed. */
const caloriesFor = (met: number, duration: string | null | undefined): number | null => {
  const seconds = durationSeconds(duration);
  return seconds > 0 ? Math.max(1, exerciseKcal(met, seconds)) : null;
};

interface ExerciseQuery {
  query?: string;
  purpose?: string;
  duration?: string;
}

interface CreateExerciseBody {
  name: string;
  purpose?: string;
  description?: string;
  image?: string;
  duration?: string;
  videoUrl?: string;
  difficulty?: string;
  caloriesBurnEstimate?: number;
  /** Intensity in METs; calories are worked out from it (utils/exerciseCalories). */
  met?: number | string;
}

interface UpdateExerciseBody {
  name?: string;
  purpose?: string;
  description?: string;
  image?: string;
  duration?: string;
  videoUrl?: string;
  difficulty?: string;
  caloriesBurnEstimate?: number;
  /** Intensity in METs; calories are worked out from it (utils/exerciseCalories). */
  met?: number | string;
}

// Get all exercises
export const getAllExercises = async (req: Request, res: Response): Promise<void> => {
  try {
    const exercisesPage = await prisma.exercise.findMany({
      where: visibleTo(req),
      ...cursorArgs(req.query),
      orderBy: { id: 'asc' },
      include: {
        // Counts only: these routes are public, so never list who is assigned.
        _count: { select: { userExercises: true } },
        challengeExercises: {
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
    const { items: exercises, nextCursor } = cursorPage(exercisesPage, req.query);

    res.status(200).json({
      success: true,
      data: exercises,
      nextCursor,
      message: 'Exercises retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching exercises:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Get exercise by ID
export const getExerciseById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const exercise = await prisma.exercise.findUnique({
      where: { id },
      include: {
        exerciseDetails: true,
        // Counts only: these routes are public, so never list who is assigned.
        _count: { select: { userExercises: true } },
        challengeExercises: {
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

    if (!exercise || !canSee(req, exercise)) {
      res.status(404).json({
        success: false,
        message: 'Exercise not found'
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: exercise,
      message: 'Exercise retrieved successfully'
    });
  } catch (error) {
    console.error('Error fetching exercise:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Create new exercise
export const createExercise = async (req: Request<Record<string, never>, unknown, CreateExerciseBody>, res: Response): Promise<void> => {
  try {
    const { name, purpose, description, image, duration, videoUrl, difficulty, met: rawMet } = req.body;

    // Validation
    if (!name) {
      res.status(400).json({
        success: false,
        message: 'Exercise name is required'
      });
      return;
    }

    // Calories always follow from intensity and time, so they can't contradict each other.
    const met = metFrom(rawMet) ?? metForExercise(name, purpose);
    const exercise = await prisma.exercise.create({
      data: {
        name,
        purpose: purpose || null,
        description: description || null,
        image: image || null,
        duration: duration || null,
        videoUrl: videoUrl || null,
        difficulty: difficulty || null,
        met,
        caloriesBurnEstimate: caloriesFor(met, duration),
      }
    });

    res.status(201).json({
      success: true,
      data: exercise,
      message: 'Exercise created successfully'
    });
  } catch (error) {
    console.error('Error creating exercise:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Update exercise
export const updateExercise = async (req: Request<{ id: string }, unknown, UpdateExerciseBody>, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { name, purpose, description, image, duration, videoUrl, difficulty, met: rawMet } = req.body;

    // Check if exercise exists
    const existingExercise = await prisma.exercise.findUnique({
      where: { id }
    });

    if (!existingExercise) {
      res.status(404).json({
        success: false,
        message: 'Exercise not found'
      });
      return;
    }

    const updateData: Partial<CreateExerciseBody> & { met?: number } = {};
    if (name !== undefined) updateData.name = name;
    if (purpose !== undefined) updateData.purpose = purpose;
    if (description !== undefined) updateData.description = description;
    if (image !== undefined) updateData.image = image;
    if (duration !== undefined) updateData.duration = duration;
    if (videoUrl !== undefined) updateData.videoUrl = videoUrl;
    if (difficulty !== undefined) updateData.difficulty = difficulty;
    // A new MET or duration recalculates the stored calories (kept for older app builds).
    const met = metFrom(rawMet)
      ?? (existingExercise.met != null ? Number(existingExercise.met) : metForExercise(name ?? existingExercise.name, purpose ?? existingExercise.purpose));
    updateData.met = met;
    const calories = caloriesFor(met, duration ?? existingExercise.duration);
    if (calories != null) updateData.caloriesBurnEstimate = calories;

    const updatedExercise = await prisma.exercise.update({
      where: { id },
      data: updateData
    });

    res.status(200).json({
      success: true,
      data: updatedExercise,
      message: 'Exercise updated successfully'
    });
  } catch (error) {
    console.error('Error updating exercise:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Delete exercise
export const deleteExercise = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    // Check if exercise exists
    const existingExercise = await prisma.exercise.findUnique({
      where: { id }
    });

    if (!existingExercise) {
      res.status(404).json({
        success: false,
        message: 'Exercise not found'
      });
      return;
    }

    await prisma.exercise.delete({
      where: { id }
    });

    res.status(200).json({
      success: true,
      message: 'Exercise deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting exercise:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Search exercises
export const searchExercises = async (req: Request<Record<string, never>, unknown, unknown, ExerciseQuery>, res: Response): Promise<void> => {
  try {
    const { query, purpose, duration } = req.query;

    const whereClause: any = { ...visibleTo(req) };

    if (query) {
      whereClause.OR = [
        {
          name: {
            contains: query,
            mode: 'insensitive'
          }
        },
        {
          description: {
            contains: query,
            mode: 'insensitive'
          }
        }
      ];
    }

    if (purpose) {
      whereClause.purpose = {
        contains: purpose,
        mode: 'insensitive'
      };
    }

    if (duration) {
      whereClause.duration = duration;
    }

    const exercisesPage = await prisma.exercise.findMany({
      ...cursorArgs(req.query),
      orderBy: { id: 'asc' },
      where: whereClause,
      include: {
        // Counts only: these routes are public, so never list who is assigned.
        _count: { select: { userExercises: true } }
      }
    });
    const { items: exercises, nextCursor } = cursorPage(exercisesPage, req.query);

    res.status(200).json({
      success: true,
      data: exercises,
      nextCursor,
      message: 'Exercise search completed successfully'
    });
  } catch (error) {
    console.error('Error searching exercises:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// Get exercises by purpose
export const getExercisesByPurpose = async (req: Request<{ purpose: string }>, res: Response): Promise<void> => {
  try {
    const { purpose } = req.params;

    const exercisesPage = await prisma.exercise.findMany({
      ...cursorArgs(req.query),
      orderBy: { id: 'asc' },
      where: {
        ...visibleTo(req),
        purpose: {
          contains: purpose,
          mode: 'insensitive'
        }
      },
      include: {
        // Counts only: these routes are public, so never list who is assigned.
        _count: { select: { userExercises: true } }
      }
    });
    const { items: exercises, nextCursor } = cursorPage(exercisesPage, req.query);

    res.status(200).json({
      success: true,
      data: exercises,
      nextCursor,
      message: `Exercises for purpose '${purpose}' retrieved successfully`
    });
  } catch (error) {
    console.error('Error fetching exercises by purpose:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};