import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, runWantedSweep, setPushSender } from "../../server.js";
import { initDb, readDb } from "../../server-db.js";
import { uniqueIp } from "../helpers.js";

let dbReady = false;
const file = path.join(os.tmpdir(), `nf-wanted-${process.pid}-${Date.now()}.json`);
const realFile = process.env.WANTED_ALERTS_FILE;
const vapidFile = path.join(os.tmpdir(), `nf-vapid-${process.pid}-${Date.now()}.json`);
const realVapid = process.env.VAPID_KEYS_FILE;
beforeAll(async () => {
  process.env.WANTED_ALERTS_FILE = file; // never the real list
  process.env.VAPID_KEYS_FILE = vapidFile;
  try { await initDb(); dbReady = true; } catch (err) { console.warn("Skipping DB-backed integration tests - no reachable test database:", err); }
});
afterAll(() => {
  setPushSender();
  fs.rmSync(file, { force: true });
  fs.rmSync(vapidFile, { force: true });
  if (realVapid === undefined) delete process.env.VAPID_KEYS_FILE; else process.env.VAPID_KEYS_FILE = realVapid;
  if (realFile === undefined) delete process.env.WANTED_ALERTS_FILE; else process.env.WANTED_ALERTS_FILE = realFile;
});

const tag = `wa${Date.now().toString(36)}`;
const DISTRICT = `Alertville ${tag}`;
const email = `buyer-${tag}@example.com`;
const sent = (): { to: string; subject: string; html: string }[] => {
  try { return JSON.parse(fs.readFileSync(process.env.EMAILS_FILE!, "utf-8")); } catch { return []; }
};
const ask = (body: Record<string, unknown>) => request(app).post("/api/wanted-alerts").set("X-Forwarded-For", uniqueIp()).send(body);
const criteria = { transactionType: "FOR_RENT", propertyType: "VILLA", districts: [DISTRICT] };
const newVilla = (id: string) => ({
  id, agentId: "user-agent-1", title: `Alert villa ${id}`, description: "A villa used by the alert tests, with enough words to be a description.",
  propertyType: "VILLA", transactionType: "FOR_RENT", price: 21000, currency: "QAR", rentalPeriod: "MONTHLY", area: 400, sizeUnit: "SQM", city: "Doha", district: DISTRICT,
  bedrooms: 4, bathrooms: 4, furnished: "YES", listingStatus: "PUBLISHED", verificationStatus: "APPROVED", images: [], createdDate: new Date().toISOString(), updatedDate: new Date().toISOString()
});

describe("Tell me when one is listed", () => {
  it("refuses a bad address, an empty search, and a missing agreement", async (ctx) => {
    if (!dbReady) return ctx.skip();
    expect((await ask({ email: "nope", criteria, consent: true })).status).toBe(400);
    expect((await ask({ email, criteria: {}, consent: true })).status).toBe(400);
    expect((await ask({ email, criteria: { minPrice: 100 }, consent: true })).status).toBe(400);
    const noConsent = await ask({ email, criteria, consent: false });
    expect(noConsent.status).toBe(400);
    expect(noConsent.body.error).toMatch(/agree/i);
  });

  it("emails nothing until confirmed, then once when a matching home is published, and stops on request", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const db = readDb();
    const mine = () => sent().filter(m => m.to === email);

    expect((await ask({ email, criteria, consent: true, lang: "ar" })).body).toEqual({ ok: true });
    expect((await ask({ email, criteria, consent: true })).body).toEqual({ ok: true }); // same answer again, and no second email
    const confirmMail = mine().filter(m => m.subject.includes("Confirm"));
    expect(confirmMail).toHaveLength(1);
    const token = /token=([a-f0-9]{36})/.exec(confirmMail[0].html)![1];
    expect(confirmMail[0].html).toContain("/api/wanted-alerts/stop?token=" + token);

    // a first look learns what exists; a home that appears before confirmation mails no one
    runWantedSweep({ db, now: Date.now() });
    db.properties.unshift(newVilla(`v-before-${tag}`) as never);
    runWantedSweep({ db, now: Date.now() });
    expect(mine().filter(m => m.subject.includes("listed"))).toHaveLength(0);

    await request(app).get("/api/wanted-alerts/confirm?token=wrong").expect(404);
    const ok = await request(app).get(`/api/wanted-alerts/confirm?token=${token}`).expect(200);
    expect(ok.text).toContain("noindex");

    db.properties.unshift(newVilla(`v-after-${tag}`) as never);
    expect(runWantedSweep({ db, now: Date.now() })).toBe(1);
    const match = mine().filter(m => m.subject.includes("listed"));
    expect(match).toHaveLength(1);
    expect(match[0].html).toContain(`/properties/v-after-${tag}`);
    expect(match[0].html).not.toContain(`/properties/v-before-${tag}`);

    db.properties.unshift(newVilla(`v-later-${tag}`) as never);
    expect(runWantedSweep({ db, now: Date.now() })).toBe(0); // the alert ended after its one email

    await request(app).get(`/api/wanted-alerts/stop?token=${token}`).expect(200);
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).alerts.some((a: { email: string }) => a.email === email)).toBe(false);
  });

  it("limits three alerts per address", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const who = `many-${tag}@example.com`;
    for (let i = 0; i < 3; i++) expect((await ask({ email: who, criteria: { transactionType: "FOR_SALE", districts: [`Zone ${i} ${tag}`] }, consent: true })).status).toBe(200);
    const over = await ask({ email: who, criteria: { transactionType: "FOR_SALE", districts: [`Zone 9 ${tag}`] }, consent: true });
    expect(over.status).toBe(429);
  });
});

