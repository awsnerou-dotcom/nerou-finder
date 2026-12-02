-- Search Intelligence & Growth Engine, phases 2-6 (docs/seo-engine-phase0.md). Additive only, safe to run twice.
-- To undo: prisma/rollbacks/20261202120000_add_seo_engine_data.down.sql

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_keywords" (
    "id" SERIAL NOT NULL,
    "keyword" TEXT NOT NULL,
    "normalizedKey" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "locationId" TEXT,
    "propertyType" TEXT,
    "transactionIntent" TEXT,
    "bedrooms" INTEGER,
    "clusterId" INTEGER,
    "firstDiscoveredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastDiscoveredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opportunityScore" DOUBLE PRECISION,
    "scoreBreakdown" JSONB,
    "status" TEXT NOT NULL DEFAULT 'candidate',
    "gscImpressions" INTEGER,
    "gscClicks" INTEGER,
    "gscPosition" DOUBLE PRECISION,
    "gscUpdatedAt" TIMESTAMPTZ(6),

    CONSTRAINT "seo_keywords_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_keyword_sources" (
    "keywordId" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "originalText" TEXT NOT NULL,
    "sourceRef" TEXT,
    "discoveredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_keyword_sources_pkey" PRIMARY KEY ("keywordId","source","originalText")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_keyword_metrics" (
    "id" SERIAL NOT NULL,
    "keywordId" INTEGER NOT NULL,
    "metricType" TEXT NOT NULL,
    "valueLow" DECIMAL(16,4),
    "valueHigh" DECIMAL(16,4),
    "details" JSONB,
    "metricDate" DATE NOT NULL,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_keyword_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_clusters" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "locationId" TEXT,
    "propertyType" TEXT,
    "intent" TEXT NOT NULL,
    "bedrooms" INTEGER,
    "primaryKeywordId" INTEGER,
    "targetPath" TEXT,
    "keywordCount" INTEGER NOT NULL DEFAULT 0,
    "matchCount" INTEGER NOT NULL DEFAULT 0,
    "demandImpressions" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_clusters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_keyword_property_matches" (
    "clusterId" INTEGER NOT NULL,
    "propertyId" TEXT NOT NULL,
    "matchScore" DOUBLE PRECISION NOT NULL,
    "reasons" JSONB NOT NULL,
    "computedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_keyword_property_matches_pkey" PRIMARY KEY ("clusterId","propertyId")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_unmatched_demand" (
    "clusterId" INTEGER NOT NULL,
    "demandImpressions" INTEGER NOT NULL DEFAULT 0,
    "matchingListings" INTEGER NOT NULL,
    "neededListings" INTEGER NOT NULL,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_unmatched_demand_pkey" PRIMARY KEY ("clusterId")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_pages" (
    "id" SERIAL NOT NULL,
    "slug" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "canonicalUrl" TEXT NOT NULL,
    "hreflangPairId" INTEGER,
    "clusterKey" TEXT,
    "origin" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "statusReason" TEXT,
    "qualityScore" DOUBLE PRECISION,
    "contentHash" TEXT,
    "propertyCount" INTEGER NOT NULL DEFAULT 0,
    "indexedStatus" TEXT,
    "indexedDetail" TEXT,
    "indexedCheckedAt" TIMESTAMPTZ(6),
    "lastGeneratedAt" TIMESTAMPTZ(6),
    "firstSeenAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMPTZ(6),
    "reviewedBy" TEXT,
    "reviewNote" TEXT,

    CONSTRAINT "seo_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_competitors" (
    "id" SERIAL NOT NULL,
    "domain" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "addedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_competitors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_competitor_keywords" (
    "competitorId" INTEGER NOT NULL,
    "keyword" TEXT NOT NULL,
    "normalizedKey" TEXT NOT NULL,
    "position" DOUBLE PRECISION,
    "url" TEXT,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_competitor_keywords_pkey" PRIMARY KEY ("competitorId","normalizedKey")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_competitor_pages" (
    "competitorId" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "estTraffic" DECIMAL(16,2),
    "topKeyword" TEXT,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_competitor_pages_pkey" PRIMARY KEY ("competitorId","url")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "seo_alerts" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMPTZ(6),
    "resolvedAt" TIMESTAMPTZ(6),

    CONSTRAINT "seo_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "seo_keywords_clusterId_idx" ON "seo_keywords"("clusterId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "seo_keywords_opportunityScore_idx" ON "seo_keywords"("opportunityScore" DESC);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "seo_keywords_status_idx" ON "seo_keywords"("status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "seo_keywords_normalizedKey_language_key" ON "seo_keywords"("normalizedKey", "language");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "seo_keyword_metrics_keywordId_metricType_metricDate_idx" ON "seo_keyword_metrics"("keywordId", "metricType", "metricDate" DESC);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "seo_clusters_key_key" ON "seo_clusters"("key");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "seo_clusters_intent_idx" ON "seo_clusters"("intent");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "seo_keyword_property_matches_propertyId_idx" ON "seo_keyword_property_matches"("propertyId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "seo_pages_status_idx" ON "seo_pages"("status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "seo_pages_slug_language_key" ON "seo_pages"("slug", "language");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "seo_competitors_domain_key" ON "seo_competitors"("domain");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "seo_alerts_key_createdAt_idx" ON "seo_alerts"("key", "createdAt" DESC);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "seo_alerts_resolvedAt_idx" ON "seo_alerts"("resolvedAt");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "seo_keywords" ADD CONSTRAINT "seo_keywords_clusterId_fkey" FOREIGN KEY ("clusterId") REFERENCES "seo_clusters"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "seo_keyword_sources" ADD CONSTRAINT "seo_keyword_sources_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "seo_keywords"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "seo_keyword_metrics" ADD CONSTRAINT "seo_keyword_metrics_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "seo_keywords"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "seo_unmatched_demand" ADD CONSTRAINT "seo_unmatched_demand_clusterId_fkey" FOREIGN KEY ("clusterId") REFERENCES "seo_clusters"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "seo_competitor_keywords" ADD CONSTRAINT "seo_competitor_keywords_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "seo_competitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "seo_competitor_pages" ADD CONSTRAINT "seo_competitor_pages_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "seo_competitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

