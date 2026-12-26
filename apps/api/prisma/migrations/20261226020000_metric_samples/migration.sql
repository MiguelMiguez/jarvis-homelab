-- CreateTable
CREATE TABLE "metric_samples" (
    "id" UUID NOT NULL,
    "captured_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cpu_load_1m" DOUBLE PRECISION,
    "cpu_usage_pct" DOUBLE PRECISION,
    "cpu_temp_c" DOUBLE PRECISION,
    "memory_used_pct" DOUBLE PRECISION,
    "disk_root_pct" DOUBLE PRECISION,
    "disk_data_pct" DOUBLE PRECISION,
    "gpu_temp_c" DOUBLE PRECISION,
    "gpu_util_pct" DOUBLE PRECISION,
    "gpu_vram_pct" DOUBLE PRECISION,
    "containers_running" INTEGER,
    "containers_unhealthy" INTEGER,
    "warning_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "metric_samples_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "metric_samples_captured_at_idx" ON "metric_samples"("captured_at");
