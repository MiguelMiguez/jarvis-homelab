-- CreateEnum
CREATE TYPE "message_status" AS ENUM ('pending', 'streaming', 'complete', 'error', 'cancelled');

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "error_code" VARCHAR(64),
ADD COLUMN     "error_message" VARCHAR(500),
ADD COLUMN     "status" "message_status" NOT NULL DEFAULT 'complete';
