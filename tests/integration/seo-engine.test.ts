import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { generateKeyPairSync } from "node:crypto";
import { app } from "../../server.js";
import { flushPendingWrites, initDb, prisma, readDb, writeDb } from "../../server-db.js";
import { ensureJobRows, flagOn, loadFlags, runDueJobs, runJob, setEngineHooks, setFlag, storeGscRows } from "../../server-seo-engine.js";
import { loadPageBlocks, matchingDue } from "../../server-seo-pipeline.js";
import { areaSlug, landingPath } from "../../src/lib/seo.js";
import { FLAGS } from "../../src/lib/seoEngine.js";
import { uniqueIp } from "../helpers.js";

let dbReady = false;
beforeAll(async () => {
  try { await initDb(); await ensureJobRows(); dbReady = true; } catch (err) { console.warn("Skipping DB-backed integration tests - no reachable test database:", err); }
});

const token = (role: string, id: string) => jwt.sign({ id, email: `${id}@test.local`, role, fullName: "Test" }, process.env.JWT_SECRET!, { expiresIn: "1h" });
const admin = () => ({ Authorization: `Bearer ${token("PLATFORM_ADMIN", "user-platform-admin")}`, "X-Forwarded-For": uniqueIp() });
const agent = () => ({ Authorization: `Bearer ${token("AGENT", "user-agent-1")}`, "X-Forwarded-For": uniqueIp() });

const key = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } }).privateKey;
const account = JSON.stringify({ client_email: "reader@example-project.iam.gserviceaccount.com", private_key: key });
const NOW = Date.parse("2026-12-02T10:00:00Z");

type Stored = { date: string; query: string; clicks: number };
/** A pretend Google that keeps a list of days and answers each date range with the days inside it. */
function google(days: Stored[], opts: { fail?: boolean } = {}) {
  const calls: any[] = [];
  const send = (async (url: string, init?: RequestInit) => {
    if (opts.fail) return new Response(JSON.stringify({ error_description: "invalid grant" }), { status: 400 });
    if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "t" }));
    if (url.endsWith("/sites")) return new Response(JSON.stringify({ siteEntry: [{ siteUrl: "sc-domain:neroufinder.com", permissionLevel: "siteRestrictedUser" }] }));
    const body = JSON.parse(String(init!.body));
    calls.push(body);
    const rows = days.filter(d => d.date >= body.startDate && d.date <= body.endDate)
      .map(d => ({ keys: [d.date, d.query, "https://www.neroufinder.com/average-rent-in-qatar", "QAT", "MOBILE"], clicks: d.clicks, impressions: 10, ctr: d.clicks / 10, position: 5 }));
    return new Response(JSON.stringify({ rows: rows.slice(body.startRow, body.startRow + body.rowLimit) }));
  }) as unknown as typeof fetch;
  return { send, calls };
}

/** every switch off, to test one part on its own */
const allOff = async () => { for (const f of FLAGS.filter(x => x.available)) await setFlag(f.name, false, "test"); };

const clean = async () => {
  await prisma.seoAlert.deleteMany();
  await prisma.seoPage.deleteMany();
  await prisma.seoUnmatchedDemand.deleteMany();
  await prisma.seoKeywordPropertyMatch.deleteMany();
  await prisma.seoKeyword.deleteMany();
  await prisma.seoCluster.deleteMany();
  await prisma.seoCompetitor.deleteMany();
  await prisma.seoGscDaily.deleteMany();
  await prisma.seoJobRun.deleteMany();
  await prisma.seoLocation.deleteMany({ where: { source: { in: ["admin", "seed", "listings", "locations"] } } });
  await prisma.seoConfig.deleteMany();
  await prisma.seoJob.updateMany({ data: { lockedUntil: null, lockedBy: null, lastRunAt: null } });
};
let story = false; // the story below builds on its own earlier steps: nothing is wiped between them
const reset = async () => {
  await clean();
  await loadFlags(); // nothing chosen: every built part runs by itself
  setEngineHooks({ host: "www.neroufinder.com", account, now: () => NOW });
  delete process.env.SEO_ENGINE;
};
beforeEach(async () => { if (dbReady && !story) await reset(); });
afterAll(async () => {
  setEngineHooks({});
  delete process.env.SEO_ENGINE;
  if (dbReady) await clean();
});

describe("the growth engine's screen", () => {
  it("is for platform admins only", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await request(app).get("/api/admin/seo-engine").expect(401);
    await request(app).get("/api/admin/seo-engine").set(agent()).expect(403);
    await request(app).post("/api/admin/seo-engine/flags").set(agent()).send({ name: "attribution_capture", on: true }).expect(403);
    await request(app).post("/api/admin/seo-engine/jobs/gsc_history_sync/run").set(agent()).expect(403);
  });

  it("starts with every built part on by itself, the paid provider off, and lists the data sources honestly", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const res = await request(app).get("/api/admin/seo-engine").set(admin()).expect(200);
    expect(res.body.flags.length).toBeGreaterThan(8);
    expect(res.body.flags.filter((f: any) => f.available).every((f: any) => f.on === true)).toBe(true);
    expect(res.body.flags.find((f: any) => f.name === "provider_dataforseo")).toMatchObject({ available: false, on: false });
    expect(res.body.providers.find((p: any) => p.id === "dataforseo")).toMatchObject({ configured: false, kind: "estimate" });
    expect(res.body.gscHistory).toMatchObject({ rows: 0, days: 0, oldest: null });
    expect(JSON.stringify(res.body)).not.toMatch(/PRIVATE KEY/);
  });

  it("turns a switch on and off, refuses unknown and unbuilt ones, and records who did it", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await request(app).post("/api/admin/seo-engine/flags").set(admin()).send({ name: "nonsense", on: true }).expect(400);
    await request(app).post("/api/admin/seo-engine/flags").set(admin()).send({ name: "attribution_capture", on: "yes" }).expect(400);
    const unbuilt = await request(app).post("/api/admin/seo-engine/flags").set(admin()).send({ name: "provider_dataforseo", on: true }).expect(400);
    expect(unbuilt.body.error).toMatch(/not built/i);
    expect(flagOn("provider_dataforseo")).toBe(false);

    const on = await request(app).post("/api/admin/seo-engine/flags").set(admin()).send({ name: "attribution_capture", on: true }).expect(200);
    expect(on.body.flags.find((f: any) => f.name === "attribution_capture").on).toBe(true);
    expect(flagOn("attribution_capture")).toBe(true);
    const row = await prisma.seoConfig.findUnique({ where: { key: "flag:attribution_capture" } });
    expect(row).toMatchObject({ value: true, updatedBy: "user-platform-admin" });
    await request(app).post("/api/admin/seo-engine/flags").set(admin()).send({ name: "attribution_capture", on: false }).expect(200);
    expect(flagOn("attribution_capture")).toBe(false);
  });

  it("is stopped completely by SEO_ENGINE=off, whatever the switches say", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await setFlag("attribution_capture", true, "test");
    process.env.SEO_ENGINE = "off";
    expect(flagOn("attribution_capture")).toBe(false);
    expect((await runJob("taxonomy_sync", { manual: true })).status).toBe("off");
    expect(await runDueJobs()).toEqual([]);
    await request(app).post("/api/admin/seo-engine/jobs/taxonomy_sync/run").set(admin()).expect(409);
    await request(app).post("/api/admin/seo-engine/jobs/unknown/run").set(admin()).expect(404);
  });
});

