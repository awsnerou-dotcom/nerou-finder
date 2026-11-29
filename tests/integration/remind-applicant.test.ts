import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "../../server.js";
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

const admin = (id = "user-platform-admin", role = "PLATFORM_ADMIN") => ({ Authorization: `Bearer ${jwt.sign({ id, email: "admin@test.local", role, fullName: "Test Admin" }, process.env.JWT_SECRET!, { expiresIn: "1h" })}`, "X-Forwarded-For": uniqueIp() });
const tag = `rem${Date.now().toString(36)}`;
function person(id: string, o: Record<string, unknown>) {
  const db = readDb();
  const full = `${id}-${tag}`;
  if (!db.users.some(u => u.id === full)) {
    db.users.push({ id: full, email: `${full}@test.local`, fullName: id, phone: "", role: "AGENT", createdDate: new Date().toISOString(), emailVerified: true, ...o } as never);
    writeDb(db);
  }
  return full;
}
const mailsTo = async (id: string) => ((await request(app).get("/api/admin/emails").set(admin()).expect(200)).body as { to: string; type: string; html: string }[]).filter(m => m.to === `${id}@test.local` && m.type === "admin_reminder");
const remind = (id: string, body: object = {}) => request(app).post(`/api/admin/users/${id}/remind`).set(admin()).send(body);

describe("reminding an applicant", () => {
  it("emails the documents still missing, and not twice in a row", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const id = person("docs", { applicationStatus: "AWAITING_DOCUMENTS" });
    const res = await remind(id).expect(200);
    expect(res.body.sentTo).toBe(`${id}@test.local`);
    const [mail] = await mailsTo(id);
    expect(mail.html).toContain("upload these documents");
    expect(mail.html).toContain("البطاقة القطرية");
    await remind(id).expect(429);
    await remind(id, { message: "Please call us" }).expect(200);
    expect(await mailsTo(id)).toHaveLength(2);
  });

  it("carries the admin's words safely, and needs words when nothing is missing", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const id = person("done", { applicationStatus: "ACTIVE", role: "BUYER" });
    await remind(id).expect(400);
    await remind(id, { message: "<img src=x onerror=1>\nhello" }).expect(200);
    const [mail] = await mailsTo(id);
    expect(mail.html).not.toContain("<img src=x");
    expect(mail.html).toContain("&lt;img src=x");
  });

  it("is only for platform admins, never aimed at one", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const id = person("guard", { applicationStatus: "AWAITING_PAYMENT" });
    await request(app).post(`/api/admin/users/${id}/remind`).send({}).expect(401);
    await request(app).post(`/api/admin/users/${id}/remind`).set(admin(id, "AGENT")).send({}).expect(403);
    const other = person("boss", { role: "PLATFORM_ADMIN" });
    await remind(other, { message: "x" }).expect(400);
    await remind(`nobody-${tag}`).expect(404);
    await remind(id).expect(200);
    expect((await mailsTo(id))[0].html).toContain("waiting for payment");
  });
});
