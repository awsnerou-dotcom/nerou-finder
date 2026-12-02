// Admin screens' data for the growth engine (platform admins only: every route sits under /api/admin, which the server gates).
// Real Search Console figures are labelled "actual"; anything estimated would be labelled "estimate" (nothing is estimated yet).
import type express from "express";
import { prisma, readDb } from "./server-db.js";
import { loadPageBlocks, loadPlaces } from "./server-seo-pipeline.js";
import { buildPlaceIndex, classifyKeyword } from "./src/lib/seoKeywords.js";
import { DEFAULT_WEIGHTS, cleanWeights } from "./src/lib/seoScore.js";
import { DEFAULT_GATES } from "./src/lib/seoPages.js";
import { cleanDomain, computeGaps, type OurRank, type TheirRank } from "./src/lib/seoCompetitors.js";

interface Deps {
  getAuditActor: (req: express.Request) => { id: string; name: string; role: any };
  logAudit: (actorId: string, actorName: string, role: any, action: string, targetId: string, targetType: string, metadata?: any) => void;
}

const num = (v: unknown, d: number, min = 1, max = 500) => { const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : d; };
const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");

/** One CSV cell: quoted, and a leading = + - @ made harmless so a spreadsheet never runs it as a formula. */
export const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
export const toCsv = (header: string[], rows: unknown[][]): string => "﻿" + [header, ...rows].map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/** Inquiries in the stored leads that carry a first touch, counted by page and channel (last `days` days). */
export function inquirySummary(leads: { createdDate: string; attribution?: { touch?: { landingPath: string; channel: string; referrerHost?: string } } }[], days: number, now = Date.now()) {
  const since = now - days * 864e5;
  const byChannel = new Map<string, number>();
  const byPage = new Map<string, { total: number; organic: number }>();
  let withTouch = 0, total = 0;
  for (const l of leads) {
    if (Date.parse(l.createdDate) < since) continue;
    total++;
    const t = l.attribution?.touch;
    if (!t) continue;
    withTouch++;
    byChannel.set(t.channel, (byChannel.get(t.channel) || 0) + 1);
    const p = byPage.get(t.landingPath) || { total: 0, organic: 0 };
    p.total++; if (t.channel === "organic") p.organic++;
    byPage.set(t.landingPath, p);
  }
  return {
    days, total, withTouch,
    byChannel: [...byChannel].map(([channel, n]) => ({ channel, inquiries: n })).sort((a, b) => b.inquiries - a.inquiries),
    byPage: [...byPage].map(([page, v]) => ({ page, inquiries: v.total, organic: v.organic })).sort((a, b) => b.organic - a.organic || b.inquiries - a.inquiries).slice(0, 100)
  };
}

