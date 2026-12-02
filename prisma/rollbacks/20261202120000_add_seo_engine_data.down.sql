-- Undo of migrations/20261202120000_add_seo_engine_data. Drops ONLY the engine's phase 2-6 tables and the data in them
-- (keywords, clusters, matches, page registry, competitors, alerts). The phase 1 tables and everything else stay.
-- Then:  DELETE FROM _prisma_migrations WHERE migration_name = '20261202120000_add_seo_engine_data';
DROP TABLE IF EXISTS "seo_alerts";
DROP TABLE IF EXISTS "seo_competitor_pages";
DROP TABLE IF EXISTS "seo_competitor_keywords";
DROP TABLE IF EXISTS "seo_competitors";
DROP TABLE IF EXISTS "seo_pages";
DROP TABLE IF EXISTS "seo_unmatched_demand";
DROP TABLE IF EXISTS "seo_keyword_property_matches";
DROP TABLE IF EXISTS "seo_keyword_metrics";
DROP TABLE IF EXISTS "seo_keyword_sources";
DROP TABLE IF EXISTS "seo_keywords";
DROP TABLE IF EXISTS "seo_clusters";
