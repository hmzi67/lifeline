-- Seeded challenges were stored as 'active'; the API and app expect capitals ('ACTIVE').
UPDATE "challenges" SET "status" = UPPER("status") WHERE "status" IS NOT NULL AND "status" <> UPPER("status");
