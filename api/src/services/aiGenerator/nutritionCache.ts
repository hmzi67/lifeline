import { Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';
import type { NutritionStore, Per100g } from './usda.js';

/** USDA answers are kept this long; the same ingredient names come up in almost every plan. */
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * USDA lookups kept in the database, so a restart doesn't send every plan's ingredients to USDA
 * again (its hourly limit was the generator's slowest step). "Not found" is kept too.
 */
export const databaseNutritionStore: NutritionStore = {
  get: async (key) => {
    const row = await prisma.nutritionCache.findUnique({ where: { query: key } });
    if (!row || Date.now() - row.fetchedAt.getTime() > KEEP_MS) return null;
    return { food: (row.per100g as Per100g | null) ?? null };
  },
  set: async (key, food) => {
    const per100g = food ? (food as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
    await prisma.nutritionCache.upsert({ where: { query: key }, create: { query: key, per100g }, update: { per100g, fetchedAt: new Date() } });
  },
};