export function registerSeoAdminRoutes(app: express.Express, deps: Deps): void {
  const base = "/api/admin/seo-engine";
  const guard = (fn: (req: express.Request, res: express.Response) => Promise<unknown>) => async (req: express.Request, res: express.Response) => {
    try { await fn(req, res); } catch (err) {
      console.error(`Growth engine ${req.method} ${req.path} failed:`, err);
      if (!res.headersSent) res.status(500).json({ error: "The growth engine's tables are not ready. Apply the latest database migration." });
    }
  };

  app.get(`${base}/overview`, guard(async (_req, res) => {
    const now = Date.now();
    const [total, ar, fresh24, fresh7, opps, published, indexed, clusters, withMatch, unmatched, openAlerts, competitors] = await Promise.all([
      prisma.seoKeyword.count(), prisma.seoKeyword.count({ where: { language: "ar" } }),
      prisma.seoKeyword.count({ where: { firstDiscoveredAt: { gt: new Date(now - 864e5) } } }), prisma.seoKeyword.count({ where: { firstDiscoveredAt: { gt: new Date(now - 7 * 864e5) } } }),
      prisma.seoKeyword.count({ where: { status: "opportunity" } }),
      prisma.seoPage.count({ where: { status: "published", origin: { in: ["legacy", "engine"] } } }), prisma.seoPage.count({ where: { indexedStatus: "indexed" } }),
      prisma.seoCluster.count(), prisma.seoCluster.count({ where: { matchCount: { gt: 0 } } }), prisma.seoUnmatchedDemand.count(),
      prisma.seoAlert.count({ where: { resolvedAt: null } }), prisma.seoCompetitor.count({ where: { active: true } })
    ]);
    const g = (await prisma.$queryRaw<{ clicks: bigint | null; imp: bigint | null; pos: number | null; from: string | null; to: string | null }[]>`
      SELECT sum("clicks") AS clicks, sum("impressions") AS imp, sum("position" * "impressions") / NULLIF(sum("impressions"), 0) AS pos,
             to_char(min("date"), 'YYYY-MM-DD') AS "from", to_char(max("date"), 'YYYY-MM-DD') AS "to"
      FROM "seo_gsc_daily" WHERE "date" > (SELECT max("date") - 28 FROM "seo_gsc_daily")`)[0];
    const clicks = Number(g?.clicks ?? 0), imp = Number(g?.imp ?? 0);
    const gaps = await currentGaps();
    const inq = inquirySummary(readDb().leads as any, 30);
    res.json({
      keywords: { total, ar, en: total - ar, newToday: fresh24, newThisWeek: fresh7, opportunities: opps },
      gsc: { label: "Actual (Google Search Console), last 28 days", clicks, impressions: imp, ctr: imp ? clicks / imp : null, position: g?.pos ?? null, from: g?.from ?? null, to: g?.to ?? null },
      market: { label: "Estimated market volume", available: false, note: "n/a: no paid data provider is set up" },
      pages: { active: published, verifiedIndexed: indexed },
      matching: { clusters, withMatch, rate: clusters ? withMatch / clusters : null, unmatchedDemand: unmatched },
      inquiries: { last30: inq.total, withSource: inq.withTouch, organic: inq.byChannel.find(c => c.channel === "organic")?.inquiries ?? 0 },
      competitors: { tracked: competitors, gaps: gaps.length },
      alerts: { open: openAlerts }
    });
  }));

  app.get(`${base}/keywords`, guard(async (req, res) => {
    const q = req.query;
    const where: any = {};
    if (q.lang === "ar" || q.lang === "en") where.language = q.lang;
    if (typeof q.status === "string" && q.status) where.status = q.status;
    if (typeof q.intent === "string" && q.intent) where.transactionIntent = q.intent;
    if (typeof q.type === "string" && q.type) where.propertyType = q.type;
    if (typeof q.location === "string" && q.location) where.locationId = q.location;
    if (q.source === "gsc") where.gscImpressions = { not: null };
    if (q.source === "ideas") where.gscImpressions = null;
    if (typeof q.minScore === "string" && q.minScore) where.opportunityScore = { gte: Number(q.minScore) || 0 };
    if (str(q.q)) where.keyword = { contains: str(q.q), mode: "insensitive" };
    const size = num(q.size, 50, 1, 200), page = num(q.page, 1, 1, 10000);
    const [items, total] = await Promise.all([
      prisma.seoKeyword.findMany({ where, orderBy: [{ opportunityScore: { sort: "desc", nulls: "last" } }, { id: "asc" }], skip: (page - 1) * size, take: size, include: { sources: { select: { source: true } } } }),
      prisma.seoKeyword.count({ where })
    ]);
    res.json({ total, page, size, items: items.map(k => ({ ...k, sources: [...new Set(k.sources.map(s => s.source))] })) });
  }));

  app.get(`${base}/clusters`, guard(async (req, res) => {
    const where: any = {};
    if (req.query.lang === "ar" || req.query.lang === "en") where.language = req.query.lang;
    if (typeof req.query.intent === "string" && req.query.intent) where.intent = req.query.intent;
    const size = num(req.query.size, 50, 1, 200), page = num(req.query.page, 1, 1, 10000);
    const [items, total] = await Promise.all([
      prisma.seoCluster.findMany({ where, orderBy: [{ demandImpressions: "desc" }, { keywordCount: "desc" }], skip: (page - 1) * size, take: size }),
      prisma.seoCluster.count({ where })
    ]);
    const kw = await prisma.seoKeyword.findMany({ where: { id: { in: items.map(c => c.primaryKeywordId).filter((x): x is number => x != null) } }, select: { id: true, keyword: true } });
    const text = new Map(kw.map(k => [k.id, k.keyword]));
    res.json({ total, page, size, items: items.map(c => ({ ...c, primaryKeyword: text.get(c.primaryKeywordId ?? -1) || null })) });
  }));

  app.get(`${base}/pages`, guard(async (req, res) => {
    const where: any = {};
    if (typeof req.query.status === "string" && req.query.status) where.status = req.query.status;
    if (req.query.queue === "1") where.status = { in: ["review", "draft", "noindex"] };
    if (str(req.query.q)) where.slug = { contains: str(req.query.q), mode: "insensitive" };
    const size = num(req.query.size, 50, 1, 200), page = num(req.query.page, 1, 1, 10000);
    const [items, total, byStatus] = await Promise.all([
      prisma.seoPage.findMany({ where, orderBy: [{ status: "asc" }, { propertyCount: "desc" }, { id: "asc" }], skip: (page - 1) * size, take: size }),
      prisma.seoPage.count({ where }),
      prisma.seoPage.groupBy({ by: ["status"], _count: true })
    ]);
    // how each page does on Google (actual, last 28 days), for the pages shown
    const perf = items.length ? await prisma.$queryRaw<{ page: string; clicks: bigint; imp: bigint; pos: number | null }[]>`
      SELECT "page", sum("clicks") AS clicks, sum("impressions") AS imp, sum("position" * "impressions") / NULLIF(sum("impressions"), 0) AS pos
      FROM "seo_gsc_daily" WHERE "date" > (SELECT max("date") - 28 FROM "seo_gsc_daily") GROUP BY "page"` : [];
    const byPath = new Map(perf.map(p => { let path = p.page; try { path = decodeURI(new URL(p.page).pathname); } catch { /* keep */ } return [path, p] as const; }));
    res.json({
      total, page, size, byStatus: byStatus.map(s => ({ status: s.status, count: s._count })),
      items: items.map(p => { const g = byPath.get(p.slug); return { ...p, gsc: g ? { clicks: Number(g.clicks), impressions: Number(g.imp), position: g.pos } : null }; })
    });
  }));

  app.post(`${base}/pages/:id/review`, guard(async (req, res) => {
    const id = Number(req.params.id);
    const action = req.body?.action;
    const reason = str(req.body?.reason);
    if (!Number.isInteger(id) || !["approve", "reject", "restore"].includes(action)) return res.status(400).json({ error: "Say approve, reject or restore." });
    if (reason.length < 3) return res.status(400).json({ error: "Write a reason (at least a few words): it is kept with the decision." });
    const page = await prisma.seoPage.findUnique({ where: { id } });
    if (!page) return res.status(404).json({ error: "No such page." });
    if (page.status === "retired") return res.status(409).json({ error: "This page has no homes left, so it cannot be published." });
    const actor = deps.getAuditActor(req);
    const data = action === "approve"
      ? { status: "published", reviewedBy: actor.id, reviewNote: reason, statusReason: `approved by an admin: ${reason}`, publishedAt: page.publishedAt ?? new Date() }
      : action === "reject" ? { status: "noindex", reviewedBy: actor.id, reviewNote: reason, statusReason: `rejected by an admin: ${reason}` }
      // restore: hand the decision back to the rules
      : { status: page.origin === "legacy" ? "published" : "draft", reviewedBy: null, reviewNote: reason, statusReason: `returned to the rules: ${reason}` };
    const updated = await prisma.seoPage.update({ where: { id }, data });
    await loadPageBlocks();
    deps.logAudit(actor.id, actor.name, actor.role, "SEO_PAGE_REVIEW", String(id), "Seo", { slug: page.slug, action, reason });
    res.json(updated);
  }));

  app.get(`${base}/unmatched`, guard(async (_req, res) => {
    const rows = await prisma.seoUnmatchedDemand.findMany({ orderBy: { demandImpressions: "desc" }, take: 200, include: { cluster: true } });
    const kw = await prisma.seoKeyword.findMany({ where: { id: { in: rows.map(r => r.cluster.primaryKeywordId).filter((x): x is number => x != null) } }, select: { id: true, keyword: true } });
    const text = new Map(kw.map(k => [k.id, k.keyword]));
    res.json({ items: rows.map(r => ({ clusterId: r.clusterId, keyword: text.get(r.cluster.primaryKeywordId ?? -1) || r.cluster.key, language: r.cluster.language, path: r.cluster.targetPath, demandImpressions: r.demandImpressions, matchingListings: r.matchingListings, neededListings: r.neededListings })) });
  }));

  app.get(`${base}/alerts`, guard(async (req, res) => {
    const where = req.query.open === "1" ? { resolvedAt: null } : {};
    res.json({ items: await prisma.seoAlert.findMany({ where, orderBy: { createdAt: "desc" }, take: 100 }) });
  }));
  app.post(`${base}/alerts/:id/resolve`, guard(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "No such alert." });
    const found = await prisma.seoAlert.updateMany({ where: { id, resolvedAt: null }, data: { resolvedAt: new Date() } });
    if (found.count === 0) return res.status(404).json({ error: "No open alert with that number." });
    res.json({ ok: true });
  }));

  app.get(`${base}/inquiries`, guard(async (req, res) => { res.json(inquirySummary(readDb().leads as any, num(req.query.days, 30, 1, 365))); }));

  // --- competitors: names an admin adds, rankings imported from any tool; nothing is fetched or invented ---
  async function currentGaps() {
    const [rows, mine] = await Promise.all([
      prisma.seoCompetitorKeyword.findMany({ include: { competitor: { select: { domain: true, active: true } } } }),
      prisma.seoKeyword.findMany({ where: { gscImpressions: { not: null } }, select: { normalizedKey: true, gscImpressions: true, gscPosition: true } })
    ]);
    // the same search in both languages is one search: add the views, average the position by views
    const ours = new Map<string, OurRank>();
    for (const k of mine) {
      const cur = ours.get(k.normalizedKey);
      const imp = k.gscImpressions ?? 0;
      if (!cur) ours.set(k.normalizedKey, { impressions: imp, position: k.gscPosition });
      else if (k.gscPosition !== null) {
        const total = cur.impressions + imp;
        ours.set(k.normalizedKey, { impressions: total, position: cur.position === null || total === 0 ? k.gscPosition : (cur.position * cur.impressions + k.gscPosition * imp) / total });
      }
    }
    const theirs = new Map<string, TheirRank[]>();
    for (const r of rows) if (r.competitor.active && r.position !== null) theirs.set(r.normalizedKey, [...(theirs.get(r.normalizedKey) || []), { competitor: r.competitor.domain, position: r.position, url: r.url }]);
    const text = new Map(rows.map(r => [r.normalizedKey, r.keyword]));
    return computeGaps(ours, theirs).map(g => ({ ...g, keyword: text.get(g.key) || g.key }));
  }

  app.get(`${base}/competitors`, guard(async (_req, res) => {
    const list = await prisma.seoCompetitor.findMany({ orderBy: { addedAt: "asc" }, include: { _count: { select: { keywords: true } } } });
    res.json({
      provider: { configured: false, note: "No competitor data provider is set up (it needs a paid one). Competitors you add are tracked from rankings you import." },
      items: list.map(c => ({ id: c.id, domain: c.domain, source: c.source, active: c.active, keywords: c._count.keywords })),
      gaps: (await currentGaps()).slice(0, 200)
    });
  }));
  app.post(`${base}/competitors`, guard(async (req, res) => {
    const domain = cleanDomain(req.body?.domain);
    if (!domain) return res.status(400).json({ error: "Write the competitor's website, like example.com." });
    const c = await prisma.seoCompetitor.upsert({ where: { domain }, create: { domain, source: "admin" }, update: { active: true } });
    const actor = deps.getAuditActor(req);
    deps.logAudit(actor.id, actor.name, actor.role, "SEO_COMPETITOR_ADD", domain, "Seo", {});
    res.json(c);
  }));
  app.delete(`${base}/competitors/:id`, guard(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "No such competitor." });
    const del = await prisma.seoCompetitor.deleteMany({ where: { id } });
    if (del.count === 0) return res.status(404).json({ error: "No such competitor." });
    const actor = deps.getAuditActor(req);
    deps.logAudit(actor.id, actor.name, actor.role, "SEO_COMPETITOR_REMOVE", String(id), "Seo", {});
    res.json({ ok: true });
  }));
  // CSV lines "keyword,position[,page address]" exported from any ranking tool
  app.post(`${base}/competitors/:id/keywords`, guard(async (req, res) => {
    const id = Number(req.params.id);
    const comp = Number.isInteger(id) ? await prisma.seoCompetitor.findUnique({ where: { id } }) : null;
    if (!comp) return res.status(404).json({ error: "No such competitor." });
    const text = typeof req.body?.csv === "string" ? req.body.csv.slice(0, 400_000) : "";
    const places = buildPlaceIndex(await loadPlaces());
    const data: { competitorId: number; keyword: string; normalizedKey: string; position: number | null; url: string | null; source: string }[] = [];
    const seen = new Set<string>();
    for (const line of text.split(/\r?\n/).slice(0, 5000)) {
      const m = /^\s*"?([^",]+)"?\s*,\s*(\d+(?:\.\d+)?)\s*(?:,\s*"?([^"]*)"?)?\s*$/.exec(line);
      if (!m) continue;
      const kw = m[1].trim();
      const key = classifyKeyword(kw, places).key;
      if (!kw || seen.has(key)) continue;
      seen.add(key);
      data.push({ competitorId: id, keyword: kw.slice(0, 200), normalizedKey: key, position: Number(m[2]), url: m[3] ? m[3].slice(0, 300) : null, source: "import" });
    }
    if (data.length === 0) return res.status(400).json({ error: "No lines like: keyword,position (one per line)." });
    await prisma.seoCompetitorKeyword.deleteMany({ where: { competitorId: id, source: "import" } });
    await prisma.seoCompetitorKeyword.createMany({ data, skipDuplicates: true });
    res.json({ imported: data.length });
  }));

  // --- settings an admin may tune ---
  app.get(`${base}/settings`, guard(async (_req, res) => {
    const get = async <T,>(key: string, d: T) => ((await prisma.seoConfig.findUnique({ where: { key } }))?.value as unknown as T) ?? d;
    res.json({ weights: cleanWeights(await get("score:weights", DEFAULT_WEIGHTS)), dailyPageCap: await get<number>("pages:daily-cap", 5), gates: await get("pages:gates", DEFAULT_GATES) });
  }));
  app.post(`${base}/settings`, guard(async (req, res) => {
    const actor = deps.getAuditActor(req);
    const set = (key: string, value: unknown) => prisma.seoConfig.upsert({ where: { key }, create: { key, value: value as any, updatedBy: actor.id }, update: { value: value as any, updatedBy: actor.id, updatedAt: new Date() } });
    const b = req.body || {};
    if (b.weights !== undefined) {
      const clean = cleanWeights(b.weights);
      if (Object.values(clean).every(v => v === 0)) return res.status(400).json({ error: "At least one weight must be above zero." });
      await set("score:weights", clean);
    }
    if (b.dailyPageCap !== undefined) { const n = Number(b.dailyPageCap); if (!Number.isInteger(n) || n < 0 || n > 100) return res.status(400).json({ error: "Pages a day: a whole number from 0 to 100." }); await set("pages:daily-cap", n); }
    if (b.minListings !== undefined) { const n = Number(b.minListings); if (!Number.isInteger(n) || n < 1 || n > 50) return res.status(400).json({ error: "Homes a new page needs: a whole number from 1 to 50." }); await set("pages:gates", { ...DEFAULT_GATES, minListings: n }); }
    deps.logAudit(actor.id, actor.name, actor.role, "SEO_ENGINE_SETTINGS", "settings", "Seo", { keys: Object.keys(b) });
    res.json({ ok: true });
  }));

  // --- CSV ---
  app.get(`${base}/export/:what.csv`, guard(async (req, res) => {
    const what = req.params.what;
    let out: string;
    if (what === "keywords") {
      const rows = await prisma.seoKeyword.findMany({ orderBy: [{ opportunityScore: { sort: "desc", nulls: "last" } }, { id: "asc" }], take: 50000 });
      out = toCsv(["keyword", "language", "intent", "type", "place", "bedrooms", "status", "score", "google_views_28d_actual", "google_clicks_28d_actual", "google_position_actual", "first_seen"],
        rows.map(k => [k.keyword, k.language, k.transactionIntent, k.propertyType, k.locationId, k.bedrooms, k.status, k.opportunityScore, k.gscImpressions, k.gscClicks, k.gscPosition, k.firstDiscoveredAt]));
    } else if (what === "pages") {
      const rows = await prisma.seoPage.findMany({ orderBy: { slug: "asc" }, take: 50000 });
      out = toCsv(["address", "language", "origin", "status", "reason", "homes", "quality", "indexed_by_google", "checked"], rows.map(p => [p.slug, p.language, p.origin, p.status, p.statusReason, p.propertyCount, p.qualityScore, p.indexedStatus, p.indexedCheckedAt]));
    } else if (what === "unmatched") {
      const rows = await prisma.seoUnmatchedDemand.findMany({ orderBy: { demandImpressions: "desc" }, include: { cluster: true } });
      out = toCsv(["search", "language", "google_views_28d_actual", "our_homes", "homes_needed", "page"], rows.map(r => [r.cluster.key, r.cluster.language, r.demandImpressions, r.matchingListings, r.neededListings, r.cluster.targetPath]));
    } else if (what === "inquiries") {
      const s = inquirySummary(readDb().leads as any, num(req.query.days, 90, 1, 365));
      out = toCsv(["landing_page", "inquiries", "organic_inquiries"], s.byPage.map(p => [p.page, p.inquiries, p.organic]));
    } else if (what === "gaps") {
      out = toCsv(["keyword", "kind", "best_competitor", "their_position", "our_position", "our_views_28d"], (await currentGaps()).map(g => [g.keyword, g.kind, g.best.competitor, g.best.position, g.ourPosition, g.ourImpressions]));
    } else return res.status(404).json({ error: "No such export." });
    res.type("text/csv; charset=utf-8").set("Content-Disposition", `attachment; filename="${what}.csv"`).send(out);
  }));
}
