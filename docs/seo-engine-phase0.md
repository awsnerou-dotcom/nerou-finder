# Nerou Finder — Search Intelligence & Growth Engine
## Phase 0: Audit and Plan (read-only, nothing changed in code, DB or production)

Date: 2026-12-02. Status: **waiting for your approval before Phase 1.**

---

## 0. Summary in 8 lines

1. The database is **Render Postgres**, not Supabase (moved 2026-11-04). So RLS policies and `pg_cron` from the brief do not apply. Admin-only access is enforced in Express middleware; jobs run in-process under a lease row in `seo_jobs` (an advisory lock does not survive Render connection pooling). Details in section 4.
2. About **60% of the brief already exists** and works: bilingual landing pages from real listings, canonical dedupe, price reports, guides, sitemap with hreflang, IndexNow, Search Console connection, demand finder. We extend these; we do not rebuild them.
3. The real gaps: **no history** (Search Console is read as a rolling 28 days and overwritten; Google only keeps 16 months, so every day not stored is lost), **no keyword store**, **no inquiry landing-page attribution**, no competitor data, no job framework.
4. Our data is **tiny**: baseline 223 impressions and 50 clicks in 28 days (to 2026-11-26, mostly brand), about 100 live listings. A big keyword engine would mostly produce lists nobody can serve. The binding constraint is **supply (listings)**, so "unmatched demand → agent outreach" is the most valuable output.
5. Recommended provider stack: **Search Console (free) + our own data + one paid vendor, DataForSEO**, switched on only in Phase 3, hard cap about 25 USD a month (50 USD one-off prepaid minimum).
6. Two things lose data every day and should start first: **daily Search Console storage** and **first-touch attribution on inquiries**. I propose doing them in Phase 1, before the rest.
7. I could not check index coverage: it lives in the Search Console "Pages" report, which has no API. Only the URL Inspection API exists (2,000 per day per property). Until it is wired, "indexed" = **n/a**.
8. Questions I need answered are in section 8.

---

## 1. Audit findings

### 1.1 Stack and data (verified in code)

| Item | Finding |
|---|---|
| Server | One Express file `server.ts` (12,157 lines), Render web service "starter", Singapore, one instance |
| Database | Render Postgres 18 via Prisma. Tables are mostly `{id, a few indexed columns, data: JSON string}`. All collections are loaded into memory at boot (`readDb()`) and diffed back on `writeDb()` |
| Consequence | Fine for 100 listings. Time-series data (daily Search Console rows) must **not** go through this engine; it needs real relational tables read with Prisma directly |
| Auth | JWT + `authMiddleware` + `requireRole`; admin routes under `/api/admin/*` |
| Jobs | 11 `setInterval` sweeps in-process (wanted alerts 10 min, search console 6 h, IndexNow 3 h, etc.). No lock, no run history, no cron service. Safe today because there is one instance |
| Tests | 112 files, 995 tests (vitest + supertest), CI runs lint + tests + build |
| Env vars | `DATABASE_URL, DIRECT_URL, JWT_SECRET, GEMINI_API_KEY, RESEND_API_KEY, APP_URL, GSC_SERVICE_ACCOUNT_JSON` (+ optional flags). No `.env.example` entry for GSC yet |

### 1.2 SEO that already exists