describe("the Search Console history job", () => {
  const days: Stored[] = [
    { date: "2026-10-05", query: "rent in qatar", clicks: 1 },
    { date: "2026-11-20", query: "rent in qatar", clicks: 2 },
    { date: "2026-11-27", query: "villas doha", clicks: 3 }
  ];

  it("does nothing while its switch is off, and a manual run still needs Search Console to be set up", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await setFlag("gsc_history_sync", false, "test");
    expect((await runJob("gsc_history_sync")).status).toBe("off");
    setEngineHooks({ host: "www.neroufinder.com", account: "", now: () => NOW });
    const r = await runJob("gsc_history_sync", { manual: true });
    expect(r.status).toBe("skipped"); // not set up is not a failure, and nobody is emailed
    expect((await prisma.seoJobRun.findFirst({ orderBy: { id: "desc" } }))).toMatchObject({ status: "skipped", error: "Search Console is not set up." });
  });

  it("reads everything Google still keeps the first time, stores each day, and is safe to run again", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const g = google(days);
    setEngineHooks({ host: "www.neroufinder.com", account, send: g.send, now: () => NOW });
    const first = await runJob("gsc_history_sync", { manual: true });
    expect(first).toMatchObject({ status: "ok", rows: 3 });
    expect(await prisma.seoGscDaily.count()).toBe(3);
    const run = await prisma.seoJobRun.findUnique({ where: { id: first.runId! } });
    expect(run?.detail).toMatchObject({ backfill: true, site: "sc-domain:neroufinder.com", to: "2026-11-29" });
    expect(g.calls.length).toBeGreaterThan(10); // about 16 months, in chunks of dates

    const one = await prisma.seoGscDaily.findFirst({ where: { query: "villas doha" } });
    expect(one).toMatchObject({ clicks: 3, impressions: 10, country: "qat", device: "mobile", page: "https://www.neroufinder.com/average-rent-in-qatar" });
    expect(one!.date.toISOString().slice(0, 10)).toBe("2026-11-27");

    // the second run only reads from a week before the newest stored day, and Google's corrected figure replaces the old one
    const g2 = google([{ date: "2026-11-27", query: "villas doha", clicks: 9 }, ...days.slice(0, 2)]);
    setEngineHooks({ host: "www.neroufinder.com", account, send: g2.send, now: () => NOW });
    const second = await runJob("gsc_history_sync", { manual: true });
    expect(second.status).toBe("ok");
    expect(g2.calls.every((c: any) => c.startDate >= "2026-11-20")).toBe(true);
    expect(await prisma.seoGscDaily.count()).toBe(3); // no duplicates
    expect((await prisma.seoGscDaily.findFirst({ where: { query: "villas doha" } }))!.clicks).toBe(9);
  });

  it("records a failure, emails once a day at most, and keeps what it stored before", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await storeGscRows([{ date: "2026-11-01", query: "keep me", page: "/p", country: "qat", device: "mobile", clicks: 1, impressions: 2, ctr: 0.5, position: 3 }]);
    const failures: string[] = [];
    const hooks = { host: "www.neroufinder.com", account, send: google([], { fail: true }).send, now: () => NOW, notifyFailure: (_j: any, e: string) => { failures.push(e); } };
    setEngineHooks(hooks);
    const r = await runJob("gsc_history_sync", { manual: true });
    expect(r).toMatchObject({ status: "failed" });
    expect(r.error).toMatch(/invalid grant/);
    expect((await runJob("gsc_history_sync", { manual: true })).status).toBe("failed");
    expect(failures).toHaveLength(1); // the second failure the same day sends nothing
    expect(await prisma.seoGscDaily.count()).toBe(1);
    // and a day later it tells them again
    setEngineHooks({ ...hooks, now: () => NOW + 25 * 3_600_000 });
    await runJob("gsc_history_sync", { manual: true });
    expect(failures).toHaveLength(2);
  });

  it("runs one at a time: a held lease stops a second run, and a dead lease expires by itself", async (ctx) => {
    if (!dbReady) return ctx.skip();
    setEngineHooks({ host: "www.neroufinder.com", account, send: google(days).send, now: () => NOW });
    await prisma.seoJob.update({ where: { name: "gsc_history_sync" }, data: { lockedUntil: new Date(NOW + 10 * 60_000), lockedBy: "someone else" } });
    expect((await runJob("gsc_history_sync", { manual: true })).status).toBe("skipped_locked");
    expect(await prisma.seoGscDaily.count()).toBe(0);
    await prisma.seoJob.update({ where: { name: "gsc_history_sync" }, data: { lockedUntil: new Date(NOW - 60_000) } });
    expect((await runJob("gsc_history_sync", { manual: true })).status).toBe("ok");
    expect((await prisma.seoJob.findUnique({ where: { name: "gsc_history_sync" } }))!.lockedUntil).toBeNull();
  });

  it("runs by itself when switched on and due, and not again until it is due", async (ctx) => {
    if (!dbReady) return ctx.skip();
    setEngineHooks({ host: "www.neroufinder.com", account, send: google(days).send, now: () => NOW });
    await allOff();
    expect(await runDueJobs()).toEqual([]); // everything off
    await setFlag("gsc_history_sync", true, "test");
    expect(await runDueJobs()).toEqual(["gsc_history_sync:ok"]);
    expect(await runDueJobs()).toEqual([]); // ran a moment ago
    setEngineHooks({ host: "www.neroufinder.com", account, send: google(days).send, now: () => NOW + 21 * 3_600_000 });
    expect(await runDueJobs()).toEqual(["gsc_history_sync:ok"]);
  });
});

