// The growth engine's background jobs, phases 2-7 (docs/seo-engine-phase0.md): keywords, ideas, clusters, matching and scores, the page
// registry and its gates, monitoring, the Google index check, competitor gaps and the weekly list of homes to find. Each job registers
// itself with the job runner in server-seo-engine.ts (one run at a time, a run log, a failure email). Real Search Console figures are
// only ever read from seo_gsc_daily; nothing here invents a number.
import { prisma, readDb } from "./server-db.js";
import { JobSkip, engineNow, flagOn, getEngineHooks, gscAccountRaw, publicOrigin, registerJob, type JobResult } from "./server-seo-engine.js";
import { buildTaxonomy, type TaxonomyRow } from "./src/lib/seoEngine.js";
import {
  buildPlaceIndex, classifyKeyword, clusterKeyFor, parseClusterKey, txOfIntent, type PlaceIndex, type PlaceRow
} from "./src/lib/seoKeywords.js";
import { generateCandidates } from "./src/lib/seoExpansion.js";
import { descendantsMap, inventorySignature, liveDistinct, matchCluster } from "./src/lib/seoMatching.js";
import { DEFAULT_WEIGHTS, cleanWeights, scoreKeyword } from "./src/lib/seoScore.js";
import { DEFAULT_GATES, decideStatus, evaluateGates, type PageFacts, type PageStatus } from "./src/lib/seoPages.js";
import { PAGE_DROP, SITE_DROP, compareWindows, dropAlert, probeAlert, sitemapAlert, type AlertDraft } from "./src/lib/seoMonitor.js";
import { areaNameFor, areaSlug, buildLandingPages, landingPath, landingText, relatedLandings, withLang, type Landing } from "./src/lib/seo.js";
import { buildPriceReports, reportPath } from "./src/lib/priceReports.js";
import { openSession, parseServiceAccount } from "./src/lib/searchConsole.js";
import { createHash } from "node:crypto";

const DAY = 864e5;
const chunks = <T,>(a: T[], n: number): T[][] => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

async function cfg<T>(key: string, fallback: T): Promise<T> {
  const r = await prisma.seoConfig.findUnique({ where: { key } });
  return (r ? (r.value as unknown as T) : fallback);
}
async function setCfg(key: string, value: unknown): Promise<void> {
  await prisma.seoConfig.upsert({ where: { key }, create: { key, value: value as any }, update: { value: value as any, updatedAt: new Date() } });
}

/** The places list; when the places job has not run yet, built on the spot from the same sources. */
export async function loadPlaces(): Promise<(PlaceRow & { parentId: string | null })[]> {
  const rows = await prisma.seoLocation.findMany();
  if (rows.length > 0) return rows.map(r => ({ id: r.id, parentId: r.parentId, nameEn: r.nameEn, nameAr: r.nameAr, aliases: r.aliases }));
  const db = readDb();
  return buildTaxonomy(db.locations, db.properties.map(p => p.district || "").filter(Boolean)).map((r: TaxonomyRow) => ({ id: r.id, parentId: r.parentId, nameEn: r.nameEn, nameAr: r.nameAr, aliases: r.aliases }));
}

const dbLang = (l: string): "ar" | "en" => (l === "en" ? "en" : "ar");

// ---------------------------------------------------------------------------------------------
// Keywords: from what Google showed, and from our own ideas
// ---------------------------------------------------------------------------------------------

interface KwRow { text: string; language: "ar" | "en"; source: "gsc" | "own_expansion"; impressions?: number; clicks?: number; position?: number }

