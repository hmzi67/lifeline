-- What a plan's meals are made of, so plans can be kept away from users who exclude a food
-- (Dairy, Gluten, Eggs, Fish) and matched to a diet type.
ALTER TABLE "diet_plans"
  ADD COLUMN "diet_type" VARCHAR(50),
  ADD COLUMN "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
  -- True once every meal's ingredients were read, so an empty list means "none".
  ADD COLUMN "allergens_checked" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "diet_plan_meals"
  ADD COLUMN "ingredients" JSONB,
  ADD COLUMN "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[];
