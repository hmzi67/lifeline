-- The daily calorie target follows the user's real weight trend: an adjustment in steps of 100 kcal.
ALTER TABLE "questionnaires" ADD COLUMN "calorie_adjustment" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "questionnaires" ADD COLUMN "calorie_adjusted_at" TIMESTAMP(3);
