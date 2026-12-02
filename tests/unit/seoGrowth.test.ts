import { describe, it, expect } from "vitest";
import { buildPlaceIndex, classifyKeyword, clusterKeyFor, detectLanguage, normalizeKeyword, parseClusterKey, txOfIntent } from "../../src/lib/seoKeywords.js";
import type { PlaceRow } from "../../src/lib/seoKeywords.js";
import { TYPE_GROUPS } from "../../src/lib/seo.js";
import { generateCandidates } from "../../src/lib/seoExpansion.js";
import { descendantsMap, inventorySignature, liveDistinct, matchCluster, matchProperty } from "../../src/lib/seoMatching.js";
import { DEFAULT_WEIGHTS, cleanWeights, scoreKeyword } from "../../src/lib/seoScore.js";
import { DEFAULT_GATES, decideStatus, evaluateGates, jaccard, parentSpec } from "../../src/lib/seoPages.js";
import type { PageFacts } from "../../src/lib/seoPages.js";
import { PAGE_DROP, SITE_DROP, compareWindows, dropAlert, probeAlert, sitemapAlert } from "../../src/lib/seoMonitor.js";
import { cleanDomain, computeGaps } from "../../src/lib/seoCompetitors.js";
import type { Property } from "../../src/types.js";

const places: PlaceRow[] = [
  { id: "qatar", nameEn: "Qatar", nameAr: "قطر", aliases: [] },
  { id: "lusail-city", nameEn: "Lusail City", nameAr: "لوسيل", aliases: ["Lusail", "لوسايل"] },
  { id: "fox-hills-lusail", nameEn: "Fox Hills, Lusail", nameAr: "فوكس هيلز، لوسيل", aliases: ["Fox Hills", "Foxhills"] },
  { id: "al-sadd", nameEn: "Al Sadd", nameAr: "السد", aliases: ["Alsadd"] },
  { id: "the-pearl-qatar", nameEn: "The Pearl-Qatar", nameAr: "اللؤلؤة", aliases: ["The Pearl", "Pearl Qatar"] }
];
const index = buildPlaceIndex(places);

describe("writing a search phrase one way", () => {
  it("reduces spelling, Arabic forms and digits", () => {
    expect(normalizeKeyword("  Apartments  FOR Rent!! ")).toBe("apartments for rent");
    expect(normalizeKeyword("شقة ٢ غرف")).toBe("شقه 2 غرف");
    expect(detectLanguage("شقق للايجار")).toBe("ar");
    expect(detectLanguage("villas in doha")).toBe("en");
    expect(detectLanguage("villas في الدوحة")).toBe("mixed");
  });
});

describe("reading a phrase", () => {
  it("finds the deal, kind of home, place and size in English", () => {
    const c = classifyKeyword("2 bedroom apartments for rent in Lusail", index);
    expect(c).toMatchObject({ language: "en", intent: "rent", propertyType: "apartments", locationId: "lusail-city", bedrooms: 2, extras: [] });
  });
  it("finds them in Arabic, including a different spelling of the place", () => {
    const a = classifyKeyword("شقق للايجار في لوسايل", index);
    expect(a).toMatchObject({ language: "ar", intent: "rent", propertyType: "apartments", locationId: "lusail-city" });
    const b = classifyKeyword("فيلا ثلاث غرف للبيع في السد", index);
    expect(b).toMatchObject({ intent: "buy", propertyType: "villas", locationId: "al-sadd", bedrooms: 3 });
    expect(classifyKeyword("شقة غرفتين للايجار", index).bedrooms).toBe(2);
  });
  it("makes one keyword of spellings and word orders that mean the same", () => {
    const keys = ["villas for rent in Lusail", "Lusail villa for rent", "VILLAS FOR RENT LUSAIL!", "villas for rent in lusail city"].map(t => classifyKeyword(t, index).key);
    expect(new Set(keys).size).toBe(1);
    expect(classifyKeyword("villas for sale in lusail", index).key).not.toBe(keys[0]);
  });
  it("reads investing, short stays and wishes, and keeps what it does not understand", () => {
    expect(classifyKeyword("invest in apartments pearl qatar", index)).toMatchObject({ intent: "invest", locationId: "the-pearl-qatar" });
    expect(classifyKeyword("daily rent apartments al sadd", index).intent).toBe("short_term");
    const w = classifyKeyword("luxury furnished villa with pool for rent in lusail", index);
    expect(w.modifiers.sort()).toEqual(["furnished", "luxury", "with_pool"]);
    expect(w.extras).toEqual([]);
    expect(classifyKeyword("cheap villa for rent in lusail near metro", index).modifiers).toEqual(expect.arrayContaining(["cheap", "near_metro"]));
    expect(classifyKeyword("quokka villas for rent", index).extras).toEqual(["quokka"]);
  });
  it("reads every kind of home the site has a page for, in both languages (the names the ideas use)", () => {
    for (const g of TYPE_GROUPS.filter(x => x.slug !== "rooms")) {
      expect(classifyKeyword(`${g.en.toLowerCase()} for rent in Qatar`, index).propertyType, g.en).toBe(g.slug);
      expect(classifyKeyword(`${g.ar} للايجار في قطر`, index).propertyType, g.ar).toBe(g.slug);
      expect(classifyKeyword(`${g.ar} للبيع في قطر`, index).extras, g.ar).toEqual([]);
    }
  });
  it("never treats Qatar itself as a place inside Qatar", () => {
    expect(classifyKeyword("apartments for rent in qatar", index).locationId).toBeNull();
  });
});

