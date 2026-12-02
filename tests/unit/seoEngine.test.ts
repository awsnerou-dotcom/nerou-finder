import { describe, it, expect } from "vitest";
import {
  BudgetGuard, FLAGS, JOBS, defaultOnOf, RateLimiter, buildTaxonomy, engineKilled, isAvailableFlag, isKnownFlag, jobDue, providerStatuses, withBackoff, COUNTRY_ID
} from "../../src/lib/seoEngine.js";
import type { LocationItem } from "../../src/types.js";

describe("the switches", () => {
  it("know their names, and only the built ones can be turned on", () => {
    expect(isKnownFlag("gsc_history_sync")).toBe(true);
    expect(isKnownFlag("made_up")).toBe(false);
    expect(isKnownFlag(undefined)).toBe(false);
    expect(isAvailableFlag("gsc_history_sync")).toBe(true);
    expect(isAvailableFlag("attribution_capture")).toBe(true);
    // the paid provider is listed but cannot be switched on: no payment is set up
    expect(isAvailableFlag("provider_dataforseo")).toBe(false);
    expect(defaultOnOf("provider_dataforseo")).toBe(false);
    // everything that is built runs by itself unless an admin turns it off
    for (const f of FLAGS.filter(x => x.available)) expect(defaultOnOf(f.name)).toBe(true);
    expect(new Set(FLAGS.map(f => f.name)).size).toBe(FLAGS.length);
  });
  it("every job answers to a switch that exists", () => {
    for (const j of JOBS) expect(isAvailableFlag(j.flag)).toBe(true);
  });
  it("can all be forced off from the server settings", () => {
    expect(engineKilled({ SEO_ENGINE: "off" })).toBe(true);
    expect(engineKilled({ SEO_ENGINE: " OFF " })).toBe(true);
    expect(engineKilled({ SEO_ENGINE: "on" })).toBe(false);
    expect(engineKilled({})).toBe(false);
  });
});

