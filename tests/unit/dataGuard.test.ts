import { describe, it, expect } from "vitest";
import { findDataIssues, priceProblem } from "../../src/lib/dataGuard.js";
import { buildWeeklyReport, weeklyReportDue, weeklyReportHtml } from "../../src/lib/weeklyReport.js";
import { buildPriceReports } from "../../src/lib/priceReports.js";
import type { Property } from "../../src/types.js";

let n = 0;
const home = (o: Record<string, unknown> = {}) => ({
  id: `g${++n}`, title: `Home number ${n}`, agentId: "a1", propertyType: "APARTMENT", transactionType: "FOR_RENT", price: 5000, currency: "QAR",
  area: 80, bedrooms: 2, bathrooms: 1, city: "Doha", district: "Al Sadd", images: ["x.jpg"], listingStatus: "PUBLISHED", verificationStatus: "APPROVED",
  createdDate: "2026-11-01T08:00:00Z", updatedDate: "2026-11-01T08:00:00Z", ...o
}) as unknown as Property;

describe("a price that cannot be right", () => {
  it("is named for the clear cases seen on the site", () => {
    expect(priceProblem(home({ propertyType: "ROOM", transactionType: "FOR_SALE", price: 1200 }))).toBe("SALE_PRICE_TOO_LOW");
    expect(priceProblem(home({ propertyType: "OFFICE", price: 60 }))).toBe("RENT_PRICE_TOO_LOW");
    expect(priceProblem(home({ price: 1_200_000 }))).toBe("RENT_PRICE_TOO_HIGH");
  });
  it("leaves ordinary and unusual-but-possible prices alone", () => {
    for (const o of [{ price: 800, propertyType: "ROOM" }, { price: 200_000, propertyType: "WAREHOUSE" }, { price: 120_000, rentalPeriod: "YEARLY" }, { transactionType: "FOR_SALE", price: 70_000, propertyType: "WAREHOUSE" }, { price: 0 }, { price: 100, currency: "USD" }]) {
      expect(priceProblem(home(o)), JSON.stringify(o)).toBeNull();
    }
  });
  it("does not move the published averages", () => {
    const list = [home({ price: 5000 }), home({ price: 6000 }), home({ price: 7000 }), home({ price: 60 })];
    const report = buildPriceReports(list).find(r => r.scope === "area")!;
    expect(report.count).toBe(3);
    expect(report.min).toBe(5000);
  });
});

describe("other things worth a look", () => {
  const codes = (list: Property[]) => findDataIssues(list).map(i => i.code).sort();
  it("a headline offering both sale and rent, in either language", () => {
    expect(codes([home({ title: "Factories for sale or for rent" })])).toEqual(["SALE_AND_RENT"]);
    expect(codes([home({ title: "للبيع وللايجار سكن عمال" })])).toEqual(["SALE_AND_RENT"]);
    expect(codes([home({ title: "شقة للإيجار" }), home({ title: "Villa for sale", transactionType: "FOR_SALE", price: 900000 })])).toEqual([]);
  });
  it("the same listing twice, no photos, and an area with no English name", () => {
    const a = home({ title: "Flat A" });
    expect(codes([a, home({ title: "Flat A" })])).toEqual(["DUPLICATE", "DUPLICATE"]);
    expect(codes([home({ title: "Flat B" }), home({ title: "Flat C" })])).toEqual([]);
    expect(codes([home({ images: [] })])).toEqual(["NO_PHOTOS"]);
    expect(codes([home({ district: "حي غير معروف" })])).toEqual(["AREA_NOT_RECOGNISED"]);
  });
  it("only looks at listings people can see, and puts wrong prices first", () => {
    expect(findDataIssues([home({ listingStatus: "DRAFT", price: 10 })])).toEqual([]);
    expect(findDataIssues([home({ images: [] }), home({ price: 10 })])[0].severity).toBe("price");
  });
});

describe("the weekly report", () => {
  const NOW = Date.parse("2026-11-29T06:00:00Z"); // Sunday, 9:00 in Qatar
  const lead = (createdDate: string, contactMethod: string, o: Record<string, unknown> = {}) => ({ id: createdDate + contactMethod, contactMethod, createdDate, ...o });

  it("compares the last seven whole days with the seven before, leaving out hand-entered clients and staff", () => {
    const r = buildWeeklyReport({
      properties: [
        home({ createdDate: "2026-11-25T08:00:00Z", updatedDate: "2026-11-25T08:00:00Z", viewsByDay: { "2026-11-22": 3, "2026-11-28": 4, "2026-11-29": 9, "2026-11-20": 2 } }),
        home({ createdDate: "2026-11-18T08:00:00Z", updatedDate: "2026-11-18T08:00:00Z", agentId: "a2" })
      ],
      leads: [lead("2026-11-23T08:00:00Z", "CALL"), lead("2026-11-17T08:00:00Z", "CALL"), lead("2026-11-24T08:00:00Z", "WHATSAPP"), lead("2026-11-24T09:00:00Z", "INQUIRY", { addedManually: true })] as never,
      users: [{ role: "AGENT", createdDate: "2026-11-26T08:00:00Z" }, { role: "PLATFORM_ADMIN", createdDate: "2026-11-26T08:00:00Z" }] as never
    }, NOW);
    expect([r.from, r.to]).toEqual(["2026-11-22", "2026-11-28"]);
    expect(r.views).toEqual({ now: 7, before: 2 });
    expect(r.calls).toEqual({ now: 1, before: 1 });
    expect(r.whatsapp).toEqual({ now: 1, before: 0 });
    expect(r.inquiries).toEqual({ now: 0, before: 0 });
    expect(r.signups.now).toBe(1);
    expect(r.newListings).toEqual({ now: 1, before: 1 });
    expect(r.activeAgents).toEqual({ now: 1, before: 1 });
    expect(r.topListings[0].views).toBe(7);
  });
  it("is due on Sunday from eight in the morning, once", () => {
    expect(weeklyReportDue(NOW, undefined)).toBe(true);
    expect(weeklyReportDue(NOW, "2026-11-22")).toBe(true);
    expect(weeklyReportDue(NOW, "2026-11-29")).toBe(false);
    expect(weeklyReportDue(Date.parse("2026-11-29T04:00:00Z"), undefined)).toBe(false); // 7:00
    expect(weeklyReportDue(Date.parse("2026-11-30T09:00:00Z"), undefined)).toBe(false); // Monday
  });
  it("writes an email that cannot be broken by a listing's headline", () => {
    const r = buildWeeklyReport({ properties: [home({ title: `<img src=x onerror=alert(1)>`, price: 10 })], leads: [], users: [] }, NOW);
    const html = weeklyReportHtml(r, "https://x.test");
    expect(html).not.toContain("<img");
    expect(html).toContain("تحتاج تصحيحاً (1)");
  });
});