async function upsertKeywords(rows: KwRow[], places: PlaceIndex, now: Date): Promise<number> {
  // one keyword per (way of writing it, language): the most viewed wording is the one shown
  const merged = new Map<string, { row: KwRow; c: ReturnType<typeof classifyKeyword>; originals: { text: string; source: string }[] }>();
  for (const row of rows) {
    const c = classifyKeyword(row.text, places);
    const k = `${row.language}|${c.key}`;
    const cur = merged.get(k);
    if (!cur) merged.set(k, { row: { ...row }, c, originals: [{ text: row.text, source: row.source }] });
    else {
      cur.originals.push({ text: row.text, source: row.source });
      if (row.source === "gsc") {
        const imp = (cur.row.impressions ?? 0) + (row.impressions ?? 0);
        const best = (row.impressions ?? 0) > (cur.row.impressions ?? 0) || cur.row.source !== "gsc";
        const pos = imp > 0 ? (((cur.row.position ?? 0) * (cur.row.impressions ?? 0)) + ((row.position ?? 0) * (row.impressions ?? 0))) / imp : row.position;
        cur.row = { ...(best ? row : cur.row), source: "gsc", impressions: imp, clicks: (cur.row.clicks ?? 0) + (row.clicks ?? 0), position: pos };
      }
    }
  }
  const all = [...merged.entries()];
  let n = 0;
  for (const part of chunks(all, 400)) {
    const keys = part.map(([, v]) => v.c.key);
    const existing = await prisma.seoKeyword.findMany({ where: { normalizedKey: { in: keys } }, select: { id: true, normalizedKey: true, language: true, status: true, keyword: true } });
    const byKey = new Map(existing.map(e => [`${e.language}|${e.normalizedKey}`, e]));
    const fresh = part.filter(([k]) => !byKey.has(k));
    await prisma.seoKeyword.createMany({
      skipDuplicates: true,
      data: fresh.map(([, v]) => ({
        keyword: v.row.text, normalizedKey: v.c.key, language: v.row.language, locationId: v.c.locationId, propertyType: v.c.propertyType,
        transactionIntent: v.c.intent, bedrooms: v.c.bedrooms, status: v.row.source === "gsc" ? "validated" : "candidate",
        firstDiscoveredAt: now, lastDiscoveredAt: now,
        ...(v.row.source === "gsc" ? { gscImpressions: v.row.impressions ?? 0, gscClicks: v.row.clicks ?? 0, gscPosition: v.row.position ?? null, gscUpdatedAt: now } : {})
      }))
    });
    const ids = await prisma.seoKeyword.findMany({ where: { normalizedKey: { in: keys } }, select: { id: true, normalizedKey: true, language: true, status: true } });
    const idOf = new Map(ids.map(e => [`${e.language}|${e.normalizedKey}`, e]));
    await prisma.seoKeywordSource.createMany({
      skipDuplicates: true,
      data: part.flatMap(([, v]) => {
        const e = idOf.get(`${v.row.language}|${v.c.key}`);
        return e ? v.originals.map(o => ({ keywordId: e.id, source: o.source, originalText: o.text.slice(0, 300), discoveredAt: now })) : [];
      })
    });
    // keywords that were already there: new Google figures, a fresh "last seen"
    const updates = part.filter(([, v]) => byKey.has(`${v.row.language}|${v.c.key}`) && v.row.source === "gsc");
    for (const group of chunks(updates, 100)) {
      await prisma.$transaction(group.map(([, v]) => prisma.seoKeyword.update({
        where: { id: byKey.get(`${v.row.language}|${v.c.key}`)!.id },
        data: { gscImpressions: v.row.impressions ?? 0, gscClicks: v.row.clicks ?? 0, gscPosition: v.row.position ?? null, gscUpdatedAt: now, lastDiscoveredAt: now, keyword: v.row.text }
      })));
    }
    const seenAgain = part.filter(([, v]) => byKey.has(`${v.row.language}|${v.c.key}`) && v.row.source !== "gsc").map(([, v]) => byKey.get(`${v.row.language}|${v.c.key}`)!.id);
    if (seenAgain.length) await prisma.seoKeyword.updateMany({ where: { id: { in: seenAgain } }, data: { lastDiscoveredAt: now } });
    n += part.length;
  }
  return n;
}

