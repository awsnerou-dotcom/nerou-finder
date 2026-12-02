import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { app, refreshSearchConsole } from "../../server.js";
import { initDb } from "../../server-db.js";
import { uniqueIp } from "../helpers.js";

let dbReady = false;
const realAppUrl = process.env.APP_URL;
beforeAll(async () => {
  process.env.APP_URL = "https://www.neroufinder.com";
  try {
    await initDb();
    dbReady = true;
  } catch (err) {
    console.warn("Skipping DB-backed integration tests - no reachable test database:", err);
  }
});

const admin = () => ({ Authorization: `Bearer ${jwt.sign({ id: "user-platform-admin", email: "admin@test.local", role: "PLATFORM_ADMIN", fullName: "Test Admin" }, process.env.JWT_SECRET!, { expiresIn: "1h" })}`, "X-Forwarded-For": uniqueIp() });
const key = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } }).privateKey;
const account = JSON.stringify({ client_email: "reader@example-project.iam.gserviceaccount.com", private_key: key });
const stateFile = path.join(os.tmpdir(), `nf-gsc-${Date.now()}.json`);
afterAll(async () => {
  // leave nothing behind that other tests' pages would link to
  if (dbReady) await request(app).post("/api/admin/search-console/boost").set(admin()).send({ on: false });
  fs.rmSync(stateFile, { force: true });
  if (realAppUrl === undefined) delete process.env.APP_URL; else process.env.APP_URL = realAppUrl;
});

type Row = { keys: string[]; clicks: number; impressions: number; position: number };
const google = (rows: Row[], fail = false) => (async (url: string, init?: RequestInit) => {
  if (fail) return new Response(JSON.stringify({ error_description: "invalid grant" }), { status: 400 });
  if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "t" }));
  if (url.endsWith("/sites")) return new Response(JSON.stringify({ siteEntry: [{ siteUrl: "sc-domain:neroufinder.com", permissionLevel: "siteRestrictedUser" }] }));
  const dims = (JSON.parse(String(init!.body)) as { dimensions: string[] }).dimensions;
  if (dims.length === 0) return new Response(JSON.stringify({ rows: [{ clicks: 0, impressions: rows.reduce((s, r) => s + r.impressions, 0), position: 9 }] }));
  return new Response(JSON.stringify({ rows: dims.length === 1 ? rows.map(r => ({ ...r, keys: [r.keys[0]] })) : rows }));
}) as unknown as typeof fetch;

describe("the Search Console connection", () => {
  it("is for platform admins only, and never sends the key", async (ctx) => {
    if (!dbReady) return ctx.skip();
    await request(app).get("/api/admin/search-console").expect(401);
    process.env.GSC_SERVICE_ACCOUNT_JSON = account;
    const res = await request(app).get("/api/admin/search-console").set(admin()).expect(200);
    delete process.env.GSC_SERVICE_ACCOUNT_JSON;
    expect(res.body).toMatchObject({ configured: true, accountEmail: "reader@example-project.iam.gserviceaccount.com" });
    expect(JSON.stringify(res.body)).not.toContain("PRIVATE KEY");
    expect((await request(app).get("/api/admin/search-console").set(admin()).expect(200)).body.configured).toBe(false);
  });

  it("does nothing without a key", async (ctx) => {
    if (!dbReady) return ctx.skip();
    expect(await refreshSearchConsole({ account: "", stateFile })).toEqual({ ok: false, error: "not configured" });
  });

  it("links more to a page Google places near page one, only in that language, until switched off", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const target = "/mortgage-calculator";
    const rows = [
      { keys: [`https://www.neroufinder.com${target}`, "mortgage qatar"], clicks: 0, impressions: 40, position: 12 },
      { keys: ["https://www.neroufinder.com/a-page-that-does-not-exist", "x"], clicks: 0, impressions: 90, position: 12 }
    ];
    expect(await refreshSearchConsole({ account, stateFile, send: google(rows) })).toEqual({ ok: true });
    await request(app).post("/api/admin/search-console/boost").set(admin()).send({ on: true }).expect(200);
    const links = async (lang: string) => (await request(app).get(`/api/seo/links?lang=${lang}`).expect(200)).body.links as { path: string }[];
    expect((await links("en"))[0].path).toBe(target);
    expect((await links("en")).some(l => l.path === "/a-page-that-does-not-exist")).toBe(false);
    expect((await links("ar")).some(l => l.path === target)).toBe(false);
    await request(app).post("/api/admin/search-console/boost").set(admin()).send({ on: false }).expect(200);
    expect((await links("en")).some(l => l.path === target)).toBe(false);
    await request(app).post("/api/admin/search-console/boost").set(admin()).send({ on: "yes" }).expect(400);
  });

  it("keeps the last results and records why when Google refuses", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const res = await refreshSearchConsole({ account, stateFile, send: google([], true) });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("invalid grant");
    const view = await request(app).get("/api/admin/search-console").set(admin()).expect(200);
    expect(view.body.summary.impressions).toBe(130);
    expect(view.body.error).toContain("invalid grant");
  });

  it("lists what people search for that the site has no homes for, and lets the owner switch the automatic pages off", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const rows = [{ keys: ["https://www.neroufinder.com/", "warehouses for sale in lusail"], clicks: 0, impressions: 25, position: 14 }];
    expect(await refreshSearchConsole({ account, stateFile, send: google(rows) })).toEqual({ ok: true });
    const view = await request(app).get("/api/admin/search-console").set(admin()).expect(200);
    const gap = (view.body.demand as { query: string; status: string; listings: number }[]).find(d => d.query === "warehouses for sale in lusail");
    // the test database may or may not hold such a listing: either way the phrase is understood and judged by the homes that exist
    expect(gap).toBeTruthy();
    expect(["no-supply", "covered"]).toContain(gap!.status);
    expect(view.body.autoPagesOff).toBeFalsy();
    await request(app).post("/api/admin/search-console/auto-pages").send({ on: false }).expect(401);
    const off = await request(app).post("/api/admin/search-console/auto-pages").set(admin()).send({ on: false }).expect(200);
    expect(off.body.autoPagesOff).toBe(true);
    await request(app).post("/api/admin/search-console/auto-pages").set(admin()).send({ on: "yes" }).expect(400);
    await request(app).post("/api/admin/search-console/auto-pages").set(admin()).send({ on: true }).expect(200);
  });
});