describe("groups of searches", () => {
  it("need a deal and a kind of home or a place, and a language the site is written in", () => {
    const c = classifyKeyword("villas for rent in al sadd", index);
    const key = clusterKeyFor(c)!;
    expect(key).toBe("rent|villas|al-sadd|-|en");
    expect(parseClusterKey(key)).toEqual({ intent: "rent", propertyType: "villas", locationId: "al-sadd", bedrooms: null, language: "en" });
    expect(clusterKeyFor(classifyKeyword("lusail", index))).toBeNull();
    expect(clusterKeyFor({ language: "mixed", intent: "rent", propertyType: "villas", locationId: null, bedrooms: null })).toBeNull();
    expect(txOfIntent("invest")).toBe("sale");
    expect(txOfIntent("short_term")).toBe("rent");
    expect(txOfIntent(null)).toBeNull();
  });
});

describe("ideas made from our own data", () => {
  const ideas = generateCandidates([
    { place: places[1], listings: 5 }, { place: places[3], listings: 0 }
  ]);
  it("are in both languages, cover places with homes fully and places without homes a little", () => {
    const text = ideas.map(i => i.text);
    expect(text).toContain("villas for rent in Lusail City");
    expect(text).toContain("فلل للايجار في لوسيل");
    expect(text).toContain("2 bedroom villa for rent in Lusail City");
    expect(text.some(t => /^luxury apartments for rent in Lusail City$/.test(t))).toBe(true);
    // a place with no homes: only the home types people ask for most, no sizes and no wishes
    expect(text).toContain("apartments for sale in Al Sadd");
    expect(text.some(t => t.includes("warehouses") && t.includes("Al Sadd"))).toBe(false);
    expect(text.some(t => /bedroom/.test(t) && t.includes("Al Sadd"))).toBe(false);
  });
  it("read back into the same group they were made for, and never repeat", () => {
    const i = ideas.find(x => x.text === "2 bedroom villa for rent in Lusail City")!;
    expect(clusterKeyFor(classifyKeyword(i.text, index))).toBe("rent|villas|lusail-city|2|en");
    expect(new Set(ideas.map(x => `${x.language}|${x.text}`)).size).toBe(ideas.length);
  });
  it("come first for places people already search for, when the list has to be cut", () => {
    const cut = generateCandidates([{ place: places[1], listings: 9 }, { place: places[3], listings: 1, demand: true }], { max: 60 }).map(i => i.text);
    expect(cut.some(t => t.includes("Al Sadd"))).toBe(true);
    const without = generateCandidates([{ place: places[1], listings: 9 }, { place: places[3], listings: 1 }], { max: 60 }).map(i => i.text);
    expect(without.some(t => t.includes("Al Sadd"))).toBe(false);
  });
  it("stop at the limit", () => {
    expect(generateCandidates([{ place: places[1], listings: 9 }], { max: 30 })).toHaveLength(30);
  });
});

const home = (over: Partial<Property> = {}): Property => ({
  id: "p1", listingStatus: "PUBLISHED", transactionType: "FOR_RENT", propertyType: "VILLA", district: "Lusail City", bedrooms: 4, price: 15000, area: 300,
  furnished: "YES", amenities: ["Private Pool"], viewType: "Sea", updatedDate: "2026-12-01", ...over
} as unknown as Property);

