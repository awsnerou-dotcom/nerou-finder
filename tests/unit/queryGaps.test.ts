// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { analyseDemand, areaIndex, specFromQuery } from "../../src/lib/queryGaps.js";
import { buildLandingPages, getDemandSpecs, landingPath, setDemandSpecs } from "../../src/lib/seo.js";
import type { LandingSpec } from "../../src/lib/seo.js";
import type { Property } from "../../src/types.js";

let n = 0;
const home = (o: Record<string, unknown> = {}) => ({
  id: `p${++n}`, title: "Home", propertyType: "APARTMENT", transactionType: "FOR_RENT", price: 5000, currency: "QAR", area: 80,
  bedrooms: 2, bathrooms: 1, city: "Doha", district: "Al Sadd", listingStatus: "PUBLISHED", verificationStatus: "APPROVED", ...o
}) as unknown as Property;
const row = (query: string, impressions: number, o: Record<string, number> = {}) => ({ page: "https://x/p", query, clicks: 0, impressions, position: 12, ...o });

afterEach(() => setDemandSpecs([]));

describe("which page a search phrase means", () => {
  const areas = areaIndex([home({ district: "Lusail" }), home({ district: "Al Sadd" })]);
  it("reads English phrases", () => {
    expect(specFromQuery("apartments for rent in lusail", areas)).toEqual({ tx: "rent", type: "apartments", area: "lusail" });
    expect(specFromQuery("2 bhk apartment for rent al sadd", areas)).toEqual({ tx: "rent", type: "apartments", area: "al-sadd", beds: 2 });
    expect(specFromQuery("3 bedroom villas for sale in Lusail", areas)).toEqual({ tx: "sale", type: "villas", area: "lusail", beds: 3 });
    expect(specFromQuery("villa for sale qatar", areas)).toEqual({ tx: "sale", type: "villas" });
    expect(specFromQuery("2bhk apartments for rent", areas)).toEqual({ tx: "rent", type: "apartments", beds: 2 });
  });
  it("reads Arabic phrases", () => {
    expect(specFromQuery("شقق للايجار في لوسيل", areas)).toEqual({ tx: "rent", type: "apartments", area: "lusail" });
    expect(specFromQuery("شقة للإيجار غرفتين وصالة", areas)).toEqual({ tx: "rent", type: "apartments", beds: 2 });
    expect(specFromQuery("فلل للبيع في السد", areas)).toEqual({ tx: "sale", type: "villas", area: "al-sadd" });
    expect(specFromQuery("ثلاث غرف شقق للإيجار", areas)).toEqual({ tx: "rent", type: "apartments", beds: 3 });
  });
  it("does not guess", () => {
    expect(specFromQuery("cheap furnished apartments for rent", areas)).toBeNull(); // "cheap", "furnished" are not understood
    expect(specFromQuery("apartments in lusail", areas)).toBeNull(); // rent or sale?
    expect(specFromQuery("apartments for rent or sale", areas)).toBeNull(); // both
    expect(specFromQuery("2 bedroom for rent", areas)).toBeNull(); // 2 bedroom what
    expect(specFromQuery("2 bhk offices for rent", areas)).toBeNull(); // sizes only for homes
    expect(specFromQuery("10 bhk apartments for rent", areas)).toBeNull();
    expect(specFromQuery("property finder qatar", areas)).toBeNull();
  });
});

describe("what to do about each phrase", () => {
  const stock = [
    home({ district: "Al Sadd", bedrooms: 1 }), home({ district: "Al Sadd", bedrooms: 2 }), home({ district: "Al Sadd", bedrooms: 2 }), home({ district: "Al Sadd", bedrooms: 3 }),
    home({ district: "Lusail", bedrooms: 3 }), home({ district: "Lusail", bedrooms: 4 })
  ];

  it("calls a phrase covered when its page already exists", () => {
    const { demand, publish } = analyseDemand([row("2 bhk apartments for rent in al sadd", 10)], stock);
    expect(demand[0].status).toBe("covered");
    expect(publish).toEqual([]);
  });

  it("switches on a one-home size page only when people search for it", () => {
    const wanted: LandingSpec = { tx: "rent", type: "apartments", area: "al-sadd", beds: 3 };
    expect(buildLandingPages(stock, []).some(l => l.path === landingPath(wanted))).toBe(false); // not before
    const { demand, publish } = analyseDemand([row("3 bhk apartments for rent in al sadd", 8), row("3 bedroom apartment for rent al sadd", 5)], stock);
    expect(publish).toEqual([wanted]);
    expect(demand[0]).toMatchObject({ status: "publish", impressions: 13, listings: 1, path: landingPath(wanted), query: "3 bhk apartments for rent in al sadd" });
    setDemandSpecs(publish);
    const page = buildLandingPages(stock).find(l => l.path === landingPath(wanted));
    expect(page?.listings).toHaveLength(1);
    expect(page?.indexable).toBe(true);
    setDemandSpecs([]);
    expect(buildLandingPages(stock).some(l => l.path === landingPath(wanted))).toBe(false); // gone again when the demand goes
  });

  it("makes no page without homes: lists it as demand with no supply", () => {
    const { demand, publish } = analyseDemand([row("villas for sale in al sadd", 30)], stock);
    expect(demand[0]).toMatchObject({ status: "no-supply", listings: 0 });
    expect(publish).toEqual([]);
    setDemandSpecs(publish);
    expect(buildLandingPages(stock).some(l => l.path === "/villas-for-sale-in-al-sadd")).toBe(false);
  });

  it("ignores rare phrases, unparseable ones, and obeys the limit", () => {
    expect(analyseDemand([row("2 bhk apartments for rent in al sadd", 1)], stock).demand).toEqual([]);
    expect(analyseDemand([row("best agency in doha", 99)], stock).demand).toEqual([]);
    const many = Array.from({ length: 4 }, (_, i) => home({ district: `Zone${i}`, bedrooms: 1 }));
    const big = [...many, ...many.map((h, i) => home({ district: `Zone${i}`, bedrooms: 2 }))];
    const rows = Array.from({ length: 4 }, (_, i) => row(`1 bhk apartments for rent in zone${i}`, 10 - i));
    expect(analyseDemand(rows, big, { maxPages: 2 }).publish).toHaveLength(2);
  });

  it("does not leak into other tests: the switch starts empty", () => { expect(getDemandSpecs()).toEqual([]); });
});
