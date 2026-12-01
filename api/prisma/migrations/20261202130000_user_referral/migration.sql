-- The referral code a user entered at email sign-up. Their first card payment gets the
-- code's discount (unless a bigger coupon is used); the code going away keeps the user.
ALTER TABLE "users" ADD COLUMN "referred_by_code_id" TEXT;

CREATE INDEX "users_referred_by_code_id_idx" ON "users"("referred_by_code_id");

ALTER TABLE "users" ADD CONSTRAINT "users_referred_by_code_id_fkey" FOREIGN KEY ("referred_by_code_id") REFERENCES "referral_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
