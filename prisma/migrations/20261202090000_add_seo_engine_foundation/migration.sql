-- Search Intelligence & Growth Engine, phase 1 (docs/seo-engine-phase0.md).
-- Additive only and safe to run twice: new tables, nothing existing is altered.
-- To undo: prisma/rollbacks/20261202090000_add_seo_engine_foundation.down.sql

CREATE TABLE IF NOT EXISTS "seo_config" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedBy" TEXT,

    CONSTRAINT "seo_config_pkey" PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "seo_location_taxonomy" (
    "id" TEXT NOT NULL,
    "parentId" TEXT,
    "level" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "aliases" TEXT[],
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_location_taxonomy_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "seo_jobs" (
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "schedule" TEXT NOT NULL,
    "dailyBudgetUnits" DECIMAL(14,4),
    "lastRunAt" TIMESTAMPTZ(6),
    "lockedUntil" TIMESTAMPTZ(6),
    "lockedBy" TEXT,

    CONSTRAINT "seo_jobs_pkey" PRIMARY KEY ("name")
);

CREATE TABLE IF NOT EXISTS "seo_job_runs" (
    "id" SERIAL NOT NULL,
    "jobName" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(6),
    "rowsProcessed" INTEGER NOT NULL DEFAULT 0,
    "apiUnits" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "apiCostUsd" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "error" TEXT,
    "detail" JSONB,

    CONSTRAINT "seo_job_runs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "seo_gsc_daily" (
    "date" DATE NOT NULL,
    "query" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT '',
    "device" TEXT NOT NULL DEFAULT '',
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "ctr" DOUBLE PRECISION NOT NULL,
    "position" DOUBLE PRECISION NOT NULL,
    "fetchedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_gsc_daily_pkey" PRIMARY KEY ("date","query","page","country","device")
);

CREATE INDEX IF NOT EXISTS "seo_location_taxonomy_parentId_idx" ON "seo_location_taxonomy"("parentId");
CREATE INDEX IF NOT EXISTS "seo_job_runs_jobName_startedAt_idx" ON "seo_job_runs"("jobName", "startedAt" DESC);
CREATE INDEX IF NOT EXISTS "seo_gsc_daily_query_date_idx" ON "seo_gsc_daily"("query", "date");
CREATE INDEX IF NOT EXISTS "seo_gsc_daily_page_date_idx" ON "seo_gsc_daily"("page", "date");

DO $$ BEGIN
  ALTER TABLE "seo_location_taxonomy" ADD CONSTRAINT "seo_location_taxonomy_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "seo_location_taxonomy"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "seo_job_runs" ADD CONSTRAINT "seo_job_runs_jobName_fkey" FOREIGN KEY ("jobName") REFERENCES "seo_jobs"("name") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