| Capability | Where | Verdict |
|---|---|---|
| Landing pages: deal × type × area × bedrooms, EN + `/ar`, only from live listings, canonical to the most specific page when listing sets are identical | `src/lib/seo.ts` `buildLandingPages` | Good. Reuse as the "page registry source" |
| Page text, title/description, FAQ, ItemList, Breadcrumb, CollectionPage JSON-LD | `seo.ts`, `seoHtml.ts` | Good. FAQ markup no longer produces rich results for most sites (Google restricted it in 2023); harmless if the FAQ is visible, I will verify it is |
| Price reports (area, country, segment) with ≥3 listings and outlier guard | `priceReports.ts`, `dataGuard.ts` | Good |
| Guides (18), area guides, agent/agency profiles | `guides*.ts`, `publicProfile.ts` | Good |
| Sitemap | `GET /sitemap.xml` | **One file, 558 URLs** (279 pages × EN/AR). Includes hreflang and `lastmod` for listings/guides/reports/landing. Not split, no `lastmod` for some static pages. Fine under the 50,000 limit, split later only if growth requires |
| robots.txt | static text | OK: blocks `/api/ /admin/ /control-center/ /workspace/`; allows AI crawlers |
| hreflang | en / ar / x-default on pages and sitemap | OK |
| IndexNow | auto sweep every 3 h | OK |
| llms.txt | dynamic | OK |
| Search Console | `searchConsole.ts`: service account, **last 28 days only**, 3 queries (totals, pages, page+query, 5,000 rows), stored in one file `.search-console.json`, overwritten on each refresh | **Main gap**: no history, no date/device/country dimensions |
| Demand finder | `queryGaps.ts`: GSC phrases → auto-enable 1-listing bedroom pages (cap 10) + "no supply" list | Reuse as the seed of `seo_unmatched_demand` |
| Admin | `SeoCenter.tsx`, `SearchConsolePanel.tsx`, `WeeklyPanel.tsx` (weekly emailed report) | Extend with a "Growth Intelligence" tab |

### 1.3 Measured on the live site (2026-12-02, from this machine, so indicative only)

- Server time to first byte on landing, report, listing pages: **0.37–0.77 s**.
- Earlier Lighthouse mobile (Nov): 93–94, LCP about 3.0 s on the home page. Target in the brief is LCP < 2.5 s; not yet met on home (hero image). Not measured on landing pages in this phase.
- Landing pages carry `index,follow`, correct canonical, hreflang, title ≤ 60-ish characters.
- Scaling risk found earlier: `buildLandingPages` took 3.4 s per call at 1,400 listings across 174 areas (a separate task is already running for this). It must be fixed before any page-generation phase, because the sitemap and every landing request call it.

### 1.4 Inquiry tracking (the attribution gap)

`POST /api/leads` stores `attribution: {source, campaign, utmSource}`. The client only ever sends `campaign` (a paid-campaign id from `?campaignId=`). **Not stored: landing page, referrer, UTM medium/campaign, first-touch time, language.** So "organic inquiries per page" cannot be computed today. Also lead ids are `lead-${Date.now()}` (two inquiries in the same millisecond would collide; low risk, will be fixed when touching this code).

### 1.5 What I could not verify

- **Index coverage / indexed page count**: no API. Owner can read it in Search Console → Pages; or we use URL Inspection API (2,000/day, 600/min per property).
- **Current Search Console numbers beyond the Nov baseline**: the key lives in Render's environment; I did not call production admin endpoints. Please paste the current Performance numbers (clicks, impressions, top queries) if you want them in the baseline.
- **Core Web Vitals field data (CrUX)**: not available for a site this small.

---

## 2. Gap analysis against the brief

