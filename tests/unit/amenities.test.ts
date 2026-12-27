import { describe, it, expect } from "vitest";
import { amenityLabel } from "../../src/lib/amenities.js";
import { parseListingText } from "../../src/lib/listingFromText.js";
import { factsSummary, titlesFor, type DraftFacts } from "../../src/lib/whatsappListing.js";

const features = (ad: string) => parseListingText(ad).amenities;

describe("features read from an ad", () => {
  it("finds them in Arabic and English, however they are written", () => {
    expect(features("شقة مع مسبح ونادي رياضي وموقف سيارة، بلكونة ومصعد وحراسة 24 ساعة")).toEqual(["Pool", "Gym", "Parking", "Balcony", "Elevator", "Security"]);
    expect(features("بالمسبح والنادي الرياضي، غرفة للخادمة وحديقة خاصة وإطلالة على البحر، تكييف مركزي، شامل الكهرباء")).toEqual(
      ["Pool", "Gym", "Garden", "Maids Room", "Sea View", "Central AC", "Utilities Included"]);
    expect(features("Villa with private pool, gym, covered parking, maid's room, sea view, central A/C and pets allowed")).toEqual(
      ["Pool", "Gym", "Parking", "Maids Room", "Sea View", "Central AC", "Pets Allowed"]);
  });

  it("adds nothing the home was said not to have, or that is only nearby", () => {
    expect(features("شقة بدون مسبح ولا جيم، لا يوجد مصعد، غير شامل الكهرباء، لا يسمح بالحيوانات")).toEqual([]);
    expect(features("No pool or gym, without parking, utilities not included, no pets allowed")).toEqual([]);
    expect(features("قريبة من حديقة أسباير ومقابل النادي الرياضي. Walking distance to a swimming pool, near the garden")).toEqual([]);
    expect(features("Rent 7000, security deposit one month. تأمين شهر واحد")).toEqual([]);
    // "no commission" says nothing about the pool
    expect(features("بدون عمولة ومسبح")).toEqual(["Pool"]);
  });

  it("reads the way agents really write", () => {
    expect(features("شقة في اللؤلؤة موقفين سيارة وبلكونتين ومصعدين، وغرفة خدم")).toEqual(["Parking", "Balcony", "Elevator", "Maids Room"]);
    expect(features("مسبح و جيم و حديقة اطفال العاب اطفال")).toEqual(["Pool", "Gym", "Garden", "Play Area"]);
    expect(features("2BHK+maid, pool/gym/parking, wifi included")).toEqual(["Pool", "Gym", "Parking", "Maids Room", "Internet"]);
    expect(features("Rent 9000, one month security and 2 months security, security cheque required")).toEqual([]);
    expect(features("24/7 security, lift")).toEqual(["Elevator", "Security"]);
    expect(features("وقريب من الجيم، ولا يوجد موقف")).toEqual([]);
  });

  it("shows stored names in Arabic on Arabic pages and leaves unknown ones as written", () => {
    expect(amenityLabel("Pool", true)).toBe("مسبح");
    expect(amenityLabel("Swimming Pool", true)).toBe("مسبح");
    expect(amenityLabel("Pool", false)).toBe("Pool");
    expect(amenityLabel("Rooftop cinema", true)).toBe("Rooftop cinema");
  });
});

describe("the words written for a listing", () => {
  const facts: DraftFacts = { propertyType: "APARTMENT", transaction: "FOR_RENT", price: 8000, area: 120, bedrooms: 2, bathrooms: 6, district: "Lusail", city: "", amenities: ["Pool", "Central AC"] };

  it("says the features in the other language, with correct Arabic counting", () => {
    expect(factsSummary(facts, "لوسيل", "en")).toBe("2-bedroom apartment for rent in Lusail, 120 sqm, 6 bathrooms, QAR 8,000 per month.\nFeatures: pool, central AC.");
    expect(factsSummary(facts, "لوسيل", "ar")).toBe("شقة غرفتي نوم للإيجار في لوسيل، المساحة 120 متر مربع، 6 حمامات، السعر 8,000 ر.ق شهرياً.\nالمزايا: مسبح، تكييف مركزي.");
    expect(factsSummary({ ...facts, bathrooms: 2, amenities: [] }, "لوسيل", "ar")).toContain("حمامان");
    expect(titlesFor(facts, "لوسيل").ar).toBe("شقة غرفتي نوم للإيجار في لوسيل");
    expect(parseListingText(titlesFor(facts, "لوسيل").ar).bedrooms).toBe(2);
  });

  it("keeps the sender's own punctuation, turning only the digits", () => {
    expect(parseListingText("شقة للإيجار، مفروشة، السعر ٨٬٠٠٠ ريال").description).toBe("شقة للإيجار، مفروشة، السعر 8,000 ريال");
    expect(parseListingText("شقة للإيجار، السعر 8،000 ريال").price).toBe(8000);
  });
});
