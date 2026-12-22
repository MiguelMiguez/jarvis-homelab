-- AlterTable
ALTER TABLE "reminders" ADD COLUMN "notified_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "reminders_status_notified_at_due_at_idx" ON "reminders"("status", "notified_at", "due_at");
