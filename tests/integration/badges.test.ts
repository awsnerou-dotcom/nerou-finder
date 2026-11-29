import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { app } from "../../server.js";
import { initDb, readDb, writeDb } from "../../server-db.js";
import { priceBadgeSnippet, priceBadgeSvg, profileBadgeSnippet, profileBadgeSvg } from "../../src/lib/badges.js";
import { profileSlug } from "../../src/lib/profiles.js";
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

const tag = `bdg${Date.now().toString(36)}`;
const district = `Badge Quarter ${tag}`;
const get = (url: string) => request(app).get(url).set("X-Forwarded-For", uniqueIp()).buffer(true).parse((res, done) => { let s = ""; res.setEncoding("utf8"); res.on("data", c => (s += c)); res.on("end", () => done(null, s)); });

describe("the badge pictures", () => {
  it("say verified only when verified, in either language", () => {
    expect(profileBadgeSvg(true, "en")).toContain("Verified on");
    expect(profileBadgeSvg(false, "en")).not.toContain("Verified");
    expect(profileBadgeSvg(true, "ar")).toContain("موثّق على");
    expect(profileBadgeSvg(false, "ar")).not.toContain("موثّق");
  });
  it("cannot be broken by what someone typed as an area name", () => {
    const svg = priceBadgeSvg({ deal: "RENT", area: `<script>alert("x")</script>`, figure: "QAR 5,000", count: 3, updated: null }, "en");
    expect(svg).not.toContain("<script");
    expect(svg).toContain("&lt;script&gt;");
  });
  it("come as a plain linked picture; the price card's link does not ask search engines for ranking", () => {
    const profile = profileBadgeSnippet("https://x.test", "agencies", "acme-1", "ar");
    expect(profile).toBe(`<a href="https://x.test/ar/agencies/acme-1"><img src="https://x.test/badge/agencies/acme-1.svg?lang=ar" alt="Nerou Finder" width="230" height="60"></a>`);
    const price = priceBadgeSnippet("https://x.test", "SALE", "al-sadd", "/property-prices-in-al-sadd", "en");
    expect(price).toContain(`rel="nofollow"`);
    expect(price).toContain("https://x.test/badge/price/sale-al-sadd.svg");
    expect(`${profile}${price}`).not.toMatch(/<script|<iframe/);
  });
});

describe("the badge addresses", () => {
  const agentId = `agent-${tag}`;
  function seed(verified: boolean) {
    const db = readDb();
    let u = db.users.find(x => x.id === agentId);
    if (!u) {
      u = { id: agentId, email: `${agentId}@test.local`, fullName: `Badge Agent ${tag}`, phone: "", role: "AGENT", createdDate: new Date().toISOString(), emailVerified: true } as never;
      db.users.push(u!);
      for (let i = 1; i <= 3; i++) {
        db.properties.push({ id: `${tag}-${i}`, title: `Home ${i}`, agentId, propertyType: "APARTMENT", transactionType: "FOR_RENT", price: 4000 + i * 1000, currency: "QAR", area: 80, bedrooms: 2, bathrooms: 1, city: "Doha", district, images: [], listingStatus: "PUBLISHED", verificationStatus: "APPROVED", createdDate: new Date().toISOString(), updatedDate: new Date().toISOString() } as never);
      }
    }
    (u as { verificationStatus: string }).verificationStatus = verified ? "APPROVED" : "PENDING";
    writeDb(db);
    return profileSlug("agents", { id: agentId, name: `Badge Agent ${tag}` });
  }

  it("draw an agent's badge from the account as it is now", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const slug = seed(true);
    const ok = await get(`/badge/agents/${slug}.svg`).expect(200);
    expect(ok.headers["content-type"]).toContain("image/svg+xml");
    expect(ok.body).toContain("Verified on");
    seed(false);
    const after = await get(`/badge/agents/${slug}.svg`).expect(200);
    expect(after.body).not.toContain("Verified");
  });

  it("draw an area's typical rent from its live listings", async (ctx) => {
    if (!dbReady) return ctx.skip();
    seed(true);
    const slug = district.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const res = await get(`/badge/price/rent-${slug}.svg`).expect(200);
    expect(res.body).toContain("QAR 6,000 / month");
    expect(res.body).toContain("From 3 live listings");
  });

  it("answer 404 for anything that does not exist", async (ctx) => {
    if (!dbReady) return ctx.skip();
    for (const url of ["/badge/agents/nobody-000.svg", "/badge/price/rent-nowhere-at-all.svg", "/badge/price/lease-qatar.svg", "/badge/other/x.svg", "/badge/agents/x.png"]) {
      await get(url).expect(404);
    }
  });
});
