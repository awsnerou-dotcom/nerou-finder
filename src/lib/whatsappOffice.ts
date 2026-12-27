// The pure part of what happens on WhatsApp after a listing exists: the advertiser running their listings from the chat ("my
// listings", "rented 2"), a buyer's inquiry reaching them there, and someone looking for a home asking for it in their own words.

import { foldText, stripContact } from "./listingFromText.js";
import type { ParsedListing } from "./listingFromText.js";
import { matchesWanted, type WantedCriteria } from "./wantedAlerts.js";
import { ListingStatus, TransactionType, VerificationStatus, type Property } from "../types.js";
import type { Lang } from "./whatsappListing.js";

export type OfficeCommand =
  | { cmd: "list" }
  | { cmd: "closed"; which?: number }
  | { cmd: "available"; which?: number | "all" }
  | { cmd: "price"; which: number; price: number };

const LIST = ["عقاراتي", "قائمتي", "اعلاناتي", "عروضي", "my listings", "my ads", "list"];
const CLOSED = ["تاجر", "تاجرت", "اتاجر", "اتاجرت", "مؤجر", "مؤجره", "تم التاجير", "انباع", "انباعت", "مباع", "مباعه", "تم البيع", "rented", "sold"];
const AVAILABLE = ["متاح", "متاحه", "available"];

/** Like every command, it is the whole message and nothing else, so an ad that says "متاح" is not one. */
export function officeCommand(text: string): OfficeCommand | null {
  const t = foldText(text).replace(/[.!،]+$/g, "").trim();
  const price = /^(?:ال)?(?:سعر|price) (\d{1,2}) ([\d,]+(?:\.\d+)?) ?(k|الف)?$/.exec(t);
  if (price) {
    const amount = Number(price[2].replace(/,/g, "")) * (price[3] ? 1000 : 1);
    return amount >= 100 ? { cmd: "price", which: Number(price[1]), price: amount } : null;
  }
  const tail = /^(.+?) (\d{1,2}|الكل|all)$/.exec(t);
  const word = tail ? tail[1] : t;
  const which = tail ? (/^\d/.test(tail[2]) ? Number(tail[2]) : "all" as const) : undefined;
  const is = (list: string[]) => list.some(w => foldText(w) === word);
  if (is(LIST) && which === undefined) return { cmd: "list" };
  if (is(CLOSED) && which !== "all") return { cmd: "closed", ...(which !== undefined ? { which } : {}) };
  if (is(AVAILABLE)) return { cmd: "available", ...(which !== undefined ? { which } : {}) };
  return null;
}