export async function keywordPipeline(): Promise<JobResult> {
  const now = new Date(engineNow());
  const placeRows = await loadPlaces();
  const places = buildPlaceIndex(placeRows);

  // 1. what people really searched (actual, last 28 days of what is stored)
  const gsc = await prisma.$queryRaw<{ query: string; imp: bigint; clk: bigint; pos: number | null }[]>`
    SELECT "query", sum("impressions") AS imp, sum("clicks") AS clk, sum("position" * "impressions") / NULLIF(sum("impressions"), 0) AS pos
    FROM "seo_gsc_daily" WHERE "date" > (SELECT max("date") - 28 FROM "seo_gsc_daily")
    GROUP BY "query" ORDER BY sum("impressions") DESC LIMIT 20000`;
  const fromGoogle: KwRow[] = gsc.filter(r => r.query.trim()).map(r => {
    const ar = /[؀-ۿ]/.test(r.query);
    return { text: r.query, language: ar ? "ar" : "en", source: "gsc", impressions: Number(r.imp), clicks: Number(r.clk), position: r.pos ?? undefined } as KwRow;
  });
  let rows = await upsertKeywords(fromGoogle, places, now);
  // a phrase Google did not show in the last 28 days no longer has views (n/a, not zero)
  await prisma.seoKeyword.updateMany({ where: { gscUpdatedAt: { lt: now }, gscImpressions: { not: null } }, data: { gscImpressions: null, gscClicks: null, gscPosition: null } });

  // 2. our own ideas (research only)
  let ideas = 0;
  if (flagOn("expansion")) {
    const homes = liveDistinct(readDb().properties);
    const count = new Map<string, number>();
    for (const p of homes) { const a = areaSlug(p.district || ""); if (a) count.set(a, (count.get(a) || 0) + 1); }
    const ranked = placeRows.filter(p => p.id !== "qatar" && (count.get(p.id) || 0) > 0);
    const known = placeRows.filter(p => p.id !== "qatar" && !(count.get(p.id) || 0)).slice(0, 12); // a few well-known places with no homes yet
    // places people already search for on Google come first when the list of ideas has to be cut
    const wanted = new Set((await prisma.seoKeyword.findMany({ where: { gscImpressions: { gt: 0 }, locationId: { not: null } }, select: { locationId: true }, distinct: ["locationId"] })).map(k => k.locationId as string));
    const demandPlaces = placeRows.filter(p => p.id !== "qatar" && wanted.has(p.id) && !ranked.some(r => r.id === p.id));
    const candidates = generateCandidates([...ranked, ...demandPlaces, ...known].map(place => ({ place, listings: count.get(place.id) || 0, demand: wanted.has(place.id) })));
    ideas = await upsertKeywords(candidates.map(c => ({ text: c.text, language: c.language, source: "own_expansion" as const })), places, now);
    rows += ideas;
  }

  // 3. clusters: one deal, one kind of home, one place, one size, one language
  const kws = await prisma.seoKeyword.findMany({ select: { id: true, language: true, transactionIntent: true, propertyType: true, locationId: true, bedrooms: true, gscImpressions: true, clusterId: true, status: true } });
  const groups = new Map<string, number[]>();
  for (const k of kws) {
    const key = clusterKeyFor({ language: k.language, intent: k.transactionIntent, propertyType: k.propertyType, locationId: k.locationId, bedrooms: k.bedrooms });
    if (key) groups.set(key, [...(groups.get(key) || []), k.id]);
  }
  for (const part of chunks([...groups.keys()], 500)) {
    await prisma.seoCluster.createMany({
      skipDuplicates: true,
      data: part.map(key => { const c = parseClusterKey(key); return { key, language: c.language, locationId: c.locationId, propertyType: c.propertyType, intent: c.intent, bedrooms: c.bedrooms, updatedAt: now }; })
    });
  }
  const clusterRows = await prisma.seoCluster.findMany({ select: { id: true, key: true } });
  const idOfKey = new Map(clusterRows.map(c => [c.key, c.id]));
  const byId = new Map(kws.map(k => [k.id, k]));
  for (const [key, ids] of groups) {
    const cid = idOfKey.get(key);
    if (cid === undefined) continue;
    const wrong = ids.filter(id => byId.get(id)!.clusterId !== cid);
    if (wrong.length) await prisma.seoKeyword.updateMany({ where: { id: { in: wrong } }, data: { clusterId: cid } });
    const primary = ids.map(id => byId.get(id)!).sort((a, b) => (b.gscImpressions ?? -1) - (a.gscImpressions ?? -1))[0];
    const c = parseClusterKey(key);
    const tx = txOfIntent(c.intent);
    let path: string | null = null;
    if (tx) path = withLang(landingPath({ tx, ...(c.propertyType ? { type: c.propertyType } : {}), ...(c.locationId ? { area: c.locationId } : {}), ...(c.bedrooms ? { beds: c.bedrooms } : {}) }), c.language);
    await prisma.seoCluster.update({
      where: { id: cid },
      data: { keywordCount: ids.length, demandImpressions: ids.reduce((s, id) => s + (byId.get(id)!.gscImpressions ?? 0), 0), primaryKeywordId: primary.id, targetPath: path, updatedAt: now }
    });
  }
  // keywords whose cluster is gone, and clusters nobody belongs to any more
  const stray = kws.filter(k => k.clusterId !== null && !clusterKeyFor({ language: k.language, intent: k.transactionIntent, propertyType: k.propertyType, locationId: k.locationId, bedrooms: k.bedrooms })).map(k => k.id);
  if (stray.length) await prisma.seoKeyword.updateMany({ where: { id: { in: stray } }, data: { clusterId: null } });
  await prisma.seoCluster.deleteMany({ where: { keywordCount: 0, updatedAt: { lt: now } } });
  return { rows, detail: { fromGoogle: fromGoogle.length, ideas, clusters: groups.size } };
}

// ---------------------------------------------------------------------------------------------
// Matching, unmatched demand and scores
// ---------------------------------------------------------------------------------------------

const MATCH_KEEP = 20; // matches stored per cluster (the full count is kept on the cluster)
const NEEDED = 3;      // homes a search needs before we say we can answer it

