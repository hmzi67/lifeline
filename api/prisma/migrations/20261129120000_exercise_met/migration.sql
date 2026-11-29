-- Exercise calories come from intensity (MET), the time done and the user's weight.
-- caloriesBurnEstimate was an AI guess "for a typical session" with no length, so plan days
-- added up to e.g. 1220 kcal for 19 minutes.
ALTER TABLE "exercises" ADD COLUMN "met" DECIMAL(4,1);

-- MET from the exercise name (same table as src/utils/exerciseCalories.ts metForExercise).
UPDATE "exercises" SET "met" = CASE
  WHEN "name" ~* '\y(stretch\w*|mobility|cool[ -]?down|breath\w*|foam roll\w*|(arm|hip|ankle|neck|shoulder|knee|wrist)s? (circle|roll|rotation)s?|warm[ -]?up|cat[ -]cow)\y' THEN 2.5
  WHEN "name" ~* '\y(burpees?|jump(ing)?[ -]?(squats?|lunges?|ropes?)|skipping|tuck jumps?|box jumps?|sprints?|jumping jacks?|star jumps?|high knees?|mountain climbers?|skaters?|butt kicks?|plyo\w*)\y' THEN 8
  WHEN "name" ~* '\y(planks?|crunch(es)?|sit[ -]?ups?|bridges?|dead bugs?|bird dogs?|hollow|leg raises?|twists?|rotations?|superman|supermans|core|abs?)\y' THEN 3.8
  WHEN "name" ~* '\y(run|runs|running|jog|jogging)\y' THEN 9
  WHEN "name" ~* '\y(cycling|bike|biking|spin|spinning|rowing machine|rower|ergometer|swim|swimming)\y' THEN 7
  WHEN "name" ~* '\y(kettlebell swings?|thrusters?|cleans?|snatch(es)?)\y' THEN 6
  WHEN "name" ~* '\y(squats?|lunges?|step[ -]?ups?|deadlifts?|hinges?|good mornings?|wall sits?)\y' THEN 5
  WHEN "name" ~* '\y(push[ -]?ups?|press(es)?|dips?|pull[ -]?ups?|chin[ -]?ups?|rows?|curls?|raises?|fly|flyes|flies|extensions?|shrugs?)\y' THEN 4
  WHEN "name" ~* '\y(march|marching|marches|walk|walks|walking|step touch(es)?|side steps?)\y' THEN 3.5
  WHEN "name" ~* '\y(yoga|pilates)\y' THEN 3
  WHEN coalesce("purpose", '') ~* '(cardio|hiit)' THEN 7
  ELSE 4
END;

-- Older app builds still show caloriesBurnEstimate: make it kcal for the exercise's own
-- duration at 70 kg (seconds when the text says sec/s, else minutes), never 0 when timed.
WITH timed AS (
  SELECT "id",
         substring("duration" from '(\d+(?:\.\d+)?)')::numeric AS amount,
         ("duration" ~* '(sec|\d\s*s\M)') AS in_seconds
  FROM "exercises"
  WHERE "duration" ~ '\d'
)
UPDATE "exercises" e
SET "calories_burn_estimate" = GREATEST(1, ROUND(e."met" * 3.5 * 70 / 200
      * CASE WHEN t.in_seconds THEN t.amount / 60 ELSE t.amount END))
FROM timed t
WHERE t."id" = e."id" AND t.amount > 0;

UPDATE "exercise_details" d
SET "calories" = e."calories_burn_estimate"
FROM "exercises" e
WHERE d."exercise_id" = e."id" AND e."calories_burn_estimate" IS NOT NULL;
