-- The daily calorie range a diet plan's days stay in (both or neither); empty means none was set.
ALTER TABLE "diet_plans" ADD COLUMN "calories_min" INTEGER,
ADD COLUMN "calories_max" INTEGER;