describe("the places list job", () => {
  it("fills the list from the known areas and the listings, and never overwrites an admin's own row", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await prisma.seoLocation.upsert({ where: { id: "al-sadd" }, create: { id: "al-sadd", level: "district", nameEn: "My own name", nameAr: "اسمي", aliases: [], source: "admin" }, update: { source: "admin", nameEn: "My own name" } });
    const r = await runJob("taxonomy_sync", { manual: true });
    expect(r.status).toBe("ok");
    expect(await prisma.seoLocation.findUnique({ where: { id: "qatar" } })).toMatchObject({ level: "country", parentId: null });
    expect(await prisma.seoLocation.findUnique({ where: { id: "al-waab" } })).toMatchObject({ parentId: "qatar", source: "seed" });
    expect(await prisma.seoLocation.findUnique({ where: { id: "al-sadd" } })).toMatchObject({ nameEn: "My own name", source: "admin" });
    const again = await runJob("taxonomy_sync", { manual: true });
    expect(again.status).toBe("ok");
    expect(await prisma.seoLocation.count({ where: { id: "qatar" } })).toBe(1);
  });
});

describe("where an inquiry came from", () => {
  const touch = { landingPath: "/villas-for-rent-in-al-markhiya", referrerHost: "www.google.com", channel: "organic", lang: "en", firstTouchAt: new Date().toISOString() };
  const inquire = (body: Record<string, unknown>) => request(app).post("/api/leads").set("X-Forwarded-For", uniqueIp())
    .send({ visitorName: "Test Visitor", visitorPhone: "+97455500000", message: "Interested", contactMethod: "INQUIRY", ...body });

  it("is not stored while the switch is off", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await setFlag("attribution_capture", false, "test");
    const res = await inquire({ touch }).expect(200);
    expect(res.body.lead.attribution.touch).toBeUndefined();
    expect(readDb().leads.find(l => l.id === res.body.lead.id)?.attribution?.touch).toBeUndefined();
  });

  it("is stored, cleaned, when the switch is on; and a bad touch is dropped without refusing the inquiry", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await setFlag("attribution_capture", true, "test"); // (and it is on by itself: this just makes the choice explicit)
    const res = await inquire({ touch: { ...touch, utmCampaign: "spring", landingPath: touch.landingPath } }).expect(200);
    const saved = readDb().leads.find(l => l.id === res.body.lead.id)!;
    expect(saved.attribution?.touch).toMatchObject({ landingPath: touch.landingPath, referrerHost: "www.google.com", channel: "organic", utmCampaign: "spring" });
    expect(saved.attribution?.source).toBe("Direct Website"); // the old fields are untouched

    const bad = await inquire({ touch: { landingPath: "https://evil.example/?x=1", channel: "organic" } }).expect(200);
    expect(readDb().leads.find(l => l.id === bad.body.lead.id)?.attribution?.touch).toBeUndefined();
    const none = await inquire({}).expect(200);
    expect(readDb().leads.find(l => l.id === none.body.lead.id)?.attribution?.touch).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// The whole engine, one story: Google views -> keywords -> homes that answer them -> pages -> monitoring -> the index check.
// ---------------------------------------------------------------------------------------------

const tag = `gx${Date.now().toString(36).slice(-5)}`;
const OLD = `Oldville ${tag}`;
const NEW = `Newville ${tag}`;
const oldSlug = areaSlug(OLD);
const newSlug = areaSlug(NEW);
const myIds: string[] = [];

function addHome(district: string, over: Record<string, unknown> = {}) {
  const db = readDb();
  const id = `prop-gx-${tag}-${Math.random().toString(36).slice(2, 7)}`;
  myIds.push(id);
  db.properties.unshift({
    id, agentId: "user-agent-1", title: `Villa in ${district}`, description: "A family villa with a garden and a private entrance, close to schools, shops and the metro, ready to move in.",
    propertyType: "VILLA", transactionType: "FOR_RENT", price: 20000 + myIds.length * 500, currency: "QAR", rentalPeriod: "MONTHLY", area: 300 + myIds.length * 10, sizeUnit: "SQM",
    city: "Doha", district, bedrooms: 4, bathrooms: 4, furnished: "YES", listingStatus: "PUBLISHED", verificationStatus: "APPROVED", images: ["/assets/uploads/a.jpg"],
    createdDate: new Date().toISOString(), updatedDate: new Date().toISOString(), ...over
  } as any);
  writeDb(db);
  return id;
}
const setListingStatus = (ids: string[], listingStatus: string) => {
  const db = readDb();
  for (const p of db.properties) if (ids.includes(p.id)) (p as any).listingStatus = listingStatus;
  writeDb(db);
};
const gscRow = (date: string, query: string, imp: number, over: Record<string, unknown> = {}) => ({ date, query, page: `https://www.neroufinder.com${landingPath({ tx: "rent", type: "villas", area: oldSlug })}`, country: "qat", device: "mobile", clicks: Math.round(imp / 20), impressions: imp, ctr: 0.05, position: 11, ...over });
const villasPath = (slug: string) => landingPath({ tx: "rent", type: "villas", area: slug });
const host = { Host: "www.neroufinder.com" };

describe("keywords, matching and scores (the story)", { timeout: 60_000 }, () => {
  beforeAll(async () => { story = true; if (dbReady) { await reset(); addHome(OLD); await flushPendingWrites(); } });

  it("builds the places list, then turns what Google showed into keywords and groups, plus ideas of our own", async (ctx) => {
    if (!dbReady) return ctx.skip();
    expect((await runJob("taxonomy_sync", { manual: true })).status).toBe("ok");
    expect(await prisma.seoLocation.findUnique({ where: { id: oldSlug } })).toMatchObject({ level: "district" });
    // one phrase, seen on several days and written two ways, and one Arabic phrase
    await storeGscRows([
      gscRow("2026-11-24", `villas for rent in ${OLD}`, 80), gscRow("2026-11-25", `${OLD} villa for rent`, 40),
      gscRow("2026-11-25", `فلل للايجار ${OLD}`, 15, { position: 20 })
    ]);
    const r = await runJob("keyword_pipeline", { manual: true });
    expect(r.status).toBe("ok");

    const en = await prisma.seoKeyword.findMany({ where: { locationId: oldSlug, language: "en", propertyType: "villas", transactionIntent: "rent", bedrooms: null }, include: { sources: true, cluster: true } });
    expect(en).toHaveLength(1); // both ways of writing it are one keyword
    expect(en[0]).toMatchObject({ gscImpressions: 120, gscClicks: 6, status: "validated" });
    expect(en[0].gscPosition).toBeCloseTo(11, 5);
    expect(new Set(en[0].sources.map(s => s.source))).toEqual(new Set(["gsc", "own_expansion"])); // every origin kept
    expect(en[0].sources.map(s => s.originalText)).toEqual(expect.arrayContaining([`villas for rent in ${OLD}`, `${OLD} villa for rent`]));
    expect(en[0].cluster).toMatchObject({ key: `rent|villas|${oldSlug}|-|en`, demandImpressions: 120, targetPath: villasPath(oldSlug) });

    const ar = await prisma.seoKeyword.findFirst({ where: { locationId: oldSlug, language: "ar", propertyType: "villas", transactionIntent: "rent", bedrooms: null } });
    expect(ar).toMatchObject({ gscImpressions: 15, transactionIntent: "rent" });

    // ideas: research only. One home in the place: the kinds of home, but no sizes and no wishes (they need 2 and 3 homes)
    const ideas = await prisma.seoKeyword.findMany({ where: { locationId: oldSlug, gscImpressions: null } });
    expect(ideas.some(k => k.propertyType === "warehouses" && k.transactionIntent === "buy")).toBe(true);
    expect(ideas.every(k => k.status === "candidate" && k.bedrooms === null)).toBe(true);
    expect(await prisma.seoKeyword.count({ where: { keyword: { contains: "luxury", mode: "insensitive" }, locationId: oldSlug } })).toBe(0);
    // an idea never makes a page: no page row exists yet for any of them
    expect(await prisma.seoPage.count()).toBe(0);
  });

  it("matches groups to the real homes, lists searches we have too few homes for, and explains each score", async (ctx) => {
    if (!dbReady) return ctx.skip();
    expect((await runJob("matching", { manual: true })).status).toBe("ok");
    const cluster = (await prisma.seoCluster.findUnique({ where: { key: `rent|villas|${oldSlug}|-|en` } }))!;
    expect(cluster.matchCount).toBe(1);
    expect(await prisma.seoKeywordPropertyMatch.findMany({ where: { clusterId: cluster.id } })).toEqual([expect.objectContaining({ matchScore: 90 })]);
    const unmatched = await prisma.seoUnmatchedDemand.findUnique({ where: { clusterId: cluster.id } });
    expect(unmatched).toMatchObject({ demandImpressions: 120, matchingListings: 1, neededListings: 3 });

    const kw = (await prisma.seoKeyword.findFirst({ where: { locationId: oldSlug, language: "en", gscImpressions: 120 } }))!;
    expect(kw.opportunityScore).toBeGreaterThan(60);
    expect(kw.status).toBe("opportunity");
    const b = kw.scoreBreakdown as any;
    expect(b.components.demand.note).toContain("120 views");
    expect(b.components.competition.value).toBeNull(); // no competitor data: not guessed
    expect(b.confidence).toBeLessThan(1);
    // a phrase nobody searched cannot score high, however many homes match
    const idea = (await prisma.seoKeyword.findFirst({ where: { locationId: oldSlug, gscImpressions: null, propertyType: "villas", transactionIntent: "rent", language: "ar" } }));
    if (idea) expect(idea.opportunityScore).toBeLessThanOrEqual(35);
    const demandOnly = await prisma.seoKeyword.count({ where: { gscImpressions: null, status: "opportunity" } });
    expect(demandOnly).toBe(0);
  });

  it("matches again only when the homes change (or the night's full pass is due)", async (ctx) => {
    if (!dbReady) return ctx.skip();
    expect(await matchingDue()).toBe(false);
    addHome(OLD);
    await flushPendingWrites();
    expect(await matchingDue()).toBe(true);
    await runJob("matching", { manual: true });
    expect(await matchingDue()).toBe(false);
    expect((await prisma.seoCluster.findUnique({ where: { key: `rent|villas|${oldSlug}|-|en` } }))!.matchCount).toBe(2);
    // a day later the full pass is due again
    setEngineHooks({ host: "www.neroufinder.com", account, now: () => NOW + 25 * 3_600_000 });
    expect(await matchingDue()).toBe(true);
    setEngineHooks({ host: "www.neroufinder.com", account, now: () => NOW });
  });

  it("emails the weekly list of homes to find, and skips the competitor job that needs a provider", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const digests: any[] = [];
    const failures: string[] = [];
    setEngineHooks({ host: "www.neroufinder.com", account, now: () => NOW, sendDigest: items => { digests.push(items); }, notifyFailure: (_j, e) => { failures.push(e); } });
    expect((await runJob("demand_digest", { manual: true })).status).toBe("ok");
    expect(digests).toHaveLength(1);
    expect(digests[0].find((i: any) => i.keyword.includes(OLD))).toMatchObject({ impressions: 120, homes: 2, needed: 3, path: villasPath(oldSlug) });
    const c = await runJob("competitor_sync", { manual: true });
    expect(c.status).toBe("skipped");
    expect(failures).toEqual([]); // waiting for a provider is not a failure
    setEngineHooks({ host: "www.neroufinder.com", account, now: () => NOW });
  });
});

describe("pages: old ones kept, new ones through gates, empty ones closed (the story)", { timeout: 60_000 }, () => {
  const sitemap = async () => (await request(app).get("/sitemap.xml").set(host)).text;
  const newPath = villasPath(newSlug);
  const row = () => prisma.seoPage.findUnique({ where: { slug_language: { slug: newPath, language: "en" } } });

  it("keeps every page that exists when the engine starts, even with one home", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const r = await runJob("pages_sync", { manual: true });
    expect(r.status).toBe("ok");
    expect(((await prisma.seoJobRun.findUnique({ where: { id: r.runId! } }))!.detail as any).firstRun).toBe(true);
    const mine = await prisma.seoPage.findUnique({ where: { slug_language: { slug: villasPath(oldSlug), language: "en" } } });
    expect(mine).toMatchObject({ origin: "legacy", status: "published", propertyCount: 2 });
    const ar = await prisma.seoPage.findUnique({ where: { slug_language: { slug: `/ar${villasPath(oldSlug)}`, language: "ar" } } });
    expect(ar!.hreflangPairId).toBe(mine!.id); // the two languages point at each other
    expect(await sitemap()).toContain(villasPath(oldSlug));
  });

  it("holds a new page with one home out of search results, and publishes it once it has three", async (ctx) => {
    if (!dbReady) return ctx.skip();
    addHome(NEW);
    await flushPendingWrites();
    await runJob("pages_sync", { manual: true });
    expect(await row()).toMatchObject({ origin: "engine", status: "draft", statusReason: expect.stringContaining("3 needed") });
    const page = await request(app).get(newPath).set(host);
    expect(page.status).toBe(200); // still there for visitors
    expect(page.text).toMatch(/content="noindex,follow/);
    expect(page.text).not.toMatch(/content="index,follow/);
    expect(await sitemap()).not.toContain(newPath);

    addHome(NEW); addHome(NEW);
    await flushPendingWrites();
    await runJob("pages_sync", { manual: true });
    expect(await row()).toMatchObject({ status: "published", propertyCount: 3 });
    expect((await request(app).get(newPath).set(host)).text).toMatch(/content="index,follow/);
    expect(await sitemap()).toContain(newPath);
  });

  it("lets an admin decide, with a reason, and keeps the decision", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const id = (await row())!.id;
    await request(app).post(`/api/admin/seo-engine/pages/${id}/review`).set(agent()).send({ action: "reject", reason: "not now" }).expect(403);
    await request(app).post(`/api/admin/seo-engine/pages/${id}/review`).set(admin()).send({ action: "reject" }).expect(400);
    await request(app).post(`/api/admin/seo-engine/pages/${id}/review`).set(admin()).send({ action: "explode", reason: "because" }).expect(400);
    await request(app).post(`/api/admin/seo-engine/pages/999999/review`).set(admin()).send({ action: "reject", reason: "because" }).expect(404);
    const rejected = await request(app).post(`/api/admin/seo-engine/pages/${id}/review`).set(admin()).send({ action: "reject", reason: "Looks like a duplicate of another area" }).expect(200);
    expect(rejected.body).toMatchObject({ status: "noindex", reviewedBy: "user-platform-admin", reviewNote: "Looks like a duplicate of another area" });
    expect((await request(app).get(newPath).set(host)).text).toMatch(/content="noindex,follow/);
    expect(await sitemap()).not.toContain(newPath);
    await runJob("pages_sync", { manual: true });
    expect((await row())!.status).toBe("noindex"); // the engine does not undo an admin's decision
    await request(app).post(`/api/admin/seo-engine/pages/${id}/review`).set(admin()).send({ action: "restore", reason: "checked again, fine" }).expect(200);
    await runJob("pages_sync", { manual: true });
    expect((await row())!.status).toBe("published");
  });

  it("closes a page whose homes are gone and sends its address to the parent page, only while the engine is on", async (ctx) => {
    if (!dbReady) return ctx.skip();
    setListingStatus(myIds.filter(id => readDb().properties.find(p => p.id === id)?.district === NEW), "DRAFT");
    await flushPendingWrites();
    const closing = await runJob("pages_sync", { manual: true });
    expect(closing.status).toBe("ok");
    expect(await row()).toMatchObject({ status: "retired", statusReason: "no homes left", propertyCount: 0 });
    const gone = await request(app).get(newPath).set(host).redirects(0);
    expect(gone.status).toBe(301);
    expect(gone.headers.location).toBe(landingPath({ tx: "rent" })); // no page for "properties in <area>" without homes: up to all of Qatar
    const goneAr = await request(app).get(`/ar${newPath}`).set(host).redirects(0);
    expect(goneAr.status).toBe(301);
    expect(goneAr.headers.location).toBe(`/ar${landingPath({ tx: "rent" })}`);
    // an address that never existed is still a plain 404
    expect((await request(app).get(villasPath(`never-${tag}`)).set(host)).status).toBe(404);
    // with the page engine off, the old behaviour: a 404
    await setFlag("page_engine_auto_publish", false, "test");
    expect((await request(app).get(newPath).set(host).redirects(0)).status).toBe(404);
    await setFlag("page_engine_auto_publish", true, "test");
  });

  it("a page that comes back is looked at again", async (ctx) => {
    if (!dbReady) return ctx.skip();
    setListingStatus(myIds.filter(id => readDb().properties.find(p => p.id === id)?.district === NEW), "PUBLISHED");
    await flushPendingWrites();
    await runJob("pages_sync", { manual: true });
    expect(await row()).toMatchObject({ status: "published", propertyCount: 3 });
    await loadPageBlocks();
  });
});

describe("monitoring and the Google index check (the story)", { timeout: 60_000 }, () => {
  const siteXml = (n: number) => `<urlset>${"<url></url>".repeat(n)}</urlset>`;
  const fakeSite = (opts: { homeStatus?: number; sitemapUrls?: number } = {}) => (async (url: string) => {
    const path = new URL(url).pathname;
    if (path === "/") return new Response("home", { status: opts.homeStatus ?? 200 });
    if (path === "/sitemap.xml") return new Response(siteXml(opts.sitemapUrls ?? 60));
    return new Response("ok");
  }) as unknown as typeof fetch;
  const days = (from: number, count: number, impressions: number) => Array.from({ length: count }, (_, i) => gscRow(`2026-11-${String(from + i).padStart(2, "0")}`, "traffic", impressions, { page: "https://www.neroufinder.com/", clicks: Math.round(impressions / 10) }));
  const alerts: any[][] = [];
  const hooks = (send: typeof fetch) => setEngineHooks({ host: "www.neroufinder.com", account, send, probeOrigin: "https://site.test", now: () => NOW, notifyAlerts: a => { alerts.push(a); } });

  it("reports a drop in Google views, a failing page and a shrinking sitemap once each, and closes them when they are fixed", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await prisma.seoGscDaily.deleteMany();
    // the week before: 200 views a day; the last week: 10 a day
    await storeGscRows([...days(10, 7, 200), ...days(17, 7, 10)]);
    hooks(fakeSite({ homeStatus: 500, sitemapUrls: 60 }));
    const first = await runJob("monitor", { manual: true });
    expect(first.status).toBe("ok");
    const open = await prisma.seoAlert.findMany({ where: { resolvedAt: null } });
    expect(open.map(a => a.key).sort()).toEqual(["probe:/", "traffic:page:/", "traffic:site"]); // the home page is the only page with views here, so it dropped too
    expect(open.find(a => a.key === "traffic:site")).toMatchObject({ severity: "critical", title: expect.stringContaining("fell 95%") });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].map((a: any) => a.key).sort()).toEqual(["probe:/", "traffic:page:/", "traffic:site"]);

    // the same problems again: nothing new is reported
    await runJob("monitor", { manual: true });
    expect(alerts).toHaveLength(1);
    expect(await prisma.seoAlert.count({ where: { resolvedAt: null } })).toBe(3);

    // the sitemap loses most of its addresses
    hooks(fakeSite({ homeStatus: 500, sitemapUrls: 20 }));
    await runJob("monitor", { manual: true });
    expect(alerts).toHaveLength(2);
    expect(alerts[1].map((a: any) => a.key)).toEqual(["sitemap:shrank"]);

    // fixed: the home page answers, views are back
    await prisma.seoGscDaily.deleteMany();
    await storeGscRows([...days(10, 7, 200), ...days(17, 7, 190)]);
    hooks(fakeSite({ sitemapUrls: 60 }));
    await runJob("monitor", { manual: true });
    expect(await prisma.seoAlert.count({ where: { resolvedAt: null } })).toBe(0);
    expect(alerts).toHaveLength(2); // closing a problem sends nothing
    expect(((await prisma.seoJobRun.findFirst({ where: { jobName: "monitor" }, orderBy: { id: "desc" } }))!.detail as any).closed).toBe(4);
  });

  it("never probes anything unless told where the site is, and an admin can close an alert", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const probed: string[] = [];
    setEngineHooks({ host: "www.neroufinder.com", account, now: () => NOW, send: (async (u: string) => { probed.push(u); return new Response("x"); }) as unknown as typeof fetch });
    await runJob("monitor", { manual: true });
    expect(probed).toEqual([]);
    const a = await prisma.seoAlert.create({ data: { key: "probe:/x", severity: "warning", title: "t", detail: "d" } });
    await request(app).post(`/api/admin/seo-engine/alerts/${a.id}/resolve`).set(agent()).expect(403);
    await request(app).post(`/api/admin/seo-engine/alerts/${a.id}/resolve`).set(admin()).expect(200);
    await request(app).post(`/api/admin/seo-engine/alerts/${a.id}/resolve`).set(admin()).expect(404);
  });

  const googleWith = (inspect: (url: string) => { status: number; body: unknown }) => {
    const asked: string[] = [];
    const send = (async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "t" }));
      if (url.endsWith("/sites")) return new Response(JSON.stringify({ siteEntry: [{ siteUrl: "sc-domain:neroufinder.com", permissionLevel: "siteRestrictedUser" }] }));
      const body = JSON.parse(String(init!.body));
      asked.push(body.inspectionUrl);
      const r = inspect(body.inspectionUrl);
      return new Response(JSON.stringify(r.body), { status: r.status });
    }) as unknown as typeof fetch;
    return { send, asked };
  };

  it("asks Google which pages are indexed, and says 'indexed' only when Google does; a page that drops out raises an alert", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await prisma.seoAlert.deleteMany();
    await prisma.seoConfig.upsert({ where: { key: "urlinspection:daily" }, create: { key: "urlinspection:daily", value: 2000 }, update: { value: 2000 } }); // every page, whatever else is in the shared test database
    const good = (await prisma.seoPage.findUnique({ where: { slug_language: { slug: villasPath(oldSlug), language: "en" } } }))!.canonicalUrl;
    const bad = (await prisma.seoPage.findUnique({ where: { slug_language: { slug: villasPath(newSlug), language: "en" } } }))!.canonicalUrl;
    const g = googleWith(url => url === good
      ? { status: 200, body: { inspectionResult: { indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed" } } } }
      : { status: 200, body: { inspectionResult: { indexStatusResult: { verdict: "NEUTRAL", coverageState: "Crawled - currently not indexed" } } } });
    setEngineHooks({ host: "www.neroufinder.com", account, send: g.send, probeOrigin: "https://www.neroufinder.com", now: () => NOW });
    const r = await runJob("url_inspection", { manual: true });
    expect(r.status).toBe("ok");
    expect(g.asked).toEqual(expect.arrayContaining([good, bad]));
    expect(await prisma.seoPage.findUnique({ where: { slug_language: { slug: villasPath(oldSlug), language: "en" } } })).toMatchObject({ indexedStatus: "indexed", indexedDetail: "Submitted and indexed" });
    expect(await prisma.seoPage.findUnique({ where: { slug_language: { slug: villasPath(newSlug), language: "en" } } })).toMatchObject({ indexedStatus: "not_indexed", indexedDetail: "Crawled - currently not indexed" });
    // pages never checked are never called indexed
    expect(await prisma.seoPage.count({ where: { indexedStatus: "indexed", indexedCheckedAt: null } })).toBe(0);

    // the good page falls out of Google's index
    await prisma.seoPage.updateMany({ data: { indexedCheckedAt: new Date(0) } });
    const g2 = googleWith(() => ({ status: 200, body: { inspectionResult: { indexStatusResult: { verdict: "FAIL", coverageState: "Excluded by noindex" } } } }));
    setEngineHooks({ host: "www.neroufinder.com", account, send: g2.send, probeOrigin: "https://www.neroufinder.com", now: () => NOW });
    await runJob("url_inspection", { manual: true });
    const lost = await prisma.seoAlert.findFirst({ where: { key: `deindexed:${villasPath(oldSlug)}`, resolvedAt: null } });
    expect(lost).toMatchObject({ severity: "critical" });
  });

  it("is skipped, not failed, when Google refuses the check or Search Console is not set up", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const g = googleWith(() => ({ status: 403, body: { error: { message: "permission denied" } } }));
    setEngineHooks({ host: "www.neroufinder.com", account, send: g.send, probeOrigin: "https://www.neroufinder.com", now: () => NOW });
    const refused = await runJob("url_inspection", { manual: true });
    expect(refused).toMatchObject({ status: "skipped", error: expect.stringContaining("Full permission") });
    setEngineHooks({ host: "www.neroufinder.com", account: "", now: () => NOW });
    expect((await runJob("url_inspection", { manual: true })).status).toBe("skipped");
  });
});

