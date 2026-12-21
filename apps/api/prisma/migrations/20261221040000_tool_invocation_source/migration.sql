-- CreateEnum
CREATE TYPE "tool_invocation_source" AS ENUM ('user', 'llm');

-- AlterTable
ALTER TABLE "tool_invocations" ADD COLUMN     "source" "tool_invocation_source" NOT NULL DEFAULT 'user';
