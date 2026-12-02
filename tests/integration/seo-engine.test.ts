import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { generateKeyPairSync } from "node:crypto";
import { app } from "../../server.js";
import { initDb, prisma, readDb } from "../../server-db.js";
import { ensureJobRows, flagOn, runDueJobs, runJob, setEngineHooks, setFlag, storeGscRows } from "../../server-seo-engine.js";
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

const clean = async () => {
  await prisma.seoGscDaily.deleteMany();
  await prisma.seoJobRun.deleteMany();
  await prisma.seoLocation.deleteMany({ where: { source: { in: ["admin", "seed", "listings", "locations"] } } });
  await prisma.seoConfig.deleteMany();
  await prisma.seoJob.updateMany({ data: { lockedUntil: null, lockedBy: null, lastRunAt: null } });
};
beforeEach(async () => {
  if (!dbReady) return;
  await clean();
  for (const f of ["gsc_history_sync", "taxonomy_sync", "attribution_capture"]) await setFlag(f, false, "test");
  setEngineHooks({ host: "www.neroufinder.com", account, now: () => NOW });
  delete process.env.SEO_ENGINE;
});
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

  it("starts with every switch off, and lists the data sources honestly", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const res = await request(app).get("/api/admin/seo-engine").set(admin()).expect(200);
    expect(res.body.flags.length).toBeGreaterThan(5);
    expect(res.body.flags.every((f: any) => f.on === false)).toBe(true);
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
    const res = await inquire({ touch }).expect(200);
    expect(res.body.lead.attribution.touch).toBeUndefined();
    expect(readDb().leads.find(l => l.id === res.body.lead.id)?.attribution?.touch).toBeUndefined();
  });

  it("is stored, cleaned, when the switch is on; and a bad touch is dropped without refusing the inquiry", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await setFlag("attribution_capture", true, "test");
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
