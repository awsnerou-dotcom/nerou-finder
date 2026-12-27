-- Listings sent to the platform's WhatsApp number. Additive only; safe to run twice.
CREATE TABLE IF NOT EXISTS "wa_auth" ("key" TEXT NOT NULL, "value" TEXT NOT NULL, CONSTRAINT "wa_auth_pkey" PRIMARY KEY ("key"));

CREATE TABLE IF NOT EXISTS "wa_bot" (
  "id" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "autoPublish" BOOLEAN NOT NULL DEFAULT true,
  "number" TEXT,
  "lockedBy" TEXT,
  "lockedUntil" TIMESTAMPTZ(6),
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_bot_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "wa_links" (
  "userId" TEXT NOT NULL,
  "jid" TEXT NOT NULL,
  "phone" TEXT,
  "linkedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_links_pkey" PRIMARY KEY ("userId")
);
CREATE UNIQUE INDEX IF NOT EXISTS "wa_links_jid_key" ON "wa_links"("jid");

CREATE TABLE IF NOT EXISTS "wa_codes" ("code" TEXT NOT NULL, "userId" TEXT NOT NULL, "expiresAt" TIMESTAMPTZ(6) NOT NULL, CONSTRAINT "wa_codes_pkey" PRIMARY KEY ("code"));
CREATE INDEX IF NOT EXISTS "wa_codes_userId_idx" ON "wa_codes"("userId");

CREATE TABLE IF NOT EXISTS "wa_threads" (
  "jid" TEXT NOT NULL,
  "propertyId" TEXT,
  "missing" JSONB NOT NULL DEFAULT '[]',
  "photos" JSONB NOT NULL DEFAULT '[]',
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "noticeAt" TIMESTAMPTZ(6),
  CONSTRAINT "wa_threads_pkey" PRIMARY KEY ("jid")
);

CREATE TABLE IF NOT EXISTS "wa_seen" ("id" TEXT NOT NULL, "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "wa_seen_pkey" PRIMARY KEY ("id"));
CREATE INDEX IF NOT EXISTS "wa_seen_at_idx" ON "wa_seen"("at");