describe("the admin screens' data (the story)", { timeout: 60_000 }, () => {
  it("is for platform admins only", async (ctx) => {
    if (!dbReady) return ctx.skip();
    for (const path of ["overview", "keywords", "clusters", "pages", "unmatched", "alerts", "inquiries", "competitors", "settings", "export/keywords.csv"]) {
      await request(app).get(`/api/admin/seo-engine/${path}`).expect(401);
      await request(app).get(`/api/admin/seo-engine/${path}`).set(agent()).expect(403);
    }
  });

  it("shows real Google figures as actual, the market volume as not available, and counts that agree with the tables", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const o = (await request(app).get("/api/admin/seo-engine/overview").set(admin()).expect(200)).body;
    expect(o.gsc.label).toMatch(/Actual/);
    expect(o.gsc.impressions).toBeGreaterThan(0);
    expect(o.market).toMatchObject({ available: false });
    expect(o.keywords.total).toBe(await prisma.seoKeyword.count());
    expect(o.keywords.ar + o.keywords.en).toBe(o.keywords.total);
    expect(o.pages.active).toBe(await prisma.seoPage.count({ where: { status: "published", origin: { in: ["legacy", "engine"] } } }));
    expect(o.pages.verifiedIndexed).toBeGreaterThanOrEqual(0);
    expect(o.matching.unmatchedDemand).toBeGreaterThan(0);
  });

  it("lists keywords with filters, and each one carries the reasons for its score", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const all = (await request(app).get(`/api/admin/seo-engine/keywords?q=${encodeURIComponent(OLD)}&size=200`).set(admin()).expect(200)).body;
    expect(all.total).toBeGreaterThan(5);
    expect(all.items[0].opportunityScore).toBeGreaterThanOrEqual(all.items[all.items.length - 1].opportunityScore ?? 0);
    const real = (await request(app).get(`/api/admin/seo-engine/keywords?q=${encodeURIComponent(OLD)}&source=gsc&lang=en`).set(admin()).expect(200)).body;
    expect(real.items).toHaveLength(1);
    expect(real.items[0]).toMatchObject({ gscImpressions: 120, sources: expect.arrayContaining(["gsc"]) });
    expect(real.items[0].scoreBreakdown.components.inventory.note).toMatch(/matching home/);
    const ar = (await request(app).get(`/api/admin/seo-engine/keywords?q=${encodeURIComponent(OLD)}&lang=ar`).set(admin()).expect(200)).body;
    expect(ar.items.every((k: any) => k.language === "ar")).toBe(true);
    const clusters = (await request(app).get("/api/admin/seo-engine/clusters?lang=en").set(admin()).expect(200)).body;
    expect(clusters.items.find((c: any) => c.key === `rent|villas|${oldSlug}|-|en`)).toMatchObject({ primaryKeyword: expect.stringContaining(OLD), matchCount: 2 });
    const un = (await request(app).get("/api/admin/seo-engine/unmatched").set(admin()).expect(200)).body;
    expect(un.items.find((u: any) => u.keyword.includes(OLD))).toMatchObject({ demandImpressions: 120, matchingListings: 2, neededListings: 3 });
    const pages = (await request(app).get(`/api/admin/seo-engine/pages?q=${newSlug}`).set(admin()).expect(200)).body;
    expect(pages.items.length).toBeGreaterThan(0);
    expect(pages.byStatus.length).toBeGreaterThan(0);
  });

  it("exports CSV that opens correctly in a spreadsheet and cannot run a formula", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await prisma.seoKeyword.create({ data: { keyword: '=HYPERLINK("http://evil.test","x"),+cmd', normalizedKey: `evil-${tag}`, language: "en", status: "candidate" } });
    const res = await request(app).get("/api/admin/seo-engine/export/keywords.csv").set(admin()).expect(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    expect(res.headers["content-disposition"]).toContain("keywords.csv");
    expect(res.text.charCodeAt(0)).toBe(0xfeff); // Excel reads Arabic correctly
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil.test"",""x""),+cmd"`);
    expect(res.text.split("\r\n")[0]).toContain("google_views_28d_actual");
    for (const what of ["pages", "unmatched", "inquiries", "gaps"]) await request(app).get(`/api/admin/seo-engine/export/${what}.csv`).set(admin()).expect(200);
    await request(app).get("/api/admin/seo-engine/export/secrets.csv").set(admin()).expect(404);
  });

  it("tracks competitors an admin names, uses rankings they import, and lists the gaps; it never fetches or invents any", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await request(app).post("/api/admin/seo-engine/competitors").set(admin()).send({ domain: "not a domain" }).expect(400);
    const c = (await request(app).post("/api/admin/seo-engine/competitors").set(admin()).send({ domain: "https://www.Rival-Homes.com/qatar" }).expect(200)).body;
    expect(c.domain).toBe("rival-homes.com");
    await request(app).post(`/api/admin/seo-engine/competitors/${c.id}/keywords`).set(admin()).send({ csv: "nothing useful here" }).expect(400);
    const csv = [`villas for rent in ${OLD},3,https://rival-homes.com/villas`, `warehouses for rent in Nowhere ${tag},4`, `bad line`, `luxury villas for rent in ${OLD},60`].join("\n");
    expect((await request(app).post(`/api/admin/seo-engine/competitors/${c.id}/keywords`).set(admin()).send({ csv }).expect(200)).body.imported).toBe(3);
    const list = (await request(app).get("/api/admin/seo-engine/competitors").set(admin()).expect(200)).body;
    expect(list.provider.configured).toBe(false);
    expect(list.items).toEqual([expect.objectContaining({ domain: "rival-homes.com", keywords: 3 })]);
    // they are 3rd, we are 11th: a gap. A search we are not seen for at all is "missing". Position 60 is not a gap (outside the top 20).
    const ours = list.gaps.find((g: any) => g.keyword === `villas for rent in ${OLD}`);
    // our views in English and Arabic are added together: 120 + 15, at an average position of (120 x 11 + 15 x 20) / 135 = 12
    expect(ours).toMatchObject({ kind: "worse", ourImpressions: 135, best: { competitor: "rival-homes.com", position: 3 } });
    expect(ours.ourPosition).toBeCloseTo(12, 5);
    expect(list.gaps.find((g: any) => g.keyword.startsWith("warehouses"))).toMatchObject({ kind: "missing", ourPosition: null });
    expect(list.gaps.find((g: any) => g.keyword.startsWith("luxury"))).toBeUndefined();
    // competitor data now feeds the score of the keyword
    await runJob("matching", { manual: true });
    const kw = (await prisma.seoKeyword.findFirst({ where: { locationId: oldSlug, language: "en", gscImpressions: 120 } }))!;
    expect((kw.scoreBreakdown as any).components.competition).toMatchObject({ value: expect.any(Number), note: expect.stringContaining("position 3") });
    await request(app).delete(`/api/admin/seo-engine/competitors/${c.id}`).set(agent()).expect(403);
    await request(app).delete(`/api/admin/seo-engine/competitors/${c.id}`).set(admin()).expect(200);
    await request(app).delete(`/api/admin/seo-engine/competitors/${c.id}`).set(admin()).expect(404);
    expect(await prisma.seoCompetitorKeyword.count()).toBe(0); // their rankings went with them
  });

  it("changes the score weights and page limits, refusing nonsense", async (ctx) => {
    if (!dbReady) return ctx.skip();
    expect((await request(app).get("/api/admin/seo-engine/settings").set(admin()).expect(200)).body).toMatchObject({ dailyPageCap: 5, gates: { minListings: 3 }, weights: { demand: 30 } });
    await request(app).post("/api/admin/seo-engine/settings").set(admin()).send({ weights: { demand: 0, intent: 0, headroom: 0, competition: 0, inventory: 0, language: 0, cannibalization: 0 } }).expect(400);
    await request(app).post("/api/admin/seo-engine/settings").set(admin()).send({ dailyPageCap: -1 }).expect(400);
    await request(app).post("/api/admin/seo-engine/settings").set(admin()).send({ minListings: 0 }).expect(400);
    await request(app).post("/api/admin/seo-engine/settings").set(agent()).send({ dailyPageCap: 9 }).expect(403);
    await request(app).post("/api/admin/seo-engine/settings").set(admin()).send({ weights: { demand: 60, inventory: 5 }, dailyPageCap: 9, minListings: 4 }).expect(200);
    expect((await request(app).get("/api/admin/seo-engine/settings").set(admin())).body).toMatchObject({ dailyPageCap: 9, gates: { minListings: 4 }, weights: { demand: 60, inventory: 5, intent: 15 } });
    await runJob("matching", { manual: true });
    const kw = (await prisma.seoKeyword.findFirst({ where: { locationId: oldSlug, language: "en", gscImpressions: 120 } }))!;
    expect((kw.scoreBreakdown as any).weights).toMatchObject({ demand: 60, inventory: 5 });
  });

  it("counts inquiries by the page they began on, and separates organic search", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const touch = (channel: string, path = villasPath(oldSlug)) => ({ landingPath: path, referrerHost: channel === "organic" ? "www.google.com" : undefined, channel, lang: "en", firstTouchAt: new Date().toISOString() });
    for (const t of [touch("organic"), touch("organic"), touch("social"), touch("direct", "/guides")]) {
      await request(app).post("/api/leads").set("X-Forwarded-For", uniqueIp()).send({ visitorName: "Story Visitor", visitorPhone: "+97455500001", message: "Interested", contactMethod: "INQUIRY", touch: t }).expect(200);
    }
    const s = (await request(app).get("/api/admin/seo-engine/inquiries?days=30").set(admin()).expect(200)).body;
    const page = s.byPage.find((p: any) => p.page === villasPath(oldSlug));
    expect(page).toMatchObject({ inquiries: 3, organic: 2 });
    expect(s.byChannel.find((c: any) => c.channel === "organic").inquiries).toBeGreaterThanOrEqual(2);
    expect(s.withTouch).toBeGreaterThanOrEqual(4);
    const o = (await request(app).get("/api/admin/seo-engine/overview").set(admin())).body;
    expect(o.inquiries.organic).toBeGreaterThanOrEqual(2);
  });

  afterAll(async () => {
    story = false;
    if (!dbReady) return;
    const db = readDb();
    db.properties = db.properties.filter(p => !myIds.includes(p.id));
    db.leads = db.leads.filter(l => l.visitorPhone !== "+97455500001");
    writeDb(db);
    await flushPendingWrites();
    await loadPageBlocks();
  });
});

