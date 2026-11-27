-- Joining a challenge now needs an admin's approval. Everyone already in a challenge stays in it.
ALTER TABLE "user_challenges" ADD COLUMN "status" VARCHAR(20) NOT NULL DEFAULT 'JOINED';
ALTER TABLE "user_challenges" ADD COLUMN "requested_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "user_challenges" ADD COLUMN "reviewed_at" TIMESTAMP(3);
ALTER TABLE "user_challenges" ADD COLUMN "rejection_reason" TEXT;

-- Existing rows were requested when they joined.
UPDATE "user_challenges" SET "requested_at" = "joined_at" WHERE "joined_at" IS NOT NULL;

-- CreateIndex
CREATE INDEX "user_challenges_status_requested_at_idx" ON "user_challenges"("status", "requested_at");