export async function matchingRun(): Promise<JobResult> {
  const now = new Date(engineNow());
  const db = readDb();
  const placeRows = await loadPlaces();
  const areas = descendantsMap(placeRows);
  const homes = liveDistinct(db.properties);

  const clusters = await prisma.seoCluster.findMany();
  const matchRows: { clusterId: number; propertyId: string; matchScore: number; reasons: string[]; computedAt: Date }[] = [];
  const counts = new Map<number, number>();
  for (const c of clusters) {
    const m = matchCluster({ intent: c.intent, propertyType: c.propertyType, locationId: c.locationId, bedrooms: c.bedrooms }, homes, areas);
    counts.set(c.id, m.length);
    for (const x of m.slice(0, MATCH_KEEP)) matchRows.push({ clusterId: c.id, propertyId: x.property.id, matchScore: x.match.score, reasons: x.match.reasons, computedAt: now });
  }
  await prisma.seoKeywordPropertyMatch.deleteMany({});
  for (const part of chunks(matchRows, 5000)) await prisma.seoKeywordPropertyMatch.createMany({ data: part as any, skipDuplicates: true });
  const changed = clusters.filter(c => c.matchCount !== counts.get(c.id));
  for (const part of chunks(changed, 200)) await prisma.$transaction(part.map(c => prisma.seoCluster.update({ where: { id: c.id }, data: { matchCount: counts.get(c.id) ?? 0 } })));

  // searches people make that we have too few homes for
  const demanded = clusters.filter(c => c.demandImpressions > 0 && (counts.get(c.id) ?? 0) < NEEDED);
  await prisma.seoUnmatchedDemand.deleteMany({ where: { clusterId: { notIn: demanded.map(c => c.id) } } });
  for (const part of chunks(demanded, 200)) {
    await prisma.$transaction(part.map(c => prisma.seoUnmatchedDemand.upsert({
      where: { clusterId: c.id },
      create: { clusterId: c.id, demandImpressions: c.demandImpressions, matchingListings: counts.get(c.id) ?? 0, neededListings: NEEDED },
      update: { demandImpressions: c.demandImpressions, matchingListings: counts.get(c.id) ?? 0, neededListings: NEEDED, updatedAt: now }
    })));
  }

  // scores
  const weights = cleanWeights(await cfg("score:weights", DEFAULT_WEIGHTS));
  const pagesFor = new Map((await prisma.$queryRaw<{ q: string; n: bigint }[]>`
    SELECT lower("query") AS q, count(DISTINCT "page") AS n FROM "seo_gsc_daily" WHERE "date" > (SELECT max("date") - 28 FROM "seo_gsc_daily") GROUP BY lower("query")`).map(r => [r.q, Number(r.n)]));
  const best = new Map((await prisma.$queryRaw<{ k: string; p: number | null }[]>`SELECT "normalizedKey" AS k, min("position") AS p FROM "seo_competitor_keywords" GROUP BY "normalizedKey"`).map(r => [r.k, r.p]));
  const kws = await prisma.seoKeyword.findMany({ where: { status: { not: "ignored" } } });
  const clusterCount = new Map(clusters.map(c => [c.id, counts.get(c.id) ?? 0]));
  let scored = 0;
  const updates = kws.map(k => {
    const matches = k.clusterId ? clusterCount.get(k.clusterId) ?? 0 : 0;
    const r = scoreKeyword({
      intent: k.transactionIntent, language: k.language,
      gsc: k.gscImpressions && k.gscPosition !== null ? { impressions: k.gscImpressions, position: k.gscPosition } : null,
      matches, pagesForQuery: pagesFor.get(k.keyword.toLowerCase()) ?? 1, competitorBestPosition: best.get(k.normalizedKey) ?? null
    }, weights);
    const status = k.gscImpressions && r.score >= 50 ? "opportunity" : k.gscImpressions || matches > 0 ? "validated" : "candidate";
    return { id: k.id, data: { opportunityScore: r.score, scoreBreakdown: { components: r.components, confidence: r.confidence, ...(r.cap ? { cap: r.cap } : {}), weights } as any, status } };
  });
  for (const part of chunks(updates, 200)) { await prisma.$transaction(part.map(u => prisma.seoKeyword.update({ where: { id: u.id }, data: u.data }))); scored += part.length; }

  await setCfg("matching:state", { sig: inventorySignature(db.properties), fullAt: now.toISOString(), at: now.toISOString() });
  return { rows: clusters.length, detail: { clusters: clusters.length, homes: homes.length, matches: matchRows.length, unmatched: demanded.length, scored } };
}