describe("when a job is due", () => {
  const job = JOBS[0];
  const now = Date.parse("2026-12-02T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000);
  it("is due when it never ran, or ran long enough ago", () => {
    expect(jobDue(job, {}, now)).toBe(true);
    expect(jobDue(job, { at: hoursAgo(1), status: "ok" }, now)).toBe(false);
    expect(jobDue(job, { at: hoursAgo(job.everyHours + 1), status: "ok" }, now)).toBe(true);
  });
  it("tries again sooner after a failure", () => {
    expect(jobDue(job, { at: hoursAgo(1), status: "failed" }, now)).toBe(false);
    expect(jobDue(job, { at: hoursAgo(job.retryHours + 0.1), status: "failed" }, now)).toBe(true);
  });
});

describe("the spending limit", () => {
  it("never passes a daily, monthly or per-run limit, and records nothing when it refuses", () => {
    let clock = new Date("2026-12-02T10:00:00Z");
    const b = new BudgetGuard({ perDay: 1, perMonth: 2.5, perRun: 0.8 }, () => clock);
    expect(b.spend(0.5)).toBe(true);
    expect(b.spend(0.5)).toBe(false); // the run would pass 0.8
    expect(b.spentThisRun).toBe(0.5);
    clock = new Date("2026-12-03T10:00:00Z"); // a new day: the daily allowance is back, the month's is not
    const c = new BudgetGuard({ perDay: 1, perMonth: 1.2 }, () => clock);
    expect(c.spend(1)).toBe(true);
    clock = new Date("2026-12-04T10:00:00Z");
    expect(c.spend(0.5)).toBe(false); // month would reach 1.5
    clock = new Date("2027-01-01T10:00:00Z"); // a new month
    expect(c.spend(0.5)).toBe(true);
  });
  it("with no limits set, allows everything", () => {
    expect(new BudgetGuard({}).spend(1e6)).toBe(true);
  });
});

describe("the rate limit", () => {
  it("lets N calls through a minute, then says how long to wait", () => {
    let t = 1_000_000;
    const r = new RateLimiter(2, () => t);
    expect(r.wait()).toBe(0);
    t += 1000;
    expect(r.wait()).toBe(0);
    t += 1000;
    expect(r.wait()).toBe(58_000);
    t += 58_000;
    expect(r.wait()).toBe(0);
  });
});

describe("retrying", () => {
  const fast = { sleep: async () => {}, baseMs: 1 };
  it("tries again with growing waits, then succeeds", async () => {
    const waits: number[] = [];
    let n = 0;
    const out = await withBackoff(async () => { if (++n < 3) throw Object.assign(new Error("busy"), { status: 429 }); return "ok"; }, { baseMs: 100, sleep: async ms => { waits.push(ms); } });
    expect(out).toBe("ok");
    expect(waits).toEqual([100, 200]);
  });
  it("gives up after the last try, and never retries a refusal", async () => {
    let n = 0;
    await expect(withBackoff(async () => { n++; throw Object.assign(new Error("down"), { status: 503 }); }, { ...fast, retries: 2 })).rejects.toThrow("down");
    expect(n).toBe(3);
    n = 0;
    await expect(withBackoff(async () => { n++; throw Object.assign(new Error("no"), { status: 403 }); }, fast)).rejects.toThrow("no");
    expect(n).toBe(1);
  });
});

describe("the data sources", () => {
  it("say plainly what is not set up, and the paid one is never connected in this phase", () => {
    const none = providerStatuses({});
    expect(none.find(p => p.id === "search_console")).toMatchObject({ configured: false, kind: "actual" });
    expect(none.find(p => p.id === "dataforseo")).toMatchObject({ configured: false, kind: "estimate" });
    // credentials present still means "not connected": nothing is called until the connection is built
    const paid = providerStatuses({ DATAFORSEO_LOGIN: "a", DATAFORSEO_PASSWORD: "b" }).find(p => p.id === "dataforseo")!;
    expect(paid.configured).toBe(false);
    expect(paid.reason).toMatch(/phase 3/);
    expect(providerStatuses({ GSC_SERVICE_ACCOUNT_JSON: "garbage" }).find(p => p.id === "search_console")).toMatchObject({ configured: false, reason: expect.stringMatching(/could not be read/) });
  });
});

describe("the places list", () => {
  const loc = (over: Partial<LocationItem>): LocationItem => ({ id: "x", name: "X", nameAr: "", type: "DISTRICT", isActive: true, ...over });
  it("starts from Qatar and the known areas, with every spelling", () => {
    const rows = buildTaxonomy([], []);
    const root = rows.find(r => r.id === COUNTRY_ID)!;
    expect(root).toMatchObject({ level: "country", parentId: null, nameAr: "قطر" });
    const lusailFox = rows.find(r => r.id === "fox-hills-lusail")!;
    expect(lusailFox.parentId).toBe(COUNTRY_ID);
    expect(lusailFox.aliases).toContain("Foxhills");
    expect(rows.find(r => r.id === "the-pearl-qatar")!.aliases).toContain("اللؤلؤة قطر");
  });
  it("adds districts from listings and from the locations table, merging spellings of one place", () => {
    const rows = buildTaxonomy([loc({ name: "Al Thumama", nameAr: "الثمامة" }), loc({ name: "Old Town", type: "AREA", isActive: false })], ["Alwaab", "AL WAAB", "Madinat Khalifa", "الوعب"]);
    expect(rows.filter(r => r.id === "al-waab")).toHaveLength(1); // one row for every spelling of Al Waab
    expect(rows.find(r => r.id === "al-waab")!.aliases).toEqual(expect.arrayContaining(["Alwaab"]));
    expect(rows.find(r => r.id === "madinat-khalifa")).toMatchObject({ level: "district", source: "listings" });
    expect(rows.find(r => r.id === "al-thumama")).toMatchObject({ nameAr: "الثمامة", source: "locations" });
    expect(rows.find(r => r.id === "old-town")).toBeUndefined(); // inactive places are skipped
    expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
  });
  it("never lists a spelling under two places", () => {
    const rows = buildTaxonomy([], ["Fox Hills", "Lusail", "Fox Hills Lusail"]);
    const owners = new Map<string, string[]>();
    for (const r of rows) for (const a of r.aliases) owners.set(a.toLowerCase(), [...(owners.get(a.toLowerCase()) || []), r.id]);
    for (const [, ids] of owners) expect(new Set(ids).size).toBe(1);
  });
});
