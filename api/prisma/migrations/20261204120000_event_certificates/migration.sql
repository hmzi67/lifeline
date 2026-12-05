-- Campus sign-up events and the certificates of participation sent for them.
-- CreateTable
CREATE TABLE "certificate_events" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "venue" VARCHAR(200) NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "grace_minutes" INTEGER NOT NULL DEFAULT 120,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "share_message" VARCHAR(280),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "certificate_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_certificates" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "certificate_events_is_active_starts_at_idx" ON "certificate_events"("is_active", "starts_at");

-- CreateIndex
CREATE INDEX "event_certificates_user_id_idx" ON "event_certificates"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "event_certificates_event_id_user_id_key" ON "event_certificates"("event_id", "user_id");

-- AddForeignKey
ALTER TABLE "event_certificates" ADD CONSTRAINT "event_certificates_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "certificate_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_certificates" ADD CONSTRAINT "event_certificates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