/** "I am looking for…", as opposed to "I have": someone who wants to let or sell their own home is not searching. */
export function isSearch(text: string): boolean {
  const t = foldText(text);
  if (!/^(?:(?:السلام عليكم|مرحبا|هلا|hi|hello)[ ,،.!]+)?(?:انا )?(?:ابحث|ادور|بدور|دور لي|محتاج|احتاج|مطلوب|ابغي|ابغا|ابي|اريد|looking for|i am looking|i'm looking|i need|i want|searching for|find me|wanted)(?![\p{L}])/u.test(t)) return false;
  return !/(?<![\p{L}])(?:اجر|ااجر|للتاجير|تاجير|عندي|لدي|ابيع|بيع شقتي|بيع فيلتي|اعرض|اعلن|انزل|نشر|rent out|to let|sell|list my|post)(?![\p{L}])/u.test(t);
}

/** What was asked for. null when it names neither a kind of home nor a place: "anything" is not a search. */
export function wantedFrom(p: ParsedListing): WantedCriteria | null {
  const c: WantedCriteria = {};
  if (p.transaction) c.transactionType = p.transaction === "FOR_RENT" ? TransactionType.FOR_RENT : TransactionType.FOR_SALE;
  if (p.propertyType) c.propertyType = p.propertyType;
  if (p.placeName && p.placeType !== "MUNICIPALITY") c.districts = [p.placeName];
  if (p.bedrooms !== undefined) c.bedrooms = p.bedrooms;
  const budget = p.monthlyRent ?? p.price;
  // a little above the budget is still worth showing
  if (budget !== undefined) c.maxPrice = Math.round(budget * 1.1);
  return c.propertyType || p.placeName ? c : null;
}

export function findHomes(properties: Property[], wanted: WantedCriteria, city?: string): Property[] {
  return properties
    .filter(p => p.verificationStatus === VerificationStatus.APPROVED && matchesWanted(p, wanted) && (!city || (p.city || "").toLowerCase() === city.toLowerCase()))
    .sort((a, b) => (b.createdDate || "").localeCompare(a.createdDate || ""));
}

/** The advertiser's listings the chat can act on: what is on the site, and what was closed lately (so a mistake can be undone). */
export function officeListings(properties: Property[], userId: string, now = Date.now()): Property[] {
  const closedLately = (p: Property) => (p.listingStatus === ListingStatus.RENTED || p.listingStatus === ListingStatus.SOLD) && now - Date.parse(p.statusChangedDate || "") < 7 * 864e5;
  return properties.filter(p => p.agentId === userId && (p.listingStatus === ListingStatus.PUBLISHED || closedLately(p)))
    .sort((a, b) => (b.createdDate || "").localeCompare(a.createdDate || ""));
}

export interface OfficeRow { title: string; price: number; live: boolean; views: number; inquiries: number }
export interface HomeHit { title: string; price: number; area: number; rent: boolean; link: string }
export interface LeadNote { title: string; name: string; phone: string; message: string; viewing?: string }

const money = (lang: Lang, n: number) => (lang === "ar" ? `${n.toLocaleString("en-US")} ر.ق` : `QAR ${n.toLocaleString("en-US")}`);
/** What a visitor typed is passed on without links, addresses or numbers: the bot must not carry anyone's advertising. */
const clean = (s: string, max: number) => stripContact(s).text.replace(/[*_~`]/g, "").slice(0, max);

export const office = {
  list(lang: Lang, rows: OfficeRow[], more: number): string {
    const ar = lang === "ar";
    if (rows.length === 0) return ar ? "لا توجد عقارات منشورة في حسابك. أرسل إعلاناً مع صوره لينزل." : "You have no live listings. Send an ad with its photos.";
    const lines = rows.map((r, i) => `${i + 1}) ${r.live ? "🟢" : "⚪"} *${r.title}*\n${money(lang, r.price)} · ${r.live ? (ar ? `مشاهدات: ${r.views} · طلبات: ${r.inquiries}` : `views: ${r.views} · inquiries: ${r.inquiries}`) : ar ? "مغلق" : "closed"}`);
    const tail = more > 0 ? (ar ? `\n\nو${more} غيرها في حسابك.` : `\n\nAnd ${more} more in your account.`) : "";
    return `${lines.join("\n\n")}${tail}\n\n${ar
      ? "*تأجرت 1* أو *انباعت 1* لإيقافه · *سعر 1 7500* لتغيير السعر · *متاح الكل* لتأكيد أنها متاحة"
      : "*rented 1* or *sold 1* takes it down · *price 1 7500* changes the price · *available all* confirms they are available"}`;
  },
  closed: (lang: Lang, title: string, rent: boolean, which: number) =>
    lang === "ar"
      ? `✅ مبروك! *${title}* صار «${rent ? "مؤجراً" : "مباعاً"}» وأُزيل من البحث.\nبالغلط؟ أرسل *متاح ${which}*.`
      : `✅ Congratulations! *${title}* is marked ${rent ? "rented" : "sold"} and is out of the search.\nBy mistake? Send *available ${which}*.`,
  available: (lang: Lang, n: number) => (lang === "ar" ? `👍 أكدت أن ${n === 1 ? "العقار متاح" : `${n} عقارات متاحة`} اليوم.` : `👍 Confirmed ${n} listing${n === 1 ? "" : "s"} as available today.`),
  priced: (lang: Lang, title: string, price: number) => (lang === "ar" ? `💰 السعر الجديد لـ *${title}*: ${money(lang, price)}` : `💰 New price for *${title}*: ${money(lang, price)}`),
  waiting: (lang: Lang, n: number) => (lang === "ar" ? `🔎 ${n === 1 ? "شخص طلب" : `${n} أشخاص طلبوا`} تنبيهاً لعقار مثل هذا، وسيصلهم.` : `🔎 ${n} ${n === 1 ? "person has" : "people have"} asked to be told about a home like this.`),
  lead(lang: Lang, lead: LeadNote): string {
    const ar = lang === "ar";
    const digits = lead.phone.replace(/\D/g, "");
    const wa = digits.length === 8 ? `974${digits}` : digits;
    return [
      ar ? "📩 *طلب جديد*" : "📩 *New inquiry*",
      clean(lead.title, 120),
      `${ar ? "الاسم" : "Name"}: ${clean(lead.name, 60) || "-"}`,
      `${ar ? "الهاتف" : "Phone"}: ${digits}`,
      lead.viewing ? `${ar ? "موعد المعاينة المطلوب" : "Viewing asked for"}: ${clean(lead.viewing, 60)}` : "",
      lead.message ? `${ar ? "الرسالة" : "Message"}: ${clean(lead.message, 300)}` : "",
      wa.length >= 8 ? `${ar ? "رد الآن" : "Reply now"}: https://wa.me/${wa}` : ""
    ].filter(Boolean).join("\n");
  },
  homes(lang: Lang, hits: HomeHit[], total: number, site: string): string {
    const ar = lang === "ar";
    if (total === 0) {
      return ar
        ? `🔎 لا يوجد ما يطابق طلبك الآن. ابحث هنا واترك تنبيهاً ليصلك عند توفره:\n${site}/ar`
        : `🔎 Nothing matches right now. Search here and leave an alert to hear when one is listed:\n${site}`;
    }
    const lines = hits.map(h => `🏠 *${h.title}*\n${money(lang, h.price)}${h.rent ? (ar ? " شهرياً" : " / month") : ""}${h.area > 0 ? ` · ${h.area} ${ar ? "م²" : "sqm"}` : ""}\n${h.link}`);
    const head = ar ? `🔎 وجدت ${total}${total > hits.length ? `، هذه أحدث ${hits.length}` : ""}:` : `🔎 Found ${total}${total > hits.length ? `, the newest ${hits.length}` : ""}:`;
    return `${head}\n\n${lines.join("\n\n")}\n\n${ar ? `المزيد: ${site}/ar` : `More: ${site}`}`;
  },
  askSearch: (lang: Lang) =>
    lang === "ar" ? "🔎 ماذا تبحث؟ اذكر نوع العقار أو المنطقة، مثل:\nأبحث عن شقة غرفتين للإيجار في لوسيل بـ 8000" : "🔎 What are you looking for? Name a kind of home or an area, e.g.\nLooking for a 2 bedroom apartment for rent in Lusail, 8000"
};