| Brief requirement | Status | Plan |
|---|---|---|
| GSC daily sync, 16-month backfill, query/page/country/device/date | Partial (28-day snapshot) | **Build**: date-sliced daily sync into `seo_gsc_daily`; first run backfills up to 16 months |
| Keyword store, sources, normalisation, dedupe, classification | None | **Build** (`seo_keywords`, `seo_keyword_sources`), Arabic normalisation |
| Actual vs estimate separation | n/a | **Build** with separate tables and UI labels |
| Expansion engine | Partial (`specFromQuery` parses queries; `areaNames.ts` merges spellings) | **Build** on top; candidates only, never pages |
| Autocomplete / Trends / Keyword Planner | None | Provider adapters (section 3) |
| Opportunity score with configurable weights | None | **Build** (`seo_config`) |
| Property matching | Exists implicitly (`listingsFor`) | **Build** persisted matches + incremental refresh |
| Unmatched demand | Partial (`queryGaps` "no supply") | **Extend** into table + agent outreach list |
| Quality-gated page generation | Partial (inventory gate, canonical dedupe, bedroom threshold) | **Extend**: add draft/review/published/noindex/retired states, similarity check, publish cap, cannibalisation check |
| Sitemaps | Single file | Extend with `lastmod` fixes; split only when needed |
| URL Inspection verification | None | **Build** (cap 200/day; report "verified" only from API answers) |
| Competitors | None | **Build** weekly job via provider |
| Admin dashboard | SeoCenter + GSC panel | **Extend** with Growth Intelligence tab, CSV export |
| Inquiry attribution | Gap (1.4) | **Build** first-touch capture |
| Job framework with locks, budgets, history | None (bare `setInterval`) | **Build** `seo_jobs`/`seo_job_runs` + lease lock row |
| RLS policies | **Not applicable** | Render Postgres has one app role and no PostgREST/Supabase client, so RLS adds nothing. Protection = admin middleware on every `/api/admin/seo-engine/*` route + audit log (existing `logAudit`) |
| `pg_cron` | **Not applicable** | In-process scheduler (same pattern as today) + a lease row in `seo_jobs` so a second instance or a redeploy overlap never double-runs |

---

## 3. Data sources: feasibility, cost, one recommendation

Prices checked on DataForSEO's public pages today; items marked (unverified) I could not confirm online and must be checked in their pricing calculator before we pay.

| Source | Feasible today? | Notes | Approx. monthly cost at our volume |
|---|---|---|---|
| **Search Console API** | **Yes, already connected** | Only source of real clicks/impressions/positions. Max 25,000 rows per request (we use 5,000 now), 16 months of history, service account already has Restricted access. URL Inspection: 2,000/day per property | 0 |
| **Own data** (listings, districts, aliases, leads, GSC) | **Yes** | Expansion, matching, demand, scoring all work with this alone | 0 |
| **Google Ads Keyword Planner API** | Possible, **not recommended** | Needs Ads account + developer token approval (days to weeks). Accounts without ad spend get only volume *ranges*. Would duplicate what the vendor below gives with no approval | 0 API, but account friction |
| **Autocomplete** | Only via a licensed provider (no official API) | DataForSEO has an autocomplete SERP endpoint (unverified pricing; cheap per request) | about 1–3 USD at 200–500 seeds per month |
| **Google Trends** | Official Trends API exists only in limited access as far as I know (unverified); provider endpoint otherwise | Qatar real-estate terms are probably too sparse for useful trends. **Lowest priority**, optional | about 0–2 USD |
| **SERP / competitors** | Yes, licensed | SERP API: **0.0006 USD per SERP (standard queue, about 5 min), 0.002 live**; same price for any location/language. Tracking 300 keywords weekly ≈ 1,300 SERPs/month ≈ **0.8 USD standard** | about 1–5 USD |
| **Search volume (market estimate)** | Yes, licensed | DataForSEO Keywords Data (Google Ads source). Price per task not confirmed online today (unverified; I recall about 0.075 USD per task of up to 1,000 keywords) | about 1–5 USD |
| **Competitor ranked keywords** | Yes, licensed | DataForSEO Labs. Billing is per request plus per returned keyword; the pricing table I could read was garbled (about 0.12 USD per request + about 0.0012 per item, unverified) | about 5–15 USD |

**Decisive recommendation: DataForSEO as the single paid vendor**, behind a `KeywordSourceProvider` adapter, pay-as-you-go. Why: one contract covers SERP, autocomplete, volume, trends and competitor data; no approval process; prices are per request so the monthly bill is capped by our own budget setting; no subscription. Ahrefs/Semrush APIs start well above 100 USD a month and are not justified at 223 impressions a month.

