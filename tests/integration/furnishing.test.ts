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

const tag = `fu${Date.now().toString(36)}`;
const as = (id: string) => ({ Authorization: `Bearer ${jwt.sign({ id, email: "x@test.local", role: "AGENT", fullName: "Someone" }, process.env.JWT_SECRET!, { expiresIn: "1h" })}`, "X-Forwarded-For": uniqueIp() });
const agentId = `agent-${tag}`;
function agent() {
  const db = readDb();
  if (!db.users.some(u => u.id === agentId)) {
    db.users.push({ id: agentId, email: `${agentId}@test.local`, password: "x", fullName: agentId, phone: "+974 5000 0000", role: "AGENT", orgId: `org-${tag}`, verificationStatus: "APPROVED", createdDate: new Date().toISOString(), emailVerified: true } as never);
    writeDb(db);
  }
}
const body = (over: Record<string, unknown> = {}) => ({
  title: `Furnishing ${tag}`, propertyType: "APARTMENT", transactionType: "FOR_RENT", price: 6000, area: 90, bedrooms: 2, bathrooms: 2,
  city: "Doha", district: `Furnville ${tag}`, description: "A listing made to test the furnishing.", images: ["/assets/uploads/a.jpg"], ...over
});
const stored = (id: string) => readDb().properties.find(p => p.id === id)!;

describe("furnishing set in the listing form", () => {
  it("shows as fully furnished in the details and is found by the furnished filter", async (ctx) => {
    if (!dbReady) return ctx.skip();
    agent();
    // exactly what the form sends: the status, and no `furnished`
    const res = await request(app).post("/api/properties").set(as(agentId)).send(body({ furnishingStatus: "FULLY_FURNISHED" })).expect(200);
    const id = (res.body.property ?? res.body).id as string;
    expect(stored(id)).toMatchObject({ furnished: "YES", furnishingStatus: "FULLY_FURNISHED" });
    const found = await request(app).get(`/api/properties?district=${encodeURIComponent(`Furnville ${tag}`)}&furnished=YES&includeAllStatuses=true`).expect(200);
    expect((found.body as { id: string }[]).some(p => p.id === id)).toBe(true);
  });

  it("follows a change made when editing, and an edit that says nothing about it changes nothing", async (ctx) => {
    if (!dbReady) return ctx.skip();
    agent();
    const res = await request(app).post("/api/properties").set(as(agentId)).send(body({ furnishingStatus: "FULLY_FURNISHED", title: `Edit ${tag}` })).expect(200);
    const id = (res.body.property ?? res.body).id as string;
    await request(app).post("/api/properties").set(as(agentId)).send(body({ id, furnishingStatus: "SEMI_FURNISHED" })).expect(200);
    expect(stored(id)).toMatchObject({ furnished: "PARTLY", furnishingStatus: "SEMI_FURNISHED" });
    await request(app).post("/api/properties").set(as(agentId)).send(body({ id, price: 6500 })).expect(200);
    expect(stored(id)).toMatchObject({ furnished: "PARTLY", furnishingStatus: "SEMI_FURNISHED", price: 6500 });
    await request(app).post("/api/properties").set(as(agentId)).send(body({ id, furnishingStatus: "UNFURNISHED" })).expect(200);
    expect(stored(id)).toMatchObject({ furnished: "NO", furnishingStatus: "UNFURNISHED" });
  });

  it("is still understood from the older field alone", async (ctx) => {
    if (!dbReady) return ctx.skip();
    agent();
    const res = await request(app).post("/api/properties").set(as(agentId)).send(body({ furnished: "PARTLY", title: `Old ${tag}` })).expect(200);
    expect(stored((res.body.property ?? res.body).id)).toMatchObject({ furnished: "PARTLY", furnishingStatus: "SEMI_FURNISHED" });
  });
});
