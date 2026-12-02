# Nerou Finder growth engine

Plan and audit: `docs/seo-engine-phase0.md`. This file is the runbook for what is built (all seven phases).

The engine runs by itself: every part is on by default, jobs run on a schedule inside the server, and an admin can still turn any part off (Admin, SEO Center, Growth engine) or stop everything with `SEO_ENGINE=off` in Render's environment. Nothing paid is used. No number is invented: Google figures come only from Search Console and are labelled *Actual*; anything that would need a paid data provider (market volume, competitor rankings fetched by a tool) shows *n/a*.

## What it does, in order

1. **Search Console history** (`gsc_history_sync`, daily): stores Google's real results by day, phrase, page, country and device in `seo_gsc_daily`. The first run reads everything Google still keeps (about 16 months), then re-reads the last 7 days each time (Google corrects recent days). Phrases Google hides for privacy are not in these rows (Google's rule).
2. **Places list** (`taxonomy_sync`, daily): one row per place with English and Arabic names and every spelling (`seo_location_taxonomy`). Rows an admin edited are never overwritten.
3. **Keywords** (`keyword_pipeline`, daily): reads what people searched (last 28 stored days), writes each phrase once however it is spelled or ordered (`seo_keywords`, with every original wording and source kept in `seo_keyword_sources`), reads it into deal / kind of home / place / size / wishes, and adds **ideas** made from our own places and kinds of home (research only: an idea never becomes a page by itself). Keywords are grouped into **clusters** (one deal, one kind of home, one place, one size, one language).
4. **Matching and scores** (`matching`, whenever listings change, and a full pass nightly): matches each cluster to the real live homes (a place also covers the places inside it; a home posted twice counts once) in `seo_keyword_property_matches`; lists searches people make that we have fewer than 3 homes for (`seo_unmatched_demand`); scores every keyword 0-100 from demand, intent, room to climb, competition, homes, language and page competition. Parts with no data are left out, not guessed, and shown as such; a phrase nobody was seen searching is capped at 35.
5. **Pages** (`pages_sync`, every 6 hours): keeps a registry of every page (`seo_pages`). Pages that existed when the engine started are *legacy* and stay exactly as they were. A **new** page must pass the gates: at least 3 homes (setting), not the same search as another page, not a near copy of another page (85% of the same homes), real title and description; and at most 5 new pages go live a day (setting). A page failing only the count waits as *draft*; failing another gate it goes to *review*; a live new page that starts failing is switched to *noindex*. Draft / review / noindex pages stay reachable for visitors but carry `noindex,follow` and are out of the sitemap and IndexNow. A page whose homes are all gone is *retired* and its address answers `301` to the same search with fewer words (never a dead end). An admin can approve, hide or restore any page with a written reason; the decision stays until the page has no homes.
6. **Sitemap**: one `/sitemap.xml` while it holds up to 25,000 entries (set `SITEMAP_SPLIT_AT` to change); above that `/sitemap.xml` becomes an index of `/sitemap-<kind>-<n>.xml` files (properties, locations, guides, reports, profiles, pages), 5,000 entries per file.
7. **Monitoring** (`monitor`, daily): from the stored Google figures, an alert if the whole site (40%+) or a page (60%+) loses views against the week before; from the live site, pages that answer 5xx, 404, are slower than 4 s or do not answer (home, sitemap, robots, the biggest published pages), and a sitemap that shrank by 30%. One email to the platform admins per new problem; it closes by itself when fixed. The run log and closed alerts are pruned (60 / 90 days).
8. **Index check** (`url_inspection`, daily, 150 pages a day, Google allows 2,000): asks Google's URL Inspection API whether each published page is indexed; a page is shown as *Verified* only when Google answers PASS. A page that was indexed and no longer is raises an alert. If Google refuses (the service account may need the *Full* permission on the property) the job is *skipped*, not failed.
9. **Competitors** (`competitor_sync`, weekly): no data provider is set up, so this job is skipped. An admin can name competitors and paste rankings from any tool (lines `keyword,position[,address]`); the gaps (they are in the top 20, we are absent or 4+ places behind) and the score's competition part use those.
10. **Homes to find** (`demand_digest`, weekly): emails the admins the searches that bring people to Google results where we have too few homes.
11. **Where inquiries come from** (`attribution_capture`): with each new inquiry, the first page of the visit (path only, never a query string), the referring site's name and campaign tags, and a channel (organic, paid, social, email, ai, referral, direct). **Only for visitors who accepted analytics** (the privacy policy: analytics only with consent): before consent the first page is held in memory only; nothing is written to the browser.

