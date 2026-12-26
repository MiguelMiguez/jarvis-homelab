-- Persisted rolling summary of long conversations (Stage 1, Increment 1.2)
ALTER TABLE "conversations"
    ADD COLUMN "summary" TEXT,
    ADD COLUMN "summary_updated_at" TIMESTAMPTZ(3);