**Budget guard:** hard monthly cap in config (default **25 USD**), per-day cap, per-run cap, every call logged with units and cost in `seo_job_runs`. Cap reached → provider returns "budget exhausted", job stops, dashboard shows it. Minimum prepaid top-up is **50 USD one-off** (not monthly). Nothing paid is switched on until you say so.

**Not recommended now:** direct scraping of google.com (violates the brief and Google's terms), Ahrefs/Semrush.

---

## 4. Proposed schema (additive only)

Conventions: new real tables, **not** the JSON-blob engine. Accessed through Prisma `$queryRaw`/new models from a new module `server-seo.ts`; existing tables, routes and `readDb()` are untouched. One Prisma migration per phase, each with an explicit `down.sql` kept in `prisma/rollbacks/`. Everything idempotent (`IF NOT EXISTS`). Property ids are text (`prop-...`), which is already the primary key of the existing `Property` table.

```sql
-- ===== Phase 1 ===========================================================
CREATE TABLE IF NOT EXISTS seo_config (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,           -- feature flags, score weights, thresholds, budgets
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text
);

CREATE TABLE IF NOT EXISTS seo_location_taxonomy (
  id          text PRIMARY KEY,          -- slug, e.g. 'lusail-city'
  parent_id   text REFERENCES seo_location_taxonomy(id),
  level       text NOT NULL,             -- country | city | district | community
  name_en     text NOT NULL,
  name_ar     text NOT NULL,
  aliases     text[] NOT NULL DEFAULT '{}',   -- spelling variants (لوسيل/لوسايل, Pearl/اللؤلؤة)
  source      text NOT NULL,             -- 'listings' | 'seed' | 'admin'
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS seo_loc_parent_idx ON seo_location_taxonomy(parent_id);
CREATE INDEX IF NOT EXISTS seo_loc_aliases_gin ON seo_location_taxonomy USING gin(aliases);

CREATE TABLE IF NOT EXISTS seo_jobs (
  name        text PRIMARY KEY,
  enabled     boolean NOT NULL DEFAULT false,
  schedule    text NOT NULL,             -- 'daily 03:00 Asia/Qatar'
  daily_budget_units numeric,
  last_run_at timestamptz
);
CREATE TABLE IF NOT EXISTS seo_job_runs (
  id          bigserial PRIMARY KEY,
  job_name    text NOT NULL REFERENCES seo_jobs(name),
  status      text NOT NULL,             -- running | ok | failed | skipped_locked | budget_exhausted
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  rows_processed integer NOT NULL DEFAULT 0,
  api_units   numeric NOT NULL DEFAULT 0,
  api_cost_usd numeric NOT NULL DEFAULT 0,
  error       text
);
CREATE INDEX IF NOT EXISTS seo_job_runs_job_idx ON seo_job_runs(job_name, started_at DESC);

-- ===== Phase 2: real data ================================================
CREATE TABLE IF NOT EXISTS seo_gsc_daily (       -- ACTUAL Search Console data only
  date        date NOT NULL,
  query       text NOT NULL,
  page        text NOT NULL,
  country     text NOT NULL DEFAULT '',
  device      text NOT NULL DEFAULT '',
  clicks      integer NOT NULL,
  impressions integer NOT NULL,
  ctr         real NOT NULL,
  position    real NOT NULL,
  fetched_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date, query, page, country, device)
);
CREATE INDEX IF NOT EXISTS seo_gsc_query_idx ON seo_gsc_daily(query, date);
CREATE INDEX IF NOT EXISTS seo_gsc_page_idx  ON seo_gsc_daily(page, date);

CREATE TABLE IF NOT EXISTS seo_clusters (
  id           bigserial PRIMARY KEY,
  key          text NOT NULL UNIQUE,     -- 'rent|apartments|west-bay|2|en'
  language     text NOT NULL,
  location_id  text REFERENCES seo_location_taxonomy(id),
  property_type text,
  intent       text NOT NULL,            -- buy | rent | sell | invest | short_term | long_term
  bedrooms     smallint,
  primary_keyword_id bigint,
  target_page_id bigint,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS seo_keywords (
  id          bigserial PRIMARY KEY,
  keyword     text NOT NULL,             -- original string, never altered
  normalized_key text NOT NULL,          -- Arabic/English normalised, dedupe key
  language    text NOT NULL,             -- ar | en
  location_id text REFERENCES seo_location_taxonomy(id),
  property_type text,
  transaction_intent text,
  bedrooms    smallint,
  cluster_id  bigint REFERENCES seo_clusters(id),
  first_discovered_at timestamptz NOT NULL DEFAULT now(),
  last_discovered_at  timestamptz NOT NULL DEFAULT now(),
  opportunity_score real,                -- NULL = not scored yet
  score_breakdown jsonb,                 -- every component, for "why this score"
  status      text NOT NULL DEFAULT 'candidate',  -- candidate | validated | opportunity | ignored
  UNIQUE (normalized_key, language)
);
CREATE INDEX IF NOT EXISTS seo_kw_cluster_idx ON seo_keywords(cluster_id);
CREATE INDEX IF NOT EXISTS seo_kw_score_idx   ON seo_keywords(opportunity_score DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS seo_keyword_sources (  -- all provenance, dedupe never loses one
  keyword_id  bigint NOT NULL REFERENCES seo_keywords(id) ON DELETE CASCADE,
  source      text NOT NULL,             -- gsc | own_expansion | autocomplete | trends | planner | serp_related | serp_paa | competitor
  source_ref  text,
  original_text text NOT NULL,           -- exact string as that source gave it
  discovered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (keyword_id, source, original_text)
);

CREATE TABLE IF NOT EXISTS seo_keyword_metrics (  -- NOT for Search Console actuals (those stay in seo_gsc_daily)
  id          bigserial PRIMARY KEY,
  keyword_id  bigint NOT NULL REFERENCES seo_keywords(id) ON DELETE CASCADE,
  metric_type text NOT NULL CHECK (metric_type IN ('market_estimate','trend_index','competition')),
  value_low   numeric,                   -- estimates are ranges; NULL = n/a
  value_high  numeric,
  details     jsonb,
  metric_date date NOT NULL,
  source      text NOT NULL,
  fetched_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS seo_km_idx ON seo_keyword_metrics(keyword_id, metric_type, metric_date DESC);

-- ===== Phase 4: matching and demand ======================================
CREATE TABLE IF NOT EXISTS seo_keyword_property_matches (
  cluster_id  bigint NOT NULL REFERENCES seo_clusters(id) ON DELETE CASCADE,
  property_id text   NOT NULL REFERENCES "Property"(id) ON DELETE CASCADE,
  match_score real   NOT NULL,
  reasons     jsonb  NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cluster_id, property_id)
);
CREATE INDEX IF NOT EXISTS seo_kpm_prop_idx ON seo_keyword_property_matches(property_id);

CREATE TABLE IF NOT EXISTS seo_unmatched_demand (
  cluster_id  bigint PRIMARY KEY REFERENCES seo_clusters(id) ON DELETE CASCADE,
  demand_impressions integer NOT NULL DEFAULT 0,   -- actual GSC, 28 d
  demand_estimate_low numeric, demand_estimate_high numeric,
  matching_listings integer NOT NULL,
  needed_listings integer NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ===== Phase 5: pages (registry/overlay over code-built pages) =============
CREATE TABLE IF NOT EXISTS seo_pages (
  id          bigserial PRIMARY KEY,
  slug        text NOT NULL,
  language    text NOT NULL,
  canonical_url text NOT NULL,
  hreflang_pair_id bigint,
  cluster_id  bigint REFERENCES seo_clusters(id),
  origin      text NOT NULL,             -- 'legacy' (already live) | 'engine'
  status      text NOT NULL DEFAULT 'draft',   -- draft|review|published|noindex|retired
  status_reason text,
  quality_score real,
  content_hash text,
  property_count integer NOT NULL DEFAULT 0,
  indexed_status text,                   -- NULL = unknown; 'verified_indexed' only from URL Inspection API
  indexed_checked_at timestamptz,
  last_generated_at timestamptz,
  published_at timestamptz,
  UNIQUE (slug, language)
);

-- ===== Phase 6: competitors ================================================
CREATE TABLE IF NOT EXISTS seo_competitors (
  id bigserial PRIMARY KEY, domain text NOT NULL UNIQUE,
  source text NOT NULL,                  -- 'serp_discovery' | 'admin'
  active boolean NOT NULL DEFAULT true, added_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS seo_competitor_keywords (
  competitor_id bigint NOT NULL REFERENCES seo_competitors(id) ON DELETE CASCADE,
  keyword_id bigint NOT NULL REFERENCES seo_keywords(id) ON DELETE CASCADE,
  position real, url text, source text NOT NULL, fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (competitor_id, keyword_id)
);
CREATE TABLE IF NOT EXISTS seo_competitor_pages (
  competitor_id bigint NOT NULL REFERENCES seo_competitors(id) ON DELETE CASCADE,
  url text NOT NULL, est_traffic numeric, top_keyword text,
  source text NOT NULL, fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (competitor_id, url)
);
```

**Admin-only:** no RLS (see section 2). Every new route sits under `/api/admin/seo-engine/*` behind the existing admin middleware and writes to the existing audit log.

**Attribution (no migration):** `Lead.data.attribution` is JSON, so we add fields in code only: `landingPath`, `referrerHost` (host only, no full URL), `utmMedium`, `utmCampaign`, `firstTouchAt`, `lang`, `channel` (`organic` | `paid` | `direct` | `referral` | `social` | `unknown`). Captured on first page view into `sessionStorage`, sent with the inquiry. No cookies, no IP, no ids; the privacy page gets one sentence.

**Feature flags** (in `seo_config`, default OFF, plus env kill switch `SEO_ENGINE=off`): `gsc_history_sync`, `keyword_store`, `expansion`, `provider_dataforseo`, `property_matching`, `page_engine_auto_publish`, `competitors`, `attribution_capture`.

**New env vars** (will be added to `.env.example` with descriptions): `SEO_ENGINE`, `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, `SEO_PROVIDER_MONTHLY_CAP_USD`, `SEO_PROVIDER_DAILY_CAP_USD`; existing `GSC_SERVICE_ACCOUNT_JSON` documented there too.

---

## 5. Phased plan

I propose **one change to the order**: move the two "data is lost every day" items to the front (Phase 1).

| Phase | Content | Effort (my estimate) | Rollback |
|---|---|---|---|
| **1 Foundation** | Migration for config/taxonomy/jobs; seed taxonomy from existing districts + `areaNames.ts`; provider interface + "not configured" state; job runner (lease lock, run history, budgets); admin skeleton tab; **daily GSC storage starts (28-day window, keeps history from day 1)**; **first-touch attribution capture**; fix `buildLandingPages` speed | 2–3 days | Flags off; `down.sql` drops only the new tables; code path never touched when flag off |
| **2 Real data** | GSC date-sliced backfill (up to 16 months), keyword store, Arabic normalisation, dedupe, classification, GSC-vs-estimate separation in UI | 2 days | Same |
| **3 Expansion & scoring** | Combinatorial candidates from our own locations/types (candidates only), DataForSEO adapter (autocomplete, volume, SERP) with budget guard, opportunity score + clusters | 3 days | Provider flag off |
| **4 Matching & demand** | Persisted matches, incremental refresh on listing change + nightly reconcile, unmatched demand → **agent outreach list** | 2 days | Drop two tables |
| **5 Pages** | Status lifecycle over existing pages, similarity + cannibalisation checks, daily publish cap, URL Inspection verification, noindex-instead-of-404 | 3–4 days | `page_engine_auto_publish` off = today's behaviour |
| **6 Competitors & dashboard** | Competitor discovery from SERPs, gaps, full dashboard, CSV, attribution reports | 3–4 days | Flags |
| **7 Hardening** | Monitoring (drops, 5xx, de-index), alerts, docs `docs/seo-engine.md`, runbook, rollout of ~20 pages, review after 2–4 weeks | 2 days | n/a |

About 17–20 working days of effort in total; calendar time depends on your approvals and on waiting for data to accumulate.

Every phase ends with: tests, lint, build, CI, a "how to verify" note, then I wait for your "go". Migrations are tested first on a disposable local Postgres (up and down), and **a backup of the production database is taken before each production migration** (needs your OK each time).

---

## 6. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| **Scaled thin pages** violate Google's spam policy ("scaled content abuse"), and the brief's combinatorial generation points that way | Whole-site demotion | Expansion output is *research only*. A page exists only with real listings; thresholds, similarity check, publish cap, noindex-instead-of-404, owner review queue |
| Raising the minimum from today's 1 listing to the brief's 3 would demote some pages that already have impressions | Lost traffic | Gate uses GSC data: a page with impressions is protected and gets "needs more listings" instead of noindex. I will measure how many pages are affected before changing anything and ask you |
| Supply is the real bottleneck (about 100 listings) | Engine reports demand we cannot serve | Phase 4 outreach list is the main product; do not expect page growth from the engine alone |
| Tiny GSC volume makes scores noisy | Wrong prioritisation | Scores show confidence and "n/a" when data is thin; weights tunable; no automatic action on a score under a minimum-impressions floor |
| Single instance, in-process jobs; redeploy kills a running job | Half-done run | Idempotent jobs, resumable cursors, lease lock, run status `failed` visible |
| Memory engine (`readDb`) + new heavy queries | Slow API | New tables bypass `readDb`; indexes above; jobs off-peak |
| Paid provider cost creep | Unexpected bill | Hard caps, prepaid balance, off by default |
| Provider price/availability differ from what I could read | Budget error | Verify in their calculator before the first top-up (I flagged unverified items) |
| Migration on production Postgres | Outage (it happened once during the Supabase move) | Additive only, `IF NOT EXISTS`, pre-deploy step already exists in `render.yaml`, backup first, down scripts |
| Attribution privacy | Compliance | Host-only referrer, no cookies/ids, privacy page sentence, consent text reviewed |
| Arabic normalisation errors merge distinct terms | Wrong dedupe | Original strings always kept in `seo_keyword_sources`; unit tests with real examples |
| Lighthouse LCP on home above 2.5 s | Ranking signal | Separate fix (server-render first hero image) tracked in Phase 7 |

---

## 7. Definition of done (unchanged from the brief, plus)

All existing 995 tests still pass; no existing route or table changed; each flag documented; rollback per phase; `docs/seo-engine.md`; no metric stored without `source` + `fetched_at`; no "indexed" claim without a URL Inspection answer.

---

## 8. Decisions I need from you

1. **Approve the order change** (history + attribution first inside Phase 1)? (recommended: yes)
2. **DataForSEO**: OK as the single paid vendor, to be activated only in Phase 3, with a 25 USD/month cap? You would create the account and put the login in Render yourself; nothing is bought now.
3. **Minimum listings per page**: keep today's rule (1, and 2 for bedroom pages) for existing pages and use 3 only for *new engine pages* (recommended), or apply 3 to everything?
4. **Competitors**: do you want to name 3–5 known Qatar competitors now, or let the SERP discovery find them (recommended; I will not assume any)?
5. **Notifications for job failures**: dashboard + email to platform admins (existing Resend setup), or also WhatsApp? (no WhatsApp hook exists in the code today)
6. **Search Console numbers**: please send the current Performance totals if you want them as the official baseline.

Reply "go" for Phase 1 (or tell me what to change in this plan).
