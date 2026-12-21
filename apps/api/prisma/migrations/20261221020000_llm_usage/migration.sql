-- CreateEnum
CREATE TYPE "llm_usage_outcome" AS ENUM ('success', 'error', 'cancelled');

-- CreateTable
CREATE TABLE "llm_usage" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" UUID,
    "conversation_id" UUID,
    "provider" VARCHAR(64) NOT NULL,
    "locality" VARCHAR(8) NOT NULL,
    "model" VARCHAR(128) NOT NULL,
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "latency_ms" INTEGER NOT NULL,
    "first_token_ms" INTEGER,
    "outcome" "llm_usage_outcome" NOT NULL,
    "error_code" VARCHAR(64),

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "llm_usage_provider_created_at_idx" ON "llm_usage"("provider", "created_at");

-- CreateIndex
CREATE INDEX "llm_usage_user_id_created_at_idx" ON "llm_usage"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
