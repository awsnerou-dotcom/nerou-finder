import { describe, it, expect } from "vitest";
import { KNOWN_AREAS, areaKey, tidyAreaName } from "../../src/lib/areaNames.js";
import { areaNameFor, areaSlug, bedroomPhrase, buildLandingPages, landingLabel, landingPath, landingText, parseLandingPath } from "../../src/lib/seo.js";
import { buildPriceReports } from "../../src/lib/priceReports.js";
import type { Property } from "../../src/types.js";

let n = 0;
const home = (o: Record<string, unknown> = {}) => ({
  id: `p${++n}`, title: "Home", propertyType: "APARTMENT", transactionType: "FOR_RENT", price: 5000, currency: "QAR", area: 80,
  bedrooms: 2, bathrooms: 1, city: "Doha", district: "Al Sadd", listingStatus: "PUBLISHED", verificationStatus: "APPROVED", ...o
}) as unknown as Property;

describe("one place, one page, however it is written", () => {
  it("gives every spelling, including Arabic, the same address", () => {
    for (const s of ["Birkat Al Wamer", "Birkat Al  Wamer", "Birkat Al wamer", "birkat-al-wamer"]) expect(areaSlug(s), s).toBe("birkat-al-awamer");
    for (const s of ["FOX HILLS", "FOX HILLS LUSAIL", "fox-hills"]) expect(areaSlug(s), s).toBe("fox-hills-lusail");
    expect(areaSlug("UMM GARN")).toBe("umm-qarn");
    expect(areaSlug("Duhail")).toBe("al-duhail");
    expect(areaSlug("الصخامة")).toBe("al-sakhama");
    expect(areaSlug("العزيزية")).toBe("al-aziziya");
    expect(areaSlug("ازغوى الغرافة")).toBe("izghawa");
    expect(areaSlug("الوعب")).toBe("al-waab");
    expect(areaSlug("Alwaab")).toBe("al-waab");
  });
  it("leaves different places apart, and unknown names as before", () => {
    expect(areaSlug("Porto Arabia")).toBe("porto-arabia");
    expect(areaSlug("The Pearl-Qatar")).toBe("the-pearl-qatar");
    expect(areaSlug("West Bay Lagoon")).not.toBe(areaSlug("West Bay"));
    expect(areaSlug("Al Daayen Area")).toBe("al-daayen-area");
    expect(areaSlug("Marina")).toBe("marina");
    expect(areaSlug("")).toBe("");
  });
  it("never lists one spelling under two places, and each known slug leads to itself", () => {
    const seen = new Map<string, string>();
    for (const a of KNOWN_AREAS) {
      expect(areaSlug(a.slug), a.slug).toBe(a.slug);
      for (const name of [a.en, a.ar, ...a.also]) {
        const k = areaKey(name);
        expect(seen.get(k) ?? a.slug, name).toBe(a.slug);
        seen.set(k, a.slug);
      }
    }
  });
  it("shows a proper name in both languages, and calms a name typed in capitals", () => {
    expect(areaNameFor("FOX HILLS")).toMatchObject({ en: "Fox Hills, Lusail", ar: "فوكس هيلز، لوسيل" });
    expect(areaNameFor("الصخامة")).toMatchObject({ en: "Al Sakhama", ar: "الصخامة" });
    expect(tidyAreaName("NEW   SALATA")).toBe("New Salata");
    expect(tidyAreaName("Bin Mahmoud")).toBe("Bin Mahmoud");
  });
  it("joins the split listings into one page and one price report", () => {
    const list = [home({ district: "FOX HILLS" }), home({ district: "FOX HILLS LUSAIL" }), home({ district: "Fox Hills" })];
    const pages = buildLandingPages(list).filter(l => l.spec.area && !l.spec.type && !l.spec.beds);
    expect(pages.map(l => l.path)).toEqual(["/properties-for-rent-in-fox-hills-lusail"]);
    expect(pages[0].listings).toHaveLength(3);
    expect(buildPriceReports(list).filter(r => r.scope === "area").map(r => [r.slug, r.count])).toEqual([["fox-hills-lusail", 3]]);
  });
});

