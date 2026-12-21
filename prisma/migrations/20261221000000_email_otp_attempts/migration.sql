-- Add attempt tracking and email lookup index to EmailOtp
ALTER TABLE "EmailOtp" ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "EmailOtp_email_idx" ON "EmailOtp"("email");
