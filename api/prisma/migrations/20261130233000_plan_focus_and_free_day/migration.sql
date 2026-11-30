-- Exercise plans keep the body areas they work on, so plans can be ranked by the user's focus areas.
ALTER TABLE "exercise_plans" ADD COLUMN "focus_areas" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Generated diet plans make every 7th plan day a free (cheat) day within the usual ceiling.
ALTER TABLE "diet_plans" ADD COLUMN "free_day_every" INTEGER;
