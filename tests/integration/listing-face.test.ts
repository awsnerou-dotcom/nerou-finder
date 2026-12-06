import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { app } from "../../server.js";
import { initDb, readDb, writeDb } from "../../server-db.js";
import { uniqueEmail, uniqueIp, signupAndVerify } from "../helpers.js";

let dbReady = false;
beforeAll(async () => {
  try { await initDb(); dbReady = true; } catch (err) { console.warn("Skipping DB-backed integration tests - no reachable test database:", err); }
});

const STOCK_ADMIN = "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=200&h=200&q=80";
const LOGO = "/uploads/real-company-logo.png";
let seq = 0;

async function newAgencyAdmin(label: string) {
  const res = await signupAndVerify(app, uniqueIp(), {
    email: uniqueEmail(label), password: "correct-horse-battery-staple", fullName: `Face ${label}`, phone: "+974 5555 9801",
    role: "AGENCY_ADMIN", orgName: `Face Agency ${label}`
  });
  return { id: res.body.user.id as string, orgId: res.body.user.orgId as string };
}
function listingOf(agentId: string, orgId: string): string {
  const db = readDb();
  const id = `prop-face-${Date.now()}-${seq++}`;
  db.properties.unshift({ id, agentId, orgId, title: "Face listing", images: [], listingStatus: "PUBLISHED" } as any);
  writeDb(db);
  return id;
}

describe("the picture on a company admin's listing", () => {
  it("a new company and admin get no stand-in pictures", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const a = await newAgencyAdmin("fresh");
    const db = readDb();
    expect(db.users.find(u => u.id === a.id)!.avatarUrl || "").toBe("");
    expect(db.organizations.find(o => o.id === a.orgId)!.logoUrl || "").toBe("");
    const res = await request(app).get(`/api/properties/${listingOf(a.id, a.orgId)}/agent-info`);
    expect(res.body.agentPhotoUrl).toBeNull();
  });

  it("shows the company logo, not the admin's old stand-in picture, once the company sets its logo (the reported bug)", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const a = await newAgencyAdmin("logo");
    const db = readDb();
    db.users.find(u => u.id === a.id)!.avatarUrl = STOCK_ADMIN; // what every admin created before the fix still has
    db.organizations.find(o => o.id === a.orgId)!.logoUrl = LOGO;
    writeDb(db);
    const res = await request(app).get(`/api/properties/${listingOf(a.id, a.orgId)}/agent-info`);
    expect(res.body.agentPhotoUrl).toBe(LOGO);
  });
});
