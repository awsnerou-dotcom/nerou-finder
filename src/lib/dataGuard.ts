// The data guard: listings whose figures cannot be right, or that are likely to mislead, found from the listing itself. A price
// that is clearly wrong ("a room for sale at 1,200", "an office for 60 a month") is also kept out of the average rents and prices
// the site publishes; the listing itself is never changed or hidden. Only clear cases are named: a bargain is not an error.
// Pure functions, unit tested.

import type { Property } from "../types.js";
import { dealOf } from "./marketComparison.js";
import { areaSlug, isPublishedListing } from "./seo.js";

export type IssueCode = "SALE_PRICE_TOO_LOW" | "RENT_PRICE_TOO_LOW" | "RENT_PRICE_TOO_HIGH" | "SALE_AND_RENT" | "DUPLICATE" | "NO_PHOTOS" | "AREA_NOT_RECOGNISED";

export interface DataIssue {
  propertyId: string;
  title: string;
  agentId: string;
  price: number;
  code: IssueCode;
  /** a wrong price distorts published figures; the others are worth a look */
  severity: "price" | "check";
}

export const ISSUE_TEXT: Record<IssueCode, { en: string; ar: string }> = {
  SALE_PRICE_TOO_LOW: { en: "Marked for sale at a price that looks like a rent", ar: "معروض للبيع بسعر يبدو سعر إيجار" },
  RENT_PRICE_TOO_LOW: { en: "Rent far too low (perhaps a price per square metre)", ar: "إيجار منخفض جداً (ربما سعر المتر)" },
  RENT_PRICE_TOO_HIGH: { en: "Monthly rent far too high (perhaps a sale or a yearly figure)", ar: "إيجار شهري مرتفع جداً (ربما سعر بيع أو إيجار سنوي)" },
  SALE_AND_RENT: { en: "The headline offers both sale and rent: one price cannot be both", ar: "العنوان يعرض البيع والإيجار معاً: لا يصلح سعر واحد لهما" },
  DUPLICATE: { en: "Looks like the same listing posted twice", ar: "يبدو الإعلان نفسه منشوراً مرتين" },
  NO_PHOTOS: { en: "No photos", ar: "بلا صور" },
  AREA_NOT_RECOGNISED: { en: "The area has no English name, so it gets no area page", ar: "المنطقة بلا اسم إنجليزي فلا تظهر لها صفحة" }
};

const HOMES = new Set(["APARTMENT", "STUDIO", "ROOM", "HOTEL_APARTMENT"]);

/** A price that cannot be what it says, or null. */
export function priceProblem(p: Pick<Property, "price" | "transactionType" | "rentalPeriod" | "propertyType" | "currency">): IssueCode | null {
  if ((p.currency || "QAR") !== "QAR" || !(p.price > 0)) return null;
  const deal = dealOf(p.transactionType);
  if (deal === "SALE") return p.price < 50_000 ? "SALE_PRICE_TOO_LOW" : null;
  if (deal !== "RENT" || (p.rentalPeriod && p.rentalPeriod !== "MONTHLY")) return null;
  if (p.price < 300) return "RENT_PRICE_TOO_LOW";
  const limit = HOMES.has(p.propertyType as unknown as string) ? 100_000 : 1_000_000;
  return p.price > limit ? "RENT_PRICE_TOO_HIGH" : null;
}

const fold = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/\s+/g, " ").trim();

const offersBoth = (title: string) =>
  /for (sale|rent) ?(or|and|&|\/) ?(for )?(rent|sale)|للبيع ?(و|او|\/) ?(لل|ال)?(ا)?يجار|للايجار ?(و|او|\/) ?(لل|ال)?بيع/.test(fold(title));

export function findDataIssues(properties: Property[]): DataIssue[] {
  const live = properties.filter(isPublishedListing);
  const twins = new Map<string, number>();
  const twinKey = (p: Property) => [p.transactionType, p.propertyType, areaSlug(p.district || ""), p.price, p.area, p.bedrooms, fold(p.title || "")].join("|");
  for (const p of live) twins.set(twinKey(p), (twins.get(twinKey(p)) || 0) + 1);

  const out: DataIssue[] = [];
  for (const p of live) {
    const add = (code: IssueCode, severity: DataIssue["severity"] = "check") =>
      out.push({ propertyId: p.id, title: (p.title || "").trim() || "(untitled)", agentId: p.agentId, price: p.price, code, severity });
    const price = priceProblem(p);
    if (price) add(price, "price");
    if (offersBoth(p.title || "")) add("SALE_AND_RENT");
    if ((twins.get(twinKey(p)) || 0) > 1) add("DUPLICATE");
    if (!p.images || p.images.length === 0) add("NO_PHOTOS");
    if ((p.district || "").trim() && !areaSlug(p.district)) add("AREA_NOT_RECOGNISED");
  }
  return out.sort((a, b) => Number(b.severity === "price") - Number(a.severity === "price"));
}
