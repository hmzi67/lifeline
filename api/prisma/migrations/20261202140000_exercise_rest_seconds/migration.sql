-- Rest between sets gets its own column. The admin's "Rest Between Sets" (seconds) was saved in
-- time_required, which the app reads as the exercise's time, so a 60-second rest showed as 60 minutes.
ALTER TABLE "exercise_details" ADD COLUMN "rest_seconds" INTEGER;

-- Only the admin's rest field wrote bare numbers there (seeds and generators write "20 min"):
-- move them to rest_seconds and clear time_required, so the app falls back to the exercise's duration.
UPDATE "exercise_details"
SET "rest_seconds" = LEAST(CAST(TRIM("time_required") AS INTEGER), 600),
    "time_required" = NULL
WHERE "time_required" ~ '^\s*\d{1,4}\s*$';
