-- Exercise calories come from intensity (MET), the time done and the user's weight.
-- caloriesBurnEstimate was an AI guess "for a typical session" with no length, so plan days
-- added up to e.g. 1220 kcal for 19 minutes.
ALTER TABLE "exercises" ADD COLUMN "met" DECIMAL(4,1);

-- MET from the exercise name (same table as src/utils/exerciseCalories.ts metForExercise).
UPDATE "exercises" SET "met" = CASE
  WHEN "name" ~* '(burpee|jump(ing)?[ -]?(squat|lunge|rope)|skipping|tuck jump|box jump|sprint)' THEN 8
  WHEN "name" ~* '(jumping jack|star jump|high knee|mountain climber|skater|butt kick|plyo)' THEN 8
  WHEN "name" ~* '(run|jog)' THEN 9
  WHEN "name" ~* '(cycl|bike|spin)' THEN 7
  WHEN "name" ~* '(row(ing)? machine|erg)' THEN 7
  WHEN "name" ~* 'swim' THEN 7
  WHEN "name" ~* '(kettlebell swing|thruster|clean|snatch)' THEN 6
  WHEN "name" ~* '(squat|lunge|step[ -]?up|deadlift|hinge|good morning|split)' THEN 5
  WHEN "name" ~* '(push[ -]?up|press|dip|pull[ -]?up|chin[ -]?up|row|curl|raise|fly|extension|shrug)' THEN 4
  WHEN "name" ~* '(plank|crunch|sit[ -]?up|bridge|dead bug|bird dog|hollow|leg raise|twist|superman|core|ab)' THEN 3.8
  WHEN "name" ~* '(march|walk|step touch|side step)' THEN 3.5
  WHEN "name" ~* '(yoga|pilates)' THEN 3
  WHEN "name" ~* '(stretch|mobility|cool[ -]?down|breath|foam roll|circle|rotation|warm[ -]?up)' THEN 2.5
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