describe("pages by number of bedrooms", () => {
  const list = [
    home({ bedrooms: 1 }), home({ bedrooms: 1 }), home({ bedrooms: 2 }), home({ bedrooms: 2 }), home({ bedrooms: 3 }),
    home({ bedrooms: 4, district: "الصخامة" })
  ];
  const pages = buildLandingPages(list);
  const at = (path: string) => pages.find(l => l.path === path);

  it("exist where there are at least two of a size, holding exactly that size", () => {
    const one = at("/1-bhk-apartments-for-rent-in-al-sadd")!;
    expect(one.listings.map(p => p.bedrooms)).toEqual([1, 1]);
    expect(one.indexable).toBe(true);
    expect(at("/2-bhk-apartments-for-rent-in-al-sadd")!.listings).toHaveLength(2);
    expect(at("/3-bhk-apartments-for-rent-in-al-sadd")).toBeUndefined(); // only one
  });
  it("are not made when they would only repeat the all-sizes page", () => {
    const same = buildLandingPages([home({ bedrooms: 2 }), home({ bedrooms: 2 })]);
    expect(same.some(l => l.spec.beds)).toBe(false);
    expect(same.find(l => l.path === "/apartments-for-rent-in-al-sadd")!.indexable).toBe(true);
  });
  it("leave the existing pages as the originals", () => {
    expect(at("/apartments-for-rent-in-al-sadd")!.canonicalPath).toBe("/apartments-for-rent-in-al-sadd");
  });
  it("have addresses that read back, and refuse sizes or types that have no page", () => {
    expect(parseLandingPath("/ar/2-bhk-apartments-for-rent-in-al-sadd")).toEqual({ lang: "ar", spec: { tx: "rent", type: "apartments", area: "al-sadd", beds: 2 } });
    expect(landingPath({ tx: "sale", type: "villas", beds: 4 })).toBe("/4-bhk-villas-for-sale-in-qatar");
    for (const bad of ["/9-bhk-apartments-for-rent-in-qatar", "/0-bhk-apartments-for-rent-in-qatar", "/2-bhk-shops-for-rent-in-qatar", "/2-bhk-properties-for-rent-in-qatar"]) expect(parseLandingPath(bad), bad).toBeNull();
  });
  it("say the size the way people search for it, in both languages", () => {
    expect(bedroomPhrase(1, "ar")).toBe("غرفة وصالة");
    expect(bedroomPhrase(2, "ar")).toBe("غرفتين وصالة");
    expect(bedroomPhrase(3, "ar")).toBe("3 غرف وصالة");
    const page = at("/2-bhk-apartments-for-rent-in-al-sadd")!;
    const areaName = areaNameFor("Al Sadd");
    const en = landingText(page, { lang: "en", areaName });
    expect(en.h1).toBe("2 BHK Apartments for Rent in Al Sadd, Qatar");
    expect(en.description).toContain("2 BHK apartments (2-bedroom) for rent");
    expect(en.intro).toContain("2 BHK apartments");
    expect(en.breadcrumbs.map(b => b.path)).toContain("/apartments-for-rent-in-al-sadd");
    const ar = landingText(page, { lang: "ar", areaName });
    expect(ar.h1).toBe("شقق غرفتين وصالة للإيجار في السد، قطر");
    expect(landingLabel(page, "en")).toBe("2 BHK Apartments for rent in Al Sadd");
    // a long name keeps the heading whole in the title rather than cutting the count in half
    const long = landingText(page, { lang: "en", areaName: areaNameFor("FOX HILLS") });
    expect(long.title).toBe("2 BHK Apartments for Rent in Fox Hills, Lusail, Qatar");
    expect(en.title).not.toContain("…");
  });
});
