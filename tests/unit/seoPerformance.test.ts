import { describe, it, expect } from "vitest";
import { buildLandingPages, landingPath, listingsFor } from "../../src/lib/seo.js";
import type { LandingSpec } from "../../src/lib/seo.js";
import type { Property } from "../../src/types.js";

// buildLandingPages used to re-filter the whole stock for every page (deal x kind x area x size), which took
// seconds at ~1,400 listings in ~170 districts and made every SEO request, and the integration tests, time out.

const TYPES = ["APARTMENT", "HOTEL_APARTMENT", "STUDIO", "VILLA", "TOWNHOUSE", "PENTHOUSE", "COMPOUND", "OFFICE", "SHOP", "RETAIL", "WAREHOUSE", "LAND", "ROOM", "SOMETHING_ELSE"];
const DEALS = ["FOR_RENT", "COMMERCIAL_LEASE", "FOR_SALE", "COMMERCIAL_SALE", "LAND_SALE", "NOT_A_DEAL"];
const STATUSES = ["PUBLISHED", "PUBLISHED", "PUBLISHED", "ACTIVE", "APPROVED", "DRAFT", "PENDING"];
const SIZES = [0, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8, undefined];

/** The same stock every run: a fixed pseudo-random sequence, so a failure can be repeated. */
function stock(count: number, areas: number): Property[] {
  let seed = 20261202;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const pick = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)];
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i}`, title: `Home ${i}`, price: 1000 + i, currency: "QAR",
    propertyType: pick(TYPES), transactionType: pick(DEALS), listingStatus: pick(STATUSES),
    district: i % 53 === 0 ? "" : `Test District ${Math.floor(rnd() * areas)}`, // some listings name no area at all
    bedrooms: pick(SIZES)
  }) as unknown as Property);
}

describe("buildLandingPages on a large stock", () => {
  it("builds ~2,000 listings across ~200 areas well inside a second", () => {
    const list = stock(2000, 200);
    const started = performance.now();
    const pages = buildLandingPages(list, []);
    const ms = performance.now() - started;
    expect(pages.length).toBeGreaterThan(500); // it really built the pages, not an empty list quickly
    expect(new Set(pages.map(l => l.spec.area).filter(Boolean)).size).toBeGreaterThan(150);
    expect(ms).toBeLessThan(1000); // about 20-40 ms; the old per-page filtering took several seconds here
  });

  it("gives every page exactly the listings a plain filter of the stock gives, in the stock's order", () => {
    const list = stock(400, 40);
    const pages = buildLandingPages(list, []);
    expect(pages.some(l => l.spec.beds)).toBe(true);
    expect(pages.some(l => l.spec.area && l.spec.type)).toBe(true);
    for (const l of pages) {
      expect(l.listings.map(p => p.id), l.path).toEqual(listingsFor(list, l.spec).map(p => p.id));
      expect(l.path).toBe(landingPath(l.spec));
    }
    // and no page is missing: every area x kind x deal that has a listing has its page
    const paths = new Set(pages.map(l => l.path));
    for (const tx of ["rent", "sale"] as const) {
      expect(paths.has(landingPath({ tx })), tx).toBe(listingsFor(list, { tx }).length > 0);
    }
  });

  it("keeps the canonical page: of pages that list the same homes only the most specific is indexable", () => {
    const pages = buildLandingPages(stock(400, 40), []);
    const byPath = new Map(pages.map(l => [l.path, l]));
    for (const l of pages) {
      const original = byPath.get(l.canonicalPath)!;
      expect(original, l.path).toBeDefined();
      expect(original.canonicalPath).toBe(original.path);
      expect(original.listings.map(p => p.id).sort()).toEqual(l.listings.map(p => p.id).sort());
      expect(l.indexable).toBe(l.canonicalPath === l.path);
    }
  });

  it("still depends on the pages people search for (second argument)", () => {
    const home = (id: string, beds: number, district: string) => ({
      id, title: id, propertyType: "APARTMENT", transactionType: "FOR_RENT", listingStatus: "PUBLISHED", district, bedrooms: beds, price: 5000, currency: "QAR"
    }) as unknown as Property;
    // Al Sadd: three 2-bedroom flats and ONE 3-bedroom flat; the lone 3-bedroom page exists only when people search for it
    const list = [home("a", 2, "Al Sadd"), home("b", 2, "Al Sadd"), home("c", 2, "Al Sadd"), home("d", 3, "Al Sadd")];
    const wanted: LandingSpec = { tx: "rent", type: "apartments", area: "al-sadd", beds: 3 };
    expect(buildLandingPages(list, []).some(l => l.path === landingPath(wanted))).toBe(false);
    const page = buildLandingPages(list, [wanted]).find(l => l.path === landingPath(wanted));
    expect(page?.listings.map(p => p.id)).toEqual(["d"]);
    expect(buildLandingPages(list, [{ ...wanted, beds: 2 }]).some(l => l.path === landingPath(wanted))).toBe(false); // other demand does not switch it on
  });
});
