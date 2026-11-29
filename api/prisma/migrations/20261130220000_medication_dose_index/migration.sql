-- One taken/skipped record per dose, not per day: a "Twice daily" medicine could only ever
-- record its first dose. Existing records are the day's first dose (0).
ALTER TABLE "medication_intakes" ADD COLUMN "dose_index" INTEGER NOT NULL DEFAULT 0;

DROP INDEX "medication_intakes_medication_id_date_key";
CREATE UNIQUE INDEX "medication_intakes_medication_id_date_dose_index_key" ON "medication_intakes"("medication_id", "date", "dose_index");
