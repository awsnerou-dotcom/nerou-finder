# Nerou Finder growth engine

Plan and audit: `docs/seo-engine-phase0.md`. This file is the runbook; it grows with each phase.

## Phase 1 (foundation): what exists

| Part | Where |
|---|---|
| Switches (all OFF until an admin turns them on), jobs, budget/rate/retry helpers, data-source descriptions, places list builder | `src/lib/seoEngine.ts` |
| Database side: switch storage, job lease + run log, Search Console history job, places job, admin status | `server-seo-engine.ts` |
| Tables (`seo_config`, `seo_location_taxonomy`, `seo_jobs`, `seo_job_runs`, `seo_gsc_daily`) | `prisma/schema.prisma`, migration `20261202090000_add_seo_engine_foundation` |
| Search Console history reader (date-sliced, paged) | `src/lib/searchConsole.ts` (`fetchSearchHistory`, `historySpan`) |
| First-touch capture for inquiries | `src/lib/attribution.ts` (browser + server cleaning), stored in `Lead.attribution.touch` |
| Admin screen | Admin, SEO Center, "Growth engine" (`GrowthEnginePanel.tsx`) |
| API (platform admins only, under `/api/admin`) | `GET /api/admin/seo-engine`, `POST /flags`, `POST /jobs/:name/run` under `/api/admin/seo-engine` |

### Switches

| Switch | What it does when ON |
|---|---|
| `gsc_history_sync` | Daily job stores Search Console rows by day, phrase, page, country and device. First run reads everything Google keeps (about 16 months); later runs re-read the last 7 days (Google corrects recent days). Needs `GSC_SERVICE_ACCOUNT_JSON`. |
| `taxonomy_sync` | Daily job keeps the places list (names in both languages, every spelling). Rows an admin edited (`source = admin`) are never overwritten. |
| `attribution_capture` | New inquiries store the visit's first page (path only), the referring site's name, campaign tags, and a channel. **Turn on only after the privacy text mentions it** (suggested wording below). |

Other switches are listed on the screen as "not built yet" and cannot be turned on.

Kill switch: `SEO_ENGINE=off` in Render's environment stops every job and the recording, whatever the switches say.

### Jobs

Each job: runs only when its switch is on; takes a lease row in `seo_jobs` (one run at a time, also across restarts; a dead run's lease expires by itself after 10-30 minutes); writes a row in `seo_job_runs` (status, rows, API units, cost, error); "not set up" is recorded as *skipped*, not as a failure; a failure emails the platform admins at most once a day per job and is retried after 3 hours. The scheduler wakes every 30 minutes (`runDueJobs`).

### Rollout

1. Deploy. The migration runs in Render's pre-deploy step (`prisma migrate deploy`). Everything is off.
2. Admin, SEO Center, Growth engine: switch **Keep Search Console history** on. It starts at once; the first run fills about 16 months.
3. Switch **Places list** on.
4. Add the privacy sentence, then switch **Remember where inquiries came from** on.

### Rollback

- Fastest: switch the three switches off (nothing else changes), or set `SEO_ENGINE=off`.
- Remove the data: run `prisma/rollbacks/20261202090000_add_seo_engine_foundation.down.sql` (drops only the five engine tables and the history stored in them) and delete the row for this migration from `_prisma_migrations`.
- Code: nothing outside the engine depends on the tables. The only touch points in existing code are the inquiry route (reads the switch) and the SEO Center page (renders the panel).

### Suggested privacy-policy wording (not added; legal text is yours to approve)

EN: "When you send an inquiry we also save the page where your visit began and the name of the website you came from, to learn which pages bring inquiries. We do not save the full address you came from, and this is not linked to cookies or advertising profiles."

AR: "عند إرسال استفسار نحفظ أيضاً الصفحة التي بدأت منها زيارتك واسم الموقع الذي جئت منه، لنعرف أي الصفحات تجلب الاستفسارات. لا نحفظ العنوان الكامل الذي جئت منه، ولا نربط ذلك بملفات تعريف الارتباط أو بملفات إعلانية."

### Verified in phase 1

Unit and integration tests (see `tests/unit/seoEngine.test.ts`, `attribution.test.ts`, `searchHistory.test.ts`, `tests/integration/seo-engine.test.ts`); migration applied on a clean database, run twice, rolled back and applied again with no schema drift (`prisma migrate diff` empty). Not verified: a real Search Console backfill against Google (needs the production key; the reader is tested against a fake Google).
