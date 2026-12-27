import { describe, it, expect } from "vitest";
import { parseListingText, type PlaceRef } from "../../src/lib/listingFromText.js";
import { checkSmart, mergeSmart, numbersIn } from "../../src/lib/smartAd.js";

const places: PlaceRef[] = [{ id: "m", name: "Al Daayen", type: "MUNICIPALITY" }, { id: "l", name: "Lusail", nameAr: "لوسيل", type: "AREA", parentId: "m" }];
const EN = "A bright two bedroom apartment in a quiet Lusail building, ready to move in with a pool.";
const AR = "شقة مشرقة من غرفتي نوم في مبنى هادئ بلوسيل، جاهزة للسكن ومعها مسبح.";
const model = (over: Record<string, unknown> = {}) => ({ source: "x", transaction: "FOR_RENT", propertyType: "APARTMENT", price: 8000, place: "Lusail", bedrooms: 2, descriptionEn: EN, descriptionAr: AR, amenities: ["Pool", "Helipad"], ...over });

describe("a model's reading is checked against what was sent", () => {
  it("works out the amounts that were said", () => {
    expect([...numbersIn("الإيجار 8 آلاف و 120 متر")]).toEqual(expect.arrayContaining([8000, 120]));
    expect(numbersIn("QAR 3.5 million").has(3_500_000)).toBe(true);
    expect(numbersIn("مليون ونص").has(1_500_000)).toBe(true);
    expect(numbersIn("8,500").has(8500)).toBe(true);
  });

  it("keeps what was said and drops what was not", () => {
    const [ad] = checkSmart({ ads: [model({ areaSqm: 140 })] }, "عندي شقه بلوسيل غرفتين للايجار ب 8 الاف")!.ads;
    expect(ad).toMatchObject({ transaction: "FOR_RENT", price: 8000, bedrooms: 2, amenities: ["Pool"], words: { en: EN, ar: AR } });
    expect(ad.areaSqm).toBeUndefined(); // 140 was never said
    // a price nobody said, and no hint whether it is rent or sale
    const [guessed] = checkSmart({ ads: [model({ price: 9500 })] }, "شقة لوسيل غرفتين")!.ads;
    expect(guessed.price).toBeUndefined();
    expect(guessed.transaction).toBeUndefined();
  });

  it("drops the sentences that add a figure or name money, and refuses the wrong language", () => {
    const sent = "Apartment for rent in Lusail, two bedroom, 8000";
    const words = (descriptionEn: string, descriptionAr = AR) => checkSmart({ ads: [model({ descriptionEn, descriptionAr })] }, sent)!.ads[0].words;
    expect(words(`${EN} Only 5 minutes from the metro.`)!.en).toBe(EN);
    expect(words(`${EN} The monthly rent is 8,000 rials.`, `${AR} الإيجار الشهري 8000 ريال.`)).toEqual({ en: EN, ar: AR });
    expect(words(AR)).toBeUndefined();
    expect(words("Rent is 8000 riyals.")).toBeUndefined();
    // rooms said as words may be written as digits
    expect(words("A 2 bedroom apartment in Lusail, ready for you.")!.en).toContain("2 bedroom");
    expect(words(`${EN} Call 55001122.`)!.en).not.toContain("55001122");
  });

  it("merges with the plain rules: checked facts win, rules fill the gaps", () => {
    const sent = "شقة قريبة من مجمع تجاري بلوسيل للايجار 8000 ريال 120 متر";
    const merged = mergeSmart(parseListingText(sent, places), checkSmart({ ads: [model({ rentPeriod: "MONTHLY" })] }, sent)!.ads[0], places);
    // the rules alone take "مجمع" (a mall nearby) for the kind of home
    expect(merged).toMatchObject({ propertyType: "APARTMENT", price: 8000, areaSqm: 120, bedrooms: 2, placeName: "Lusail", municipalityId: "m" });
    expect(merged.monthlyRent).toBeUndefined();
    const yearly = mergeSmart(parseListingText("x", places), checkSmart({ ads: [model({ price: 96000, rentPeriod: "YEARLY" })] }, "للايجار 96000 بالسنة")!.ads[0], places);
    expect(yearly.monthlyRent).toBe(8000);
  });

  it("survives nonsense", () => {
    expect(checkSmart(null, "x")).toBeNull();
    expect(checkSmart({ ads: "no" }, "hello")!.ads).toEqual([]);
    expect(checkSmart({ transcript: "", ads: [] }, undefined)).toBeNull();
  });
});