export async function matchingDue(): Promise<boolean> {
  const st = await cfg<{ sig?: string; fullAt?: string; at?: string }>("matching:state", {});
  if (!st.sig || !st.fullAt) return true;
  if (inventorySignature(readDb().properties) !== st.sig) return true;          // a listing was added, changed or removed
  if (engineNow() - Date.parse(st.fullAt) > DAY) return true;                      // the nightly full pass
  const pipeline = await prisma.seoJob.findUnique({ where: { name: "keyword_pipeline" } });
  return !!pipeline?.lastRunAt && pipeline.lastRunAt.getTime() > Date.parse(st.at || st.fullAt); // new keywords arrived
}

// ---------------------------------------------------------------------------------------------
// Page registry and gates
// ---------------------------------------------------------------------------------------------

/** pages the engine keeps out of search results (status draft, review or noindex), by the address a visitor asks for */
let hidden = new Map<string, PageStatus>();
export const pageHidden = (path: string): PageStatus | undefined => hidden.get(path);
/** pages the engine closed because no homes are left: the address is sent on to a parent page */
let retired = new Set<string>();
export const pageRetired = (path: string): boolean => retired.has(path);

export async function loadPageBlocks(): Promise<void> {
  try {
    const rows = await prisma.seoPage.findMany({ where: { status: { in: ["draft", "review", "noindex", "retired"] } }, select: { slug: true, status: true } });
    hidden = new Map(rows.filter(r => r.status !== "retired").map(r => [r.slug, r.status as PageStatus]));
    retired = new Set(rows.filter(r => r.status === "retired").map(r => r.slug));
  } catch (err) { console.error("Could not read the page registry:", (err as Error).message); }
}

const sha = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);

function landingFacts(l: Landing, lang: "en" | "ar", all: Landing[], db: ReturnType<typeof readDb>): PageFacts & { hash: string } {
  const first = l.listings[0];
  const areaName = l.spec.area && first ? areaNameFor(first.district || l.spec.area, db.locations) : undefined;
  const t = landingText(l, { lang, areaName });
  const intent = l.spec.tx === "rent" ? "rent" : "buy";
  return {
    path: lang === "ar" ? withLang(l.path, "ar") : l.path, lang,
    clusterKey: [intent, l.spec.type || "-", l.spec.area || "-", l.spec.beds ?? "-", lang].join("|"),
    listingIds: l.listings.map(p => p.id), title: t.title, description: t.description,
    hasPrices: l.listings.some(p => typeof p.price === "number" && p.price > 0), relatedLinks: relatedLandings(all, l).length,
    hash: sha([t.title, t.h1, t.intro, ...t.facts].join("|"))
  };
}

