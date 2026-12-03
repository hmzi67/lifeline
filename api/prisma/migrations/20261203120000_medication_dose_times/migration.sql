-- Each dose's own time, picked by the user (twice / three / four times daily).
ALTER TABLE "medications" ADD COLUMN "dose_times" TEXT[] DEFAULT ARRAY[]::TEXT[];