describe("the sitemap when the site grows", () => {
  const count = (xml: string) => (xml.match(/<url>/g) || []).length;
  afterAll(() => { delete process.env.SITEMAP_SPLIT_AT; });

  it("stays one file while it is small, and becomes an index of files by kind of page when it is large, listing the same addresses", async (ctx) => {
    if (!dbReady) return ctx.skip();
    delete process.env.SITEMAP_SPLIT_AT;
    const single = await request(app).get("/sitemap.xml").set(host).expect(200);
    expect(single.text).toContain("<urlset");
    expect(single.text).not.toContain("<sitemapindex");
    await request(app).get("/sitemap-locations-1.xml").set(host).expect(404); // no split files while it is not split

    process.env.SITEMAP_SPLIT_AT = "10";
    const index = await request(app).get("/sitemap.xml").set(host).expect(200);
    expect(index.headers["content-type"]).toMatch(/xml/);
    expect(index.text).toContain("<sitemapindex");
    const files = [...index.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname);
    expect(files.length).toBeGreaterThan(2);
    expect(files.every(f => /^\/sitemap-[a-z]+-\d+\.xml$/.test(f))).toBe(true);
    expect(files).toContain("/sitemap-guides-1.xml");
    let total = 0;
    const seen = new Set<string>();
    for (const f of files) {
      const r = await request(app).get(f).set(host).expect(200);
      expect(r.text).toContain("<urlset");
      total += count(r.text);
      for (const m of r.text.matchAll(/<loc>([^<]+)<\/loc>/g)) seen.add(m[1]);
    }
    expect(total).toBe(count(single.text)); // nothing lost, nothing listed twice
    expect(seen.size).toBe(total);
    await request(app).get("/sitemap-nonsense-1.xml").set(host).expect(404);
    await request(app).get("/sitemap-guides-99.xml").set(host).expect(404);
  });
});