export async function pagesSync(): Promise<JobResult> {
  const now = new Date(engineNow());
  const db = readDb();
  const all = buildLandingPages(db.properties);
  const indexable = all.filter(l => l.indexable);
  const existing = await prisma.seoPage.findMany();
  const firstRun = existing.length === 0;
  const byKey = new Map(existing.map(r => [`${r.slug}|${r.language}`, r]));
  const gatesCfg = await cfg("pages:gates", DEFAULT_GATES);
  const dailyCap = await cfg<number>("pages:daily-cap", 5);
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  let publishedToday = existing.filter(r => r.origin === "engine" && r.publishedAt && r.publishedAt >= startOfDay).length;
  const origin = publicOrigin();

  const facts = indexable.flatMap(l => (["en", "ar"] as const).map(lang => ({ l, f: landingFacts(l, lang, all, db) })));
  const seen = new Set<string>();
  let changed = 0, opened = 0, closed = 0;
  // pages that already stand (published) are the ones a new page is compared with
  const standing = facts.filter(x => { const r = byKey.get(`${x.f.path}|${x.f.lang}`); return r ? r.status === "published" : firstRun; }).map(x => x.f);

  for (const { l, f } of facts) {
    const key = `${f.path}|${f.lang}`;
    seen.add(key);
    const row = byKey.get(key);
    const pageOrigin = row?.origin ?? (firstRun ? "legacy" : "engine");
    const gates = evaluateGates(f, standing, gatesCfg);
    const wasPublished = row?.status === "published";
    let { status, reason } = decideStatus({ origin: pageOrigin as "legacy" | "engine", listingCount: l.listings.length, gates, approvedException: row?.reviewedBy != null && row.status === "published", publishedToday, dailyCap, wasPublished });
    // an admin's decision stays until the page has no homes
    if (row?.reviewedBy && status !== "retired") { status = row.status as PageStatus; reason = row.statusReason || reason; }
    if (status === "published" && !wasPublished && pageOrigin === "engine") publishedToday++;
    const data = {
      slug: f.path, language: f.lang, canonicalUrl: `${origin}${f.path}`, clusterKey: f.clusterKey, origin: pageOrigin, status, statusReason: reason,
      qualityScore: gates.quality, contentHash: f.hash, propertyCount: l.listings.length, lastGeneratedAt: now,
      ...(status === "published" && !row?.publishedAt ? { publishedAt: now } : {})
    };
    if (!row) { await prisma.seoPage.create({ data }); changed++; if (status !== "published") opened++; }
    else if (row.status !== status || row.propertyCount !== data.propertyCount || row.contentHash !== data.contentHash || row.qualityScore !== data.qualityScore || row.statusReason !== reason) {
      await prisma.seoPage.update({ where: { id: row.id }, data }); changed++;
    }
  }

  // price report pages: governed by their own rule (three homes or more), kept in the registry so they show with the others
  const reports = buildPriceReports(db.properties, db.locations);
  for (const r of reports) for (const lang of ["en", "ar"] as const) {
    const path = lang === "ar" ? withLang(reportPath(r.deal, r.slug), "ar") : reportPath(r.deal, r.slug);
    const key = `${path}|${lang}`;
    seen.add(key);
    const row = byKey.get(key);
    const data = { slug: path, language: lang, canonicalUrl: `${origin}${path}`, clusterKey: `report|${r.deal}|${r.slug}|${lang}`, origin: "report", status: "published", statusReason: "price report with enough homes", propertyCount: r.count, lastGeneratedAt: now, ...(row?.publishedAt ? {} : { publishedAt: now }) };
    if (!row) { await prisma.seoPage.create({ data }); changed++; }
    else if (row.status !== "published" || row.propertyCount !== r.count) { await prisma.seoPage.update({ where: { id: row.id }, data }); changed++; }
  }

  // pages that are no longer built: closed (a page that still exists but points at a broader page with the same homes is not closed)
  const stillThere = new Set(all.flatMap(l => [l.path, withLang(l.path, "ar")]));
  for (const row of existing) {
    if (seen.has(`${row.slug}|${row.language}`) || row.status === "retired" || stillThere.has(row.slug)) continue;
    await prisma.seoPage.update({ where: { id: row.id }, data: { status: "retired", statusReason: "no homes left", propertyCount: 0, lastGeneratedAt: now } });
    closed++; changed++;
  }

  // the two languages of a page point at each other
  const rows = await prisma.seoPage.findMany({ select: { id: true, slug: true, language: true, hreflangPairId: true } });
  const enOf = new Map(rows.filter(r => r.language === "en").map(r => [r.slug, r.id]));
  for (const r of rows) {
    if (r.language !== "ar") continue;
    const pair = enOf.get(r.slug.replace(/^\/ar(?=\/|$)/, "") || "/");
    if (pair && r.hreflangPairId !== pair) await prisma.seoPage.update({ where: { id: r.id }, data: { hreflangPairId: pair } });
  }
  await loadPageBlocks();
  return { rows: facts.length + reports.length * 2, detail: { pages: facts.length, reports: reports.length * 2, changed, waitingOrInReview: opened, closed, firstRun } };
}

// ---------------------------------------------------------------------------------------------
// Monitoring
// ---------------------------------------------------------------------------------------------

/** Records the problems found, tells the admins about the new ones, and closes the ones that went away. */
export async function applyAlerts(found: AlertDraft[], checkedPrefixes: string[], now: Date): Promise<{ opened: AlertDraft[]; closed: number }> {
  const open = await prisma.seoAlert.findMany({ where: { resolvedAt: null } });
  const opened: AlertDraft[] = [];
  for (const a of found) {
    const cur = open.find(o => o.key === a.key);
    if (cur) { await prisma.seoAlert.update({ where: { id: cur.id }, data: { detail: a.detail, title: a.title, severity: a.severity } }); continue; }
    await prisma.seoAlert.create({ data: { key: a.key, severity: a.severity, title: a.title, detail: a.detail, createdAt: now, notifiedAt: now } });
    opened.push(a);
  }
  const keys = new Set(found.map(f => f.key));
  const gone = open.filter(o => checkedPrefixes.some(p => o.key.startsWith(p)) && !keys.has(o.key));
  if (gone.length) await prisma.seoAlert.updateMany({ where: { id: { in: gone.map(g => g.id) } }, data: { resolvedAt: now } });
  if (opened.length) getEngineHooks().notifyAlerts?.(opened);
  return { opened, closed: gone.length };
}