describe("Notifications on the device", () => {
  const sub = (id: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${tag}-${id}`, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } });
  const DISTRICT2 = `Pushville ${tag}`;
  const villa = (id: string) => ({ ...newVilla(id), district: DISTRICT2 });

  it("gives the app the server's public key, the same every time", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const a = await request(app).get("/api/push/public-key").expect(200);
    const b = await request(app).get("/api/push/public-key").expect(200);
    expect(a.body.key).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect(b.body.key).toBe(a.body.key);
    expect(a.headers["cache-control"]).toContain("no-store");
  });

  it("refuses a push address that is not a browser push service", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const bad = await ask({ push: { ...sub("x"), endpoint: "https://169.254.169.254/latest/meta-data" }, criteria: { transactionType: "FOR_RENT" }, consent: true });
    expect(bad.status).toBe(400);
    expect((await ask({ criteria: { transactionType: "FOR_RENT" }, consent: true })).status).toBe(400); // no way to reach the visitor
  });

  it("sends one notification to a device-only alert when a matching home is published, and forgets a device that has gone", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const db = readDb();
    const calls: { endpoint: string; title: string; body: string; url: string }[] = [];
    setPushSender(async (s, p) => { calls.push({ endpoint: s.endpoint, ...p }); });
    const c = { transactionType: "FOR_RENT", propertyType: "VILLA", districts: [DISTRICT2] };
    expect((await ask({ push: sub("one"), criteria: c, consent: true, lang: "en" })).body).toEqual({ ok: true });
    runWantedSweep({ db, now: Date.now() }); // learns what exists
    db.properties.unshift(villa(`v-push-${tag}`) as never);
    expect(runWantedSweep({ db, now: Date.now() })).toBe(1);
    await new Promise(r => setTimeout(r, 20));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ endpoint: sub("one").endpoint, title: "A property you wanted was listed", url: expect.stringContaining(`/properties/v-push-${tag}`) });
    db.properties.unshift(villa(`v-push2-${tag}`) as never);
    expect(runWantedSweep({ db, now: Date.now() })).toBe(0);

    // a device that answers "gone" is dropped from the list
    const gone = { ...sub("gone") };
    setPushSender(async () => { throw Object.assign(new Error("gone"), { statusCode: 410 }); });
    expect((await ask({ push: gone, criteria: { ...c, propertyType: "VILLA", transactionType: "FOR_SALE" }, consent: true })).body).toEqual({ ok: true });
    db.properties.unshift({ ...villa(`v-push3-${tag}`), transactionType: "FOR_SALE" } as never);
    runWantedSweep({ db, now: Date.now() });
    await new Promise(r => setTimeout(r, 20));
    const saved = JSON.parse(fs.readFileSync(file, "utf-8")).alerts as { push?: { endpoint: string } }[];
    expect(saved.some(a => a.push?.endpoint === gone.endpoint)).toBe(false);
    setPushSender();
  });
});