describe("which homes answer a search", () => {
  const areas = descendantsMap([{ id: "lusail-city", parentId: null }, { id: "fox-hills-lusail", parentId: "lusail-city" }, { id: "al-sadd", parentId: null }]);
  const cluster = { intent: "rent", propertyType: "villas", locationId: "lusail-city", bedrooms: null };
  it("needs the deal, the kind of home and the place", () => {
    expect(matchProperty(cluster, home(), areas)).toMatchObject({ score: 90 });
    expect(matchProperty(cluster, home({ transactionType: "FOR_SALE" as any }), areas)).toBeNull();
    expect(matchProperty(cluster, home({ propertyType: "APARTMENT" as any }), areas)).toBeNull();
    expect(matchProperty(cluster, home({ district: "Al Sadd" }), areas)).toBeNull();
    expect(matchProperty({ ...cluster, bedrooms: 3 }, home(), areas)).toBeNull();
    expect(matchProperty({ ...cluster, bedrooms: 4 }, home(), areas)!.reasons).toContain("4 bedrooms");
  });
  it("counts a place's inner places, a little lower", () => {
    const inner = matchProperty(cluster, home({ district: "Fox Hills" }), areas)!;
    expect(inner.reasons.join(" ")).toContain("inside lusail-city");
    expect(inner.score).toBeLessThan(matchProperty(cluster, home(), areas)!.score);
  });
  it("never counts homes that are not live, and rewards the features asked for", () => {
    expect(matchProperty(cluster, home({ listingStatus: "DRAFT" as any }), areas)).toBeNull();
    const withFeatures = matchProperty(cluster, home(), areas, ["furnished", "with_pool", "sea_view"])!;
    expect(withFeatures.score).toBe(100);
    expect(withFeatures.reasons).toEqual(expect.arrayContaining(["furnished", "with pool"]));
  });
  it("counts a home posted twice once", () => {
    const list = liveDistinct([home({ id: "a" }), home({ id: "b" }), home({ id: "c", price: 16000 })]);
    expect(list.map(p => p.id)).toEqual(["a", "c"]);
    expect(matchCluster(cluster, list, areas)).toHaveLength(2);
  });
  it("notices when the homes change", () => {
    const a = inventorySignature([home()]);
    expect(inventorySignature([home()])).toBe(a);
    expect(inventorySignature([home({ price: 16000 })])).not.toBe(a);
    expect(inventorySignature([home({ listingStatus: "DRAFT" as any })])).not.toBe(a);
  });
});

describe("the opportunity score", () => {
  const base = { intent: "rent", language: "en", gsc: { impressions: 120, position: 11 }, matches: 4, pagesForQuery: 1, competitorBestPosition: null };
  it("rewards real views, room to climb and homes to show, and says what it could not see", () => {
    const r = scoreKeyword(base);
    expect(r.score).toBeGreaterThan(70);
    expect(r.components.competition.value).toBeNull();
    expect(r.confidence).toBe(0.9);
    expect(r.components.headroom.note).toContain("page one");
  });
  it("is never high for a phrase nobody was seen searching", () => {
    const r = scoreKeyword({ ...base, gsc: null, matches: 20 });
    expect(r.score).toBeLessThanOrEqual(35);
    expect(r.cap).toMatch(/no real search data/);
    expect(r.components.demand.value).toBeNull();
  });
  it("is lower when we already rank first, or have no homes, or our own pages compete", () => {
    const top = scoreKeyword({ ...base, gsc: { impressions: 120, position: 1.4 } }).score;
    expect(top).toBeLessThan(scoreKeyword(base).score);
    expect(scoreKeyword({ ...base, matches: 0 }).score).toBeLessThan(scoreKeyword(base).score);
    expect(scoreKeyword({ ...base, pagesForQuery: 3 }).score).toBeLessThan(scoreKeyword(base).score);
  });
  it("uses the weights it is given, and falls back for a bad weight", () => {
    const heavy = scoreKeyword(base, { ...DEFAULT_WEIGHTS, inventory: 100 });
    expect(heavy.score).not.toBe(scoreKeyword(base).score);
    expect(cleanWeights({ demand: -5, intent: "x", inventory: 50 })).toEqual({ ...DEFAULT_WEIGHTS, inventory: 50 });
    expect(cleanWeights(null)).toEqual(DEFAULT_WEIGHTS);
  });
});

