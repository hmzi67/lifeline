-- The local date the plan's current day opens on: the day after the previous one was finished.
-- Null: open already.
ALTER TABLE "user_active_diet_plan" ADD COLUMN "day_opens_on" DATE;
