-- AlterTable
ALTER TABLE "users" ADD COLUMN "totp_secret_enc" VARCHAR(256),
ADD COLUMN "totp_enabled_at" TIMESTAMPTZ(3),
ADD COLUMN "totp_recovery_hashes" JSONB;