describe("page gates", () => {
  const page = (path: string, ids: string[], over: Partial<PageFacts> = {}): PageFacts => ({
    path, lang: "en", clusterKey: `rent|villas|${path}|-|en`, listingIds: ids, title: "Villas for Rent in Somewhere, Qatar - Verified",
    description: "Browse verified villas for rent in Somewhere, Qatar, from QAR 10,000 a month, availability confirmed before publishing.", hasPrices: true, relatedLinks: 4, ...over
  });
  it("passes a page with enough homes of its own", () => {
    const r = evaluateGates(page("/a", ["1", "2", "3", "4"]), [page("/b", ["7", "8", "9"])]);
    expect(r.pass).toBe(true);
    expect(r.quality).toBeGreaterThan(60);
  });
  it("blocks too few homes, a copy of another page, the same search twice, and thin text", () => {
    expect(evaluateGates(page("/a", ["1", "2"]), []).failures[0]).toMatchObject({ gate: "listings" });
    const copy = evaluateGates(page("/a", ["1", "2", "3", "4", "5", "6"]), [page("/b", ["1", "2", "3", "4", "5", "6", "7"])]);
    expect(copy.failures.map(f => f.gate)).toContain("similarity");
    expect(copy.similarTo).toBe("/b");
    expect(evaluateGates(page("/a", ["1", "2", "3"], { clusterKey: "same" }), [page("/b", ["4", "5", "6"], { clusterKey: "same" })]).failures.map(f => f.gate)).toContain("intent");
    expect(evaluateGates(page("/a", ["1", "2", "3"], { title: "Short", description: "x" }), []).failures.map(f => f.gate)).toContain("content");
    expect(jaccard([], [])).toBe(1);
    expect(jaccard(["a"], ["b"])).toBe(0);
  });
  const pass = evaluateGates(page("/a", ["1", "2", "3"]), []);
  const fewHomes = evaluateGates(page("/a", ["1"]), []);
  const copied = evaluateGates(page("/a", ["1", "2", "3", "4", "5", "6"]), [page("/b", ["1", "2", "3", "4", "5", "6"])]);
  const decide = (over: Partial<Parameters<typeof decideStatus>[0]>) => decideStatus({ origin: "engine", listingCount: 3, gates: pass, approvedException: false, publishedToday: 0, dailyCap: 5, wasPublished: false, ...over });
  it("keeps pages that were live before the engine, closes pages with no homes, and rations new ones", () => {
    expect(decide({ origin: "legacy", gates: fewHomes, listingCount: 1 }).status).toBe("published");
    expect(decide({ origin: "legacy", listingCount: 0 }).status).toBe("retired");
    expect(decide({}).status).toBe("published");
    expect(decide({ publishedToday: 5 })).toMatchObject({ status: "draft", reason: expect.stringMatching(/at most 5/) });
    expect(decide({ publishedToday: 5, wasPublished: true }).status).toBe("published"); // a page already live is not pulled by the daily limit
  });
  it("holds new pages that fail a gate, and switches off a live new page that starts to fail", () => {
    expect(decide({ gates: fewHomes, listingCount: 1 }).status).toBe("draft");
    expect(decide({ gates: copied }).status).toBe("review");
    expect(decide({ gates: fewHomes, listingCount: 1, wasPublished: true }).status).toBe("noindex");
    expect(decide({ gates: fewHomes, approvedException: true }).status).toBe("published");
  });
  it("sends a closed page to the same search with fewer words", () => {
    expect(parentSpec({ tx: "rent", type: "villas", area: "al-sadd", beds: 3 })).toEqual({ tx: "rent", type: "villas", area: "al-sadd" });
    expect(parentSpec({ tx: "rent", type: "villas", area: "al-sadd" })).toEqual({ tx: "rent", area: "al-sadd" });
    expect(parentSpec({ tx: "sale", area: "al-sadd" })).toEqual({ tx: "sale" });
    expect(DEFAULT_GATES.minListings).toBe(3);
  });
});

