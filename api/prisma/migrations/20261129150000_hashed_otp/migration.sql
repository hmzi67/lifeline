-- One-time codes are stored as a keyed hash (64 hex characters) instead of plain text.
ALTER TABLE "users" ALTER COLUMN "otp" TYPE VARCHAR(64);
-- Plain-text codes still waiting to be used can't be checked any more; drop them (they live 15 minutes).
UPDATE "users" SET "otp" = NULL, "otp_expires_at" = NULL, "otp_attempts" = 0 WHERE "otp" IS NOT NULL;
