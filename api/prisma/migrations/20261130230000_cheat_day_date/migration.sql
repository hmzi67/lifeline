-- The user's local day a cheat meal belongs to, so "one cheat day a week" and its calorie ceiling
-- count the right day around midnight. Older entries keep it empty and are read from logged_at.
ALTER TABLE "cheat_days" ADD COLUMN "date" DATE;
CREATE INDEX "cheat_days_user_id_date_idx" ON "cheat_days"("user_id", "date");