describe("monitoring", () => {
  const days = (rows: [string, number][]) => rows.map(([date, impressions]) => ({ date, impressions, clicks: Math.round(impressions / 10) }));
  const fortnight = (recent: number, prior: number) => days([
    ...Array.from({ length: 7 }, (_, i) => [`2026-11-${String(10 + i).padStart(2, "0")}`, prior / 7] as [string, number]),
    ...Array.from({ length: 7 }, (_, i) => [`2026-11-${String(17 + i).padStart(2, "0")}`, recent / 7] as [string, number])
  ]);
  it("compares a week with the week before", () => {
    const w = compareWindows(fortnight(70, 700), "2026-11-23");
    expect(w.recent.impressions).toBe(70);
    expect(w.prior.impressions).toBe(700);
  });
  it("raises an alert for a big drop, serious for a very big one, and stays quiet for small numbers or small drops", () => {
    expect(dropAlert("k", "Site", compareWindows(fortnight(350, 700), "2026-11-23"), SITE_DROP)).toMatchObject({ severity: "warning" });
    expect(dropAlert("k", "Site", compareWindows(fortnight(70, 700), "2026-11-23"), SITE_DROP)).toMatchObject({ severity: "critical", title: expect.stringContaining("90%") });
    expect(dropAlert("k", "Site", compareWindows(fortnight(600, 700), "2026-11-23"), SITE_DROP)).toBeNull();
    expect(dropAlert("k", "Site", compareWindows(fortnight(1, 40), "2026-11-23"), SITE_DROP)).toBeNull();
    expect(dropAlert("k", "Page", compareWindows(fortnight(20, 70), "2026-11-23"), PAGE_DROP)).toMatchObject({ severity: "warning" }); // 71% down: past the page limit (60%), short of serious (85%)
    expect(dropAlert("k", "Page", compareWindows(fortnight(40, 70), "2026-11-23"), PAGE_DROP)).toBeNull(); // 43% down is normal movement for one page
  });
  it("flags pages that error, are missing, or are slow, and the sitemap shrinking", () => {
    expect(probeAlert({ url: "https://x.test/", status: 200, ms: 300 })).toBeNull();
    expect(probeAlert({ url: "https://x.test/a", status: 503, ms: 300 })).toMatchObject({ severity: "critical", key: "probe:/a" });
    expect(probeAlert({ url: "https://x.test/a", status: 404, ms: 300 })).toMatchObject({ severity: "warning" });
    expect(probeAlert({ url: "https://x.test/a", status: 200, ms: 6000 })).toMatchObject({ title: expect.stringContaining("slow") });
    expect(probeAlert({ url: "https://x.test/a", status: 0, ms: 1, error: "timeout" })).toMatchObject({ severity: "critical" });
    expect(sitemapAlert(500, 200)).toMatchObject({ key: "sitemap:shrank" });
    expect(sitemapAlert(500, 480)).toBeNull();
    expect(sitemapAlert(null, 10)).toBeNull();
    expect(sitemapAlert(10, 1)).toBeNull(); // too small to mean anything
  });
});

describe("competitor gaps", () => {
  it("lists searches where a competitor is in the top 20 and we are absent or far behind, absent first", () => {
    const ours = new Map([["k-worse", { impressions: 40, position: 25 }], ["k-fine", { impressions: 40, position: 5 }], ["k-close", { impressions: 9, position: 6 }]]);
    const their = new Map([
      ["k-missing", [{ competitor: "a.com", position: 3 }, { competitor: "b.com", position: 9 }]],
      ["k-worse", [{ competitor: "a.com", position: 4 }]],
      ["k-fine", [{ competitor: "a.com", position: 2 }]],
      ["k-close", [{ competitor: "a.com", position: 4 }]],
      ["k-deep", [{ competitor: "a.com", position: 55 }]]
    ]);
    const gaps = computeGaps(ours, their);
    expect(gaps.map(g => [g.key, g.kind])).toEqual([["k-missing", "missing"], ["k-worse", "worse"]]);
    expect(gaps[0].best).toMatchObject({ competitor: "a.com", position: 3 });
  });
  it("reads a domain written any way, and refuses what is not one", () => {
    expect(cleanDomain("https://www.Example.com/page?x=1")).toBe("example.com");
    expect(cleanDomain("example.co.uk")).toBe("example.co.uk");
    for (const bad of ["", "nope", "a b.com", 5, null, "http://", "x.c"]) expect(cleanDomain(bad)).toBeNull();
  });
});
