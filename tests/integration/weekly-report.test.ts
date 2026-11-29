import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, runWeeklyOwnerReport } from "../../server.js";
import { initDb, readDb, writeDb } from "../../server-db.js";
import { uniqueIp } from "../helpers.js";

let dbReady = false;
beforeAll(async () => {
  try {
    await initDb();
    dbReady = true;
  } catch (err) {
    console.warn("Skipping DB-backed integration tests - no reachable test database:", err);
  }
});

const tag = `wk${Date.now().toString(36)}`;
const adminId = `admin-${tag}`;
const as = (id: string, role: string) => ({ Authorization: `Bearer ${jwt.sign({ id, email: "x@test.local", role, fullName: "Owner" }, process.env.JWT_SECRET!, { expiresIn: "1h" })}`, "X-Forwarded-For": uniqueIp() });
function seed() {
  const db = readDb();
  if (!db.users.some(u => u.id === adminId)) {
    db.users.push({ id: adminId, email: `${adminId}@test.local`, fullName: "Owner", phone: "", role: "PLATFORM_ADMIN", createdDate: new Date().toISOString(), emailVerified: true } as never);
    writeDb(db);
  }
}
const mails = async () => ((await request(app).get("/api/admin/emails").set(as(adminId, "PLATFORM_ADMIN")).expect(200)).body as { to: string; type: string }[]).filter(m => m.type === "weekly_report" && m.to === `${adminId}@test.local`);

describe("the owner's weekly report", () => {
  it("is for platform admins only", async (ctx) => {
    if (!dbReady) return ctx.skip();
    seed();
    await request(app).get("/api/admin/data-guard").expect(401);
    await request(app).get("/api/admin/data-guard").set(as("someone", "AGENT")).expect(403);
    await request(app).post("/api/admin/weekly-report/send").set(as(`gone-${tag}`, "PLATFORM_ADMIN")).expect(403);
    const res = await request(app).get("/api/admin/data-guard").set(as(adminId, "PLATFORM_ADMIN")).expect(200);
    expect(res.body).toHaveProperty("views.now");
    expect(Array.isArray(res.body.issues)).toBe(true);
  });

  it("goes to the admin who asks for it", async (ctx) => {
    if (!dbReady) return ctx.skip();
    seed();
    const before = (await mails()).length;
    const res = await request(app).post("/api/admin/weekly-report/send").set(as(adminId, "PLATFORM_ADMIN")).expect(200);
    expect(res.body.sentTo).toBe(`${adminId}@test.local`);
    expect((await mails()).length).toBe(before + 1);
  });

  it("is sent once on Sunday morning, and a restart does not send it again", async (ctx) => {
    if (!dbReady) return ctx.skip();
    seed();
    const stateFile = path.join(os.tmpdir(), `nf-weekly-${tag}.json`);
    const sunday = Date.parse("2026-11-29T06:00:00Z");
    expect(runWeeklyOwnerReport(Date.parse("2026-11-28T06:00:00Z"), { stateFile })).toBe(0);
    expect(runWeeklyOwnerReport(sunday, { stateFile })).toBeGreaterThan(0);
    expect(runWeeklyOwnerReport(sunday + 3600_000, { stateFile })).toBe(0);
    expect(runWeeklyOwnerReport(sunday + 7 * 864e5, { stateFile })).toBeGreaterThan(0);
    fs.rmSync(stateFile, { force: true });
  });
});