export async function monitorRun(): Promise<JobResult> {
  const now = new Date(engineNow());
  const hooks = getEngineHooks();
  const found: AlertDraft[] = [];
  const checked: string[] = [];

  // 1. Google views, from what is stored (actual)
  const anchor = (await prisma.$queryRaw<{ d: string | null }[]>`SELECT to_char(max("date"), 'YYYY-MM-DD') AS d FROM "seo_gsc_daily"`)[0]?.d;
  if (anchor) {
    checked.push("traffic:");
    const days = (await prisma.$queryRaw<{ d: string; imp: bigint; clk: bigint }[]>`
      SELECT to_char("date", 'YYYY-MM-DD') AS d, sum("impressions") AS imp, sum("clicks") AS clk FROM "seo_gsc_daily" WHERE "date" > (SELECT max("date") - 15 FROM "seo_gsc_daily") GROUP BY "date"`)
      .map(r => ({ date: r.d, impressions: Number(r.imp), clicks: Number(r.clk) }));
    const site = dropAlert("traffic:site", "The whole site", compareWindows(days, anchor), SITE_DROP);
    if (site) found.push(site);
    const pages = await prisma.$queryRaw<{ page: string; recent: bigint; prior: bigint; rc: bigint; pc: bigint }[]>`
      SELECT "page",
             sum("impressions") FILTER (WHERE "date" > (SELECT max("date") - 7 FROM "seo_gsc_daily")) AS recent,
             sum("impressions") FILTER (WHERE "date" <= (SELECT max("date") - 7 FROM "seo_gsc_daily") AND "date" > (SELECT max("date") - 14 FROM "seo_gsc_daily")) AS prior,
             sum("clicks") FILTER (WHERE "date" > (SELECT max("date") - 7 FROM "seo_gsc_daily")) AS rc,
             sum("clicks") FILTER (WHERE "date" <= (SELECT max("date") - 7 FROM "seo_gsc_daily") AND "date" > (SELECT max("date") - 14 FROM "seo_gsc_daily")) AS pc
      FROM "seo_gsc_daily" WHERE "date" > (SELECT max("date") - 14 FROM "seo_gsc_daily") GROUP BY "page" ORDER BY prior DESC NULLS LAST LIMIT 30`;
    for (const p of pages) {
      const path = (() => { try { return new URL(p.page).pathname; } catch { return p.page; } })();
      const a = dropAlert(`traffic:page:${path}`, path, { recent: { impressions: Number(p.recent || 0), clicks: Number(p.rc || 0) }, prior: { impressions: Number(p.prior || 0), clicks: Number(p.pc || 0) } }, PAGE_DROP);
      if (a) found.push(a);
    }
  }

  // 2. pages that must answer, and how fast (only the live site, or when a test supplies the answers)
  // (a test run only ever checks the address a test hands in)
  const base = (hooks.probeOrigin ?? (process.env.NODE_ENV === "test" ? "" : publicOrigin())).replace(/\/$/, "");
  if (base && (hooks.probeOrigin || !/localhost|127\.0\.0\.1/.test(base))) {
    checked.push("probe:", "sitemap:");
    const top = await prisma.seoPage.findMany({ where: { status: "published", language: "en", origin: { in: ["legacy", "engine"] } }, orderBy: { propertyCount: "desc" }, take: 8, select: { slug: true } });
    const urls = ["/", "/sitemap.xml", "/robots.txt", ...top.map(t => t.slug)];
    const send = hooks.send ?? fetch;
    let sitemapText = "";
    for (const u of urls) {
      const t0 = Date.now();
      try {
        const res = await send(`${base}${u}`, { signal: AbortSignal.timeout(12000), headers: { "User-Agent": "NerouFinder-SiteCheck" } });
        if (u === "/sitemap.xml") sitemapText = await res.text(); else await res.arrayBuffer();
        const a = probeAlert({ url: `${base}${u}`, status: res.status, ms: Date.now() - t0 });
        if (a) found.push(a);
      } catch (err) {
        const a = probeAlert({ url: `${base}${u}`, status: 0, ms: Date.now() - t0, error: String((err as Error)?.message || err).slice(0, 200) });
        if (a) found.push(a);
      }
    }
    const count = (sitemapText.match(/<url>/g) || []).length;
    if (count > 0) {
      const prev = (await cfg<{ n: number } | null>("monitor:sitemap", null))?.n ?? null;
      const a = sitemapAlert(prev, count);
      if (a) found.push(a);
      await setCfg("monitor:sitemap", { n: count, at: now.toISOString() });
    }
  }

  const { opened, closed } = await applyAlerts(found, checked, now);

  // housekeeping: the run log and closed alerts do not grow for ever
  await prisma.seoJobRun.deleteMany({ where: { startedAt: { lt: new Date(now.getTime() - 60 * DAY) } } });
  await prisma.seoAlert.deleteMany({ where: { resolvedAt: { lt: new Date(now.getTime() - 90 * DAY) } } });
  return { rows: found.length, detail: { problems: found.length, newProblems: opened.length, closed, checked } };
}

// ---------------------------------------------------------------------------------------------
// Google index check (URL Inspection API)
// ---------------------------------------------------------------------------------------------