## Admin screens

SEO Center has two blocks: **Growth Intelligence** (overview, keywords with "why this score", groups, pages with a review queue, homes to find, alerts, inquiries by page and channel, competitors, settings, CSV exports) and **Growth engine** (switches, jobs with "Run now", what is stored, data sources, run log).

All routes are under `/api/admin/seo-engine/*`, behind the existing platform-admin gate, and the changes an admin makes are written to the audit log.

## Switches (all on by default)

`gsc_history_sync`, `taxonomy_sync`, `attribution_capture`, `keyword_store`, `expansion`, `property_matching`, `page_engine_auto_publish`, `monitoring`, `url_inspection`, `competitors`, `demand_digest`. `provider_dataforseo` is listed but cannot be turned on: no payment is set up. An explicit choice by an admin is stored in `seo_config` (`flag:<name>`) and always wins over the default.

## Settings

Score weights, new pages per day (5), homes a new page needs (3): Growth Intelligence, Settings (stored in `seo_config`). Index-check quota per day: `seo_config` key `urlinspection:daily` (150).

## Environment

`GSC_SERVICE_ACCOUNT_JSON` (read-only Search Console key, already set), `SEO_ENGINE=off` (kill switch), `SITEMAP_SPLIT_AT` (optional), `SEO_PUBLIC_ORIGIN` (optional; defaults to APP_URL with `www.` added to a bare domain: it is the address the engine checks and asks Google about). `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` are reserved and not used: nothing paid is called.

## Rollout (done automatically on deploy)

The two migrations run in Render's pre-deploy step; the server then starts the scheduler (a sweep every 10 minutes starts any job that is due; the first sweep is 4 minutes after start). The first Search Console run fills the history; the pipeline, matching, page registry, monitor and index check follow in the same sweep, in that order. The first page-registry run marks every page that exists then as *legacy*, so nothing on the live site changes.

How to check it works: SEO Center, Growth engine: each job shows its last run and result; the run log lists the latest 20.

## Rollback

- Fastest: switch a part off in the Growth engine block, or set `SEO_ENGINE=off` (every job and the inquiry-source capture stop; pages return to the plain behaviour). Nothing else changes.
- Remove the data: run `prisma/rollbacks/20261202120000_add_seo_engine_data.down.sql` (keywords, clusters, matches, page registry, competitors, alerts) and then `20261202090000_add_seo_engine_foundation.down.sql` (switches, places, jobs, stored Search Console history), and delete the two rows from `_prisma_migrations`. Both scripts drop only the engine's own tables.
- Code: nothing outside the engine depends on the tables. The touch points in existing code are the inquiry route (stores the first touch when on), the landing-page route and the sitemap/IndexNow lists (hold back pages the engine hides, and redirect closed pages), and the SEO Center page.

## Limits and honest notes

- Search volume estimates, autocomplete, trends and competitor rankings need a paid provider (not set up): they show *n/a* and are never guessed. The provider interface, budget guard, rate limiter and retry helpers exist (`src/lib/seoEngine.ts`) for when one is added.
- Search Console is a tiny data set today; scores carry a confidence figure and a phrase with no Google views is capped, so the engine does not shout about noise.
- Index status needs Google to answer; until a page is checked it is "not checked yet", never "indexed".
- The new-page gates only govern pages that appear after the engine's first run; page text is still produced by the existing templates from real listings.
- Home-page LCP (about 3.0 s on a phone in November) is a separate performance task, not part of this engine.

## Tests

`tests/unit/seoEngine.test.ts`, `seoGrowth.test.ts`, `attribution.test.ts`, `searchHistory.test.ts`; `tests/integration/seo-engine.test.ts` (the whole story against a real database with a pretend Google). Migrations were applied on a clean database, run twice, rolled back and applied again with no drift (`prisma migrate diff` empty).
