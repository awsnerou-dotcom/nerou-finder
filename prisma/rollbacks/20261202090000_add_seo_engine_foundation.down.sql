-- Undo of migrations/20261202090000_add_seo_engine_foundation. Drops ONLY the engine's own tables (and the data in them:
-- the stored Search Console history, so take a copy first if you want to keep it). Nothing else is touched.
-- Run by hand:  psql "$DIRECT_URL" -f prisma/rollbacks/20261202090000_add_seo_engine_foundation.down.sql
-- Then remove the row from Prisma's history:  DELETE FROM _prisma_migrations WHERE migration_name = '20261202090000_add_seo_engine_foundation';
DROP TABLE IF EXISTS "seo_gsc_daily";
DROP TABLE IF EXISTS "seo_job_runs";
DROP TABLE IF EXISTS "seo_jobs";
DROP TABLE IF EXISTS "seo_location_taxonomy";
DROP TABLE IF EXISTS "seo_config";
