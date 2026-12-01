-- When the user last used the app or site, for the admin's Users list (which showed the sign-up date).
ALTER TABLE "users" ADD COLUMN "last_active_at" TIMESTAMP(3);