describe("the address the engine checks", () => {
  it("is the canonical (www) address: a bare domain gets www, other hosts stay, and an explicit setting wins", async () => {
    const { publicOrigin } = await import("../../server-seo-engine.js");
    const keep = { app: process.env.APP_URL, pub: process.env.SEO_PUBLIC_ORIGIN };
    try {
      delete process.env.SEO_PUBLIC_ORIGIN;
      process.env.APP_URL = "https://neroufinder.com";
      expect(publicOrigin()).toBe("https://www.neroufinder.com");
      process.env.APP_URL = "https://www.neroufinder.com/";
      expect(publicOrigin()).toBe("https://www.neroufinder.com");
      process.env.APP_URL = "https://nerou-finder.onrender.com";
      expect(publicOrigin()).toBe("https://nerou-finder.onrender.com");
      process.env.APP_URL = "http://localhost:3000";
      expect(publicOrigin()).toBe("http://localhost:3000");
      process.env.SEO_PUBLIC_ORIGIN = "https://neroufinder.com";
      expect(publicOrigin()).toBe("https://neroufinder.com");
      process.env.SEO_PUBLIC_ORIGIN = "not a url";
      expect(publicOrigin()).toBe("https://www.neroufinder.com");
    } finally {
      if (keep.app === undefined) delete process.env.APP_URL; else process.env.APP_URL = keep.app;
      if (keep.pub === undefined) delete process.env.SEO_PUBLIC_ORIGIN; else process.env.SEO_PUBLIC_ORIGIN = keep.pub;
    }
  });
});