export async function urlInspectionRun(): Promise<JobResult> {
  const hooks = getEngineHooks();
  const account = parseServiceAccount(gscAccountRaw());
  if (!account) throw new JobSkip("Search Console is not set up.");
  const origin = (hooks.probeOrigin ?? publicOrigin()).replace(/\/$/, "");
  const host = new URL(origin).host;
  const limit = await cfg<number>("urlinspection:daily", 150); // Google allows 2,000 a day: this stays far below
  const pages = await prisma.seoPage.findMany({ where: { status: "published", origin: { in: ["legacy", "engine"] } }, orderBy: [{ indexedCheckedAt: { sort: "asc", nulls: "first" } }], take: limit });
  if (pages.length === 0) return { rows: 0, detail: { note: "no pages yet" } };
  const send = hooks.send ?? fetch;
  const session = await openSession(account, hooks.host ?? host, send, engineNow());
  const now = new Date(engineNow());
  const found: AlertDraft[] = [];
  let checked = 0, indexed = 0, errors = 0, lastError = "";
  for (const p of pages) {
    try {
      const res = await send("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
        method: "POST", headers: { ...session.auth, "Content-Type": "application/json" },
        body: JSON.stringify({ inspectionUrl: p.canonicalUrl, siteUrl: session.site, languageCode: "en" })
      });
      if (res.status === 429) break; // out of quota for today: carry on tomorrow
      const body: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        errors++; lastError = `${res.status}: ${body?.error?.message || "refused"}`;
        if (res.status === 403 && checked === 0) throw new JobSkip(`Google refused the index check (${lastError}). The service account may need the Full permission on the property.`);
        continue;
      }
      const r = body?.inspectionResult?.indexStatusResult;
      const isIndexed = r?.verdict === "PASS";
      const status = isIndexed ? "indexed" : "not_indexed";
      checked++; if (isIndexed) indexed++;
      if (p.indexedStatus === "indexed" && !isIndexed) found.push({ key: `deindexed:${p.slug}`, severity: "critical", title: `${p.slug} is no longer in Google's index`, detail: `Google says: ${r?.coverageState || "not indexed"}.` });
      await prisma.seoPage.update({ where: { id: p.id }, data: { indexedStatus: status, indexedDetail: String(r?.coverageState || r?.verdict || "").slice(0, 200), indexedCheckedAt: now } });
    } catch (err) {
      if (err instanceof JobSkip) throw err;
      errors++; lastError = String((err as Error).message || err).slice(0, 200);
    }
  }
  if (checked === 0 && errors > 0) throw new Error(`Index check failed: ${lastError}`);
  await applyAlerts(found, ["deindexed:"], now);
  return { rows: checked, units: checked, detail: { checked, indexed, notIndexed: checked - indexed, errors } };
}

// ---------------------------------------------------------------------------------------------
// Competitors and the weekly list of homes to find
// ---------------------------------------------------------------------------------------------

export async function competitorSync(): Promise<JobResult> {
  // Competitor rankings need a licensed data provider and none is set up (no payment). Nothing is invented: rankings an admin imports by hand
  // (Admin, Growth engine, Competitors) are used for the gaps; this job has nothing to fetch.
  throw new JobSkip("No competitor data provider is set up (it needs a paid one). Imported rankings are still used.");
}

export interface DigestItem { keyword: string; path: string | null; impressions: number; homes: number; needed: number }

export async function demandDigest(): Promise<JobResult> {
  const rows = await prisma.seoUnmatchedDemand.findMany({ orderBy: { demandImpressions: "desc" }, take: 15, include: { cluster: true } });
  if (rows.length === 0) return { rows: 0, detail: { note: "nothing to ask agents for" } };
  const kw = await prisma.seoKeyword.findMany({ where: { id: { in: rows.map(r => r.cluster.primaryKeywordId).filter((x): x is number => x != null) } }, select: { id: true, keyword: true } });
  const text = new Map(kw.map(k => [k.id, k.keyword]));
  const items: DigestItem[] = rows.map(r => ({ keyword: text.get(r.cluster.primaryKeywordId ?? -1) || r.cluster.key, path: r.cluster.targetPath, impressions: r.demandImpressions, homes: r.matchingListings, needed: r.neededListings }));
  getEngineHooks().sendDigest?.(items);
  return { rows: items.length };
}

// ---------------------------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------------------------

registerJob("keyword_pipeline", { run: keywordPipeline });
registerJob("matching", { run: matchingRun, due: matchingDue });
registerJob("pages_sync", { run: pagesSync });
registerJob("monitor", { run: monitorRun });
registerJob("url_inspection", { run: urlInspectionRun });
registerJob("competitor_sync", { run: competitorSync });
registerJob("demand_digest", { run: demandDigest });
