-- CreateEnum
CREATE TYPE "automation_action_type" AS ENUM ('notify_digest', 'notify_message', 'homelab_health_report', 'endpoints_health_report', 'productivity_agenda');

-- CreateEnum
CREATE TYPE "automation_run_status" AS ENUM ('succeeded', 'failed', 'skipped_quiet_hours');

-- AlterTable
ALTER TABLE "user_profiles"
ADD COLUMN "ntfy_topic" VARCHAR(64),
ADD COLUMN "quiet_hours_start" INTEGER,
ADD COLUMN "quiet_hours_end" INTEGER;

-- CreateTable
CREATE TABLE "automations" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "schedule_hour" INTEGER NOT NULL,
    "schedule_minute" INTEGER NOT NULL DEFAULT 0,
    "days_of_week" INTEGER[] NOT NULL DEFAULT ARRAY[0, 1, 2, 3, 4, 5, 6]::INTEGER[],
    "action_type" "automation_action_type" NOT NULL,
    "action_config" JSONB NOT NULL DEFAULT '{}',
    "respect_quiet_hours" BOOLEAN NOT NULL DEFAULT true,
    "last_run_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_runs" (
    "id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "automation_run_status" NOT NULL,
    "trigger" VARCHAR(32) NOT NULL,
    "summary" VARCHAR(1000) NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automations_user_id_enabled_idx" ON "automations"("user_id", "enabled");

-- CreateIndex
CREATE INDEX "automation_runs_automation_id_started_at_idx" ON "automation_runs"("automation_id", "started_at");

-- CreateIndex
CREATE INDEX "automation_runs_user_id_started_at_idx" ON "automation_runs"("user_id", "started_at");

-- AddForeignKey
ALTER TABLE "automations" ADD CONSTRAINT "automations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "automations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
