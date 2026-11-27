-- Who an exercise plan is for; empty means everyone.
ALTER TABLE "exercise_plans" ADD COLUMN "goal" VARCHAR(50);
