-- Who an exercise plan is for (male, female, other, all), as on diet plans; empty means everyone.
ALTER TABLE "exercise_plans" ADD COLUMN "gender" VARCHAR(20);
