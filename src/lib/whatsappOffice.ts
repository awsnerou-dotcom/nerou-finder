// The pure part of what happens on WhatsApp after a listing exists: the advertiser running their listings from the chat ("my
// listings", "rented 2"), and a buyer's inquiry reaching them there.

import { foldText, stripContact } from "./listingFromText.js";
import { ListingStatus, type Property } from "../types.js";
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

/** The advertiser's listings the chat can act on: what is on the site, and what was closed lately (so a mistake can be undone). */
export function officeListings(properties: Property[], userId: string, now = Date.now()): Property[] {
  const closedLately = (p: Property) => (p.listingStatus === ListingStatus.RENTED || p.listingStatus === ListingStatus.SOLD) && now - Date.parse(p.statusChangedDate || "") < 7 * 864e5;
  return properties.filter(p => p.agentId === userId && (p.listingStatus === ListingStatus.PUBLISHED || closedLately(p)))
    .sort((a, b) => (b.createdDate || "").localeCompare(a.createdDate || ""));
}

export interface OfficeRow { title: string; price: number; live: boolean; views: number; inquiries: number }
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
  }
};
