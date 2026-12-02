import { describe, it, expect } from "vitest";
import { classifyChannel, cleanTouch, parseTouch } from "../../src/lib/attribution.js";

const now = new Date("2026-12-02T10:00:00Z");

describe("where a visit began", () => {
  it("keeps the page's path only, never its query string, and the referring site's name only", () => {
    const t = parseTouch("https://www.neroufinder.com/villas-for-rent-in-al-markhiya?token=secret&name=Ali", "https://www.google.com/search?q=villas+doha", now)!;
    expect(t.landingPath).toBe("/villas-for-rent-in-al-markhiya");
    expect(t.referrerHost).toBe("www.google.com");
    expect(JSON.stringify(t)).not.toMatch(/secret|Ali|search\?q/);
    expect(t.channel).toBe("organic");
    expect(t.lang).toBe("en");
  });
  it("knows Arabic pages, direct visits, and moving inside the site", () => {
    expect(parseTouch("https://www.neroufinder.com/ar/guides", "", now)).toMatchObject({ lang: "ar", channel: "direct", referrerHost: undefined });
    expect(parseTouch("https://www.neroufinder.com/", "https://www.neroufinder.com/ar", now)!.referrerHost).toBeUndefined();
    expect(parseTouch("not a url", "", now)).toBeUndefined();
  });
  it("tells the channels apart", () => {
    const own = "www.neroufinder.com";
    expect(classifyChannel({ referrerHost: "www.bing.com", ownHost: own })).toBe("organic");
    expect(classifyChannel({ referrerHost: "www.google.com", utmMedium: "cpc", ownHost: own })).toBe("paid");
    expect(classifyChannel({ campaignId: true, ownHost: own })).toBe("paid");
    expect(classifyChannel({ referrerHost: "l.facebook.com", ownHost: own })).toBe("social");
    expect(classifyChannel({ referrerHost: "t.co", ownHost: own })).toBe("social");
    expect(classifyChannel({ utmMedium: "email", ownHost: own })).toBe("email");
    expect(classifyChannel({ referrerHost: "chatgpt.com", ownHost: own })).toBe("ai");
    expect(classifyChannel({ referrerHost: "qatarliving.com", ownHost: own })).toBe("referral");
    expect(classifyChannel({ ownHost: own })).toBe("direct");
  });
  it("reads campaign tags only when they are plain", () => {
    const t = parseTouch("https://www.neroufinder.com/?utm_source=newsletter&utm_medium=email&utm_campaign=<script>", "", now)!;
    expect(t).toMatchObject({ utmSource: "newsletter", utmMedium: "email", channel: "email" });
    expect(t.utmCampaign).toBeUndefined();
  });
});

describe("what the server accepts from a browser", () => {
  const good = { landingPath: "/guides/renting-in-qatar", referrerHost: "www.google.com", channel: "organic", lang: "ar", firstTouchAt: "2026-12-02T09:00:00Z", utmCampaign: "winter" };
  it("keeps a well-formed touch", () => {
    expect(cleanTouch(good, now)).toMatchObject({ landingPath: "/guides/renting-in-qatar", referrerHost: "www.google.com", channel: "organic", lang: "ar", utmCampaign: "winter", firstTouchAt: "2026-12-02T09:00:00.000Z" });
  });
  it("drops anything else: a full address, script text, a made-up channel, an old or future time, a missing page", () => {
    expect(cleanTouch({ ...good, landingPath: "https://evil.example/x" }, now)).toBeUndefined();
    expect(cleanTouch({ ...good, landingPath: "/a?x=1" }, now)).toBeUndefined();
    expect(cleanTouch({ ...good, landingPath: "/<script>" }, now)).toBeUndefined();
    expect(cleanTouch({ ...good, referrerHost: "https://x.com/path" }, now)!.referrerHost).toBeUndefined();
    expect(cleanTouch({ ...good, channel: "hacked" }, now)!.channel).toBe("unknown");
    expect(cleanTouch({ ...good, firstTouchAt: "2020-01-01" }, now)!.firstTouchAt).toBe(now.toISOString());
    expect(cleanTouch({ ...good, firstTouchAt: "2030-01-01" }, now)!.firstTouchAt).toBe(now.toISOString());
    expect(cleanTouch({ ...good, utmCampaign: "x".repeat(200) }, now)!.utmCampaign).toBeUndefined();
    for (const bad of [null, undefined, "x", 5, [], {}]) expect(cleanTouch(bad, now)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// The browser side: nothing is stored without the visitor's analytics consent
// ---------------------------------------------------------------------------------------------
import { afterEach, beforeEach, vi } from "vitest";
import { captureTouch, resetTouchMemory, touchPayload } from "../../src/lib/attribution.js";

describe("remembering the first page in the browser", () => {
  const store = (): Storage => { const m = new Map<string, string>(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }, clear: () => m.clear(), key: () => null, get length() { return m.size; } } as Storage; };
  let session: Storage, local: Storage;
  const visit = (href: string, referrer = "") => { vi.stubGlobal("window", { location: { href } }); vi.stubGlobal("document", { referrer }); };
  beforeEach(() => { session = store(); local = store(); resetTouchMemory(); vi.stubGlobal("sessionStorage", session); vi.stubGlobal("localStorage", local); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("stores nothing and sends nothing until the visitor accepts analytics", () => {
    visit("https://www.neroufinder.com/guides", "https://www.google.com/");
    captureTouch();
    expect(session.getItem("nfTouch")).toBeNull();
    expect(touchPayload()).toBeUndefined();
  });

  it("counts a visitor who accepts a moment after the page loaded: the first page is the one that counts", () => {
    visit("https://www.neroufinder.com/villas-for-rent-in-al-sadd?utm_source=x", "https://www.google.com/");
    captureTouch();
    local.setItem("cookie_consent_analytics", "true");
    visit("https://www.neroufinder.com/plans-pricing"); // they have moved on since
    const t = touchPayload()!;
    expect(t).toMatchObject({ landingPath: "/villas-for-rent-in-al-sadd", channel: "organic", referrerHost: "www.google.com" });
    expect(JSON.parse(session.getItem("nfTouch")!).landingPath).toBe("/villas-for-rent-in-al-sadd");
  });

  it("keeps the first page for the whole visit, and does nothing for a visitor who declined", () => {
    local.setItem("cookie_consent_analytics", "true");
    visit("https://www.neroufinder.com/guides");
    captureTouch();
    visit("https://www.neroufinder.com/ar/guides", "https://www.neroufinder.com/guides");
    captureTouch();
    expect(touchPayload()!.landingPath).toBe("/guides");
    local.setItem("cookie_consent_analytics", "false");
    expect(touchPayload()).toBeUndefined();
  });

  it("is safe where storage is blocked", () => {
    vi.stubGlobal("window", { location: { href: "https://www.neroufinder.com/" } });
    vi.stubGlobal("document", { referrer: "" });
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); } });
    expect(() => captureTouch()).not.toThrow();
    expect(touchPayload()).toBeUndefined();
  });
});
