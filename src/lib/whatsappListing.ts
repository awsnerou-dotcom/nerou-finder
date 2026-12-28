// Listings sent to the platform's WhatsApp number: the pure part. Who sent it, what they asked for, what the ad says, what is still
// missing, and what to answer. Reading the ad itself is the same code as "paste your ad" (listingFromText.ts): nothing is guessed, a
// field that is not written stays empty and is asked for.

import { amenityWords } from "./amenities.js";
import { foldText, makeTitle } from "./listingFromText.js";
import type { ParsedListing } from "./listingFromText.js";
import { normalizePhoneDigits } from "./phone.js";

export type Lang = "ar" | "en";
export const langOf = (text: string): Lang => (/[؀-ۿ]/.test(text) || !/[A-Za-z]/.test(text) ? "ar" : "en");

export type Command = "publish" | "delete" | "add" | "help";
const COMMANDS: Record<Command, string[]> = {
  add: ["أضف", "اضف", "ضيف", "add"],
  publish: ["نشر", "انشر", "انشره", "انشرها", "انشر الكل", "نشر الكل", "publish", "publish all", "post"],
  delete: ["حذف", "احذف", "الغاء", "الغي", "الغ", "delete", "cancel", "remove", "undo"],
  help: ["مساعده", "مساعدة", "help", "?", "؟"]
};

/** A command is the whole message and nothing else, so an ad that mentions "publish" is not one. "حذف 2" and "حذف الكل" say which. */
export function commandOf(text: string): { cmd: Command; which?: number | "all" } | null {
  let t = foldText(text).replace(/[.!،,]+$/g, "").trim();
  let which: number | "all" | undefined;
  const tail = /^(\S+(?: publish)?)\s+(\d{1,2}|الكل|all)$/.exec(t);
  if (tail) { t = tail[1]; which = /^\d/.test(tail[2]) ? Number(tail[2]) : "all"; }
  for (const [cmd, words] of Object.entries(COMMANDS)) if (words.some(w => foldText(w) === t)) return which === undefined ? { cmd: cmd as Command } : { cmd: cmd as Command, which };
  return null;
}

/** "2: 120 متر" is about the second listing of this conversation. */
export function aboutWhich(text: string): { which?: number; rest: string } {
  const m = /^\s*(\d{1,2})\s*[:)\-.]\s+?(?=\S)/.exec(text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)));
  return m ? { which: Number(m[1]), rest: text.slice(m[0].length).trim() } : { rest: text };
}

/** A message that is just a number: the answer to the one thing that was asked. */
export function bareNumber(text: string): number | undefined {
  const t = foldText(text).replace(/,/g, "");
  const m = /^(\d+(?:\.\d+)?)\s*(k|الف)?$/.exec(t);
  return m ? Number(m[1]) * (m[2] ? 1000 : 1) : undefined;
}

/**
 * Several ads in one message: separated by a line of dashes or by blank lines, or one ad per line. A piece that is not an ad on its own
 * (a greeting, a "call me", a second paragraph of details) stays with the ad before it, so one ad is never cut into two.
 */
export function adsIn(text: string, isAd: (piece: string) => boolean): string[] {
  for (const separator of [/\n\s*[-=_*•~]{3,}\s*\n/, /\n\s*\n/, /\n/]) {
    const pieces = text.split(separator).map(x => x.trim()).filter(Boolean);
    if (pieces.filter(isAd).length < 2) continue;
    const ads: string[] = [];
    let head = "";
    for (const piece of pieces) {
      if (isAd(piece)) { ads.push(head ? `${head}\n${piece}` : piece); head = ""; }
      else if (ads.length) ads[ads.length - 1] += `\n${piece}`;
      else head = head ? `${head}\n${piece}` : piece;
    }
    return ads;
  }
  return [text];
}

export function linkCodeIn(text: string): string | null {
  const m = /nerou[\s-]*(\d{6})(?!\d)/.exec(foldText(text));
  return m ? m[1] : null;
}

export interface AccountLike { id: string; role: string; phone?: string; whatsapp?: string; applicationStatus?: string }
export const LISTING_ROLES = ["AGENT", "AGENCY_ADMIN", "DEVELOPER_ADMIN"];
export const isActiveAccount = (u: AccountLike) => !u.applicationStatus || u.applicationStatus === "ACTIVE";

/** The one account registered with this number. Two accounts with it means we cannot know which: they link with a code instead. */
export function accountForPhone<T extends AccountLike>(users: T[], phone: string): T | "none" | "many" {
  const wanted = normalizePhoneDigits(phone);
  if (!wanted) return "none";
  const found = users.filter(u => LISTING_ROLES.includes(u.role) && [u.phone, u.whatsapp].some(p => normalizePhoneDigits(p) === wanted));
  return found.length === 0 ? "none" : found.length === 1 ? found[0] : "many";
}

/** Enough to open a new listing: what it is, whether it is for rent or sale, and how much. */
export const isNewAd = (p: ParsedListing) => !!(p.transaction && p.propertyType && p.price !== undefined);

/** Something a follow-up message can add to the listing just opened. */
export const addsDetail = (p: ParsedListing) =>
  p.price !== undefined || p.areaSqm !== undefined || p.bedrooms !== undefined || p.bathrooms !== undefined || !!p.furnishing || !!p.placeName || !!p.transaction || !!p.propertyType || p.amenities.length > 0;

const NO_BEDROOMS = ["OFFICE", "RETAIL", "SHOP", "WAREHOUSE", "BUILDING", "LAND", "FARM", "STUDIO"];
export type Missing = "place" | "area" | "bedrooms" | "photos";

export interface DraftFacts { propertyType: string; transaction: "FOR_RENT" | "FOR_SALE"; price: number; area: number; bedrooms?: number; bathrooms?: number; district: string; city: string; furnishing?: ParsedListing["furnishing"]; amenities?: string[] }

export function missingFor(f: DraftFacts, photos: number): Missing[] {
  const out: Missing[] = [];
  if (!f.district) out.push("place");
  if (!(f.area > 0)) out.push("area");
  if (f.bedrooms === undefined && !NO_BEDROOMS.includes(f.propertyType)) out.push("bedrooms");
  if (photos < 1) out.push("photos");
  return out;
}

const TYPE_AR: Record<string, string> = {
  APARTMENT: "شقة", VILLA: "فيلا", TOWNHOUSE: "تاون هاوس", PENTHOUSE: "بنتهاوس", COMPOUND: "وحدة في مجمع", STUDIO: "استوديو", ROOM: "غرفة",
  OFFICE: "مكتب", RETAIL: "مساحة تجارية", SHOP: "محل", WAREHOUSE: "مستودع", BUILDING: "مبنى", LAND: "أرض", HOTEL_APARTMENT: "شقة فندقية", CHALET: "شاليه", FARM: "مزرعة", OTHER: "عقار"
};
const FURNISHING_TEXT: Record<string, [string, string]> = {
  FULLY_FURNISHED: ["furnished", "مفروش"], SEMI_FURNISHED: ["semi furnished", "نصف مفروش"], UNFURNISHED: ["unfurnished", "غير مفروش"]
};
const roomsAr = (n: number) => (n === 1 ? "غرفة نوم" : n === 2 ? "غرفتي نوم" : n <= 10 ? `${n} غرف نوم` : `${n} غرفة نوم`);
const bathsAr = (n: number) => (n === 1 ? "حمام واحد" : n === 2 ? "حمامان" : n <= 10 ? `${n} حمامات` : `${n} حمام`);

export function titlesFor(f: DraftFacts, placeAr: string): { en: string; ar: string } {
  const en = makeTitle({ transaction: f.transaction, propertyType: f.propertyType, bedrooms: f.bedrooms, placeName: f.district || f.city || undefined }, "Property");
  const beds = f.bedrooms && f.propertyType !== "STUDIO" ? ` ${roomsAr(f.bedrooms)}` : "";
  const deal = f.transaction === "FOR_RENT" ? "للإيجار" : "للبيع";
  const ar = `${TYPE_AR[f.propertyType] || "عقار"}${beds} ${deal}${placeAr ? ` في ${placeAr}` : ""}`;
  return { en, ar };
}

/** The facts in one line per language, for the language the agent did not write in. Only what was actually given. */
export function factsSummary(f: DraftFacts, placeAr: string, lang: Lang): string {
  const price = f.price.toLocaleString("en-US");
  const per = f.transaction === "FOR_RENT";
  const features = amenityWords(f.amenities || [], lang);
  if (lang === "ar") {
    const facts = [
      titlesFor(f, placeAr).ar,
      f.area > 0 ? `المساحة ${f.area} متر مربع` : "",
      f.bathrooms ? bathsAr(f.bathrooms) : "",
      f.furnishing ? FURNISHING_TEXT[f.furnishing][1] : "",
      `السعر ${price} ر.ق${per ? " شهرياً" : ""}`
    ].filter(Boolean).join("، ") + ".";
    return features.length ? `${facts}\nالمزايا: ${features.join("، ")}.` : facts;
  }
  const facts = [
    titlesFor(f, placeAr).en,
    f.area > 0 ? `${f.area} sqm` : "",
    f.bathrooms ? `${f.bathrooms} bathroom${f.bathrooms === 1 ? "" : "s"}` : "",
    f.furnishing ? FURNISHING_TEXT[f.furnishing][0] : "",
    `QAR ${price}${per ? " per month" : ""}`
  ].filter(Boolean).join(", ") + ".";
  return features.length ? `${facts}\nFeatures: ${features.join(", ")}.` : facts;
}

const MISSING_TEXT: Record<Missing, [string, string]> = {
  place: ["اسم المنطقة (مثل: في لوسيل)", "the area (e.g. in Lusail)"],
  area: ["المساحة (مثل: 120 متر)", "the size (e.g. 120 sqm)"],
  bedrooms: ["عدد غرف النوم (مثل: 2 غرف)", "bedrooms (e.g. 2 bedrooms)"],
  photos: ["صورة واحدة على الأقل", "at least one photo"]
};

export type AskFor = "transaction" | "price" | "type";
const ASK: Record<AskFor, [string, string]> = {
  transaction: ["للإيجار أم للبيع؟", "is it for rent or for sale?"],
  price: ["كم السعر؟", "what is the price?"],
  type: ["ما نوع العقار؟ (شقة، فيلا، مكتب...)", "what kind of property? (apartment, villa, office...)"]
};

export interface SummaryItem { title: string; price: number; photos: number; live: boolean; missing: Missing[]; link: string }

export const replies = {
  /** One answer for everything just sent: what is live, what is waiting, and the one thing to do next. */
  summary(lang: Lang, items: SummaryItem[], site: string, postFollows = false): string {
    const i = lang === "ar" ? 0 : 1;
    const many = items.length > 1;
    const lines = items.map((o, n) => {
      const price = o.price.toLocaleString("en-US");
      const head = `${many ? `${n + 1}) ` : ""}${o.live ? "🎉" : o.missing.length ? "⏳" : "✅"} *${o.title}*\n${lang === "ar" ? `${price} ر.ق · صور: ${o.photos}` : `QAR ${price} · photos: ${o.photos}`}`;
      if (o.live) return `${head}\n${lang === "ar" ? "منشور" : "Live"}: ${o.link}`;
      if (!o.missing.length) return `${head}\n${lang === "ar" ? "جاهز للنشر" : "Ready to publish"}`;
      return `${head}\n${lang === "ar" ? "ينقصه" : "Needs"}: ${o.missing.map(m => MISSING_TEXT[m][i]).join(lang === "ar" ? "، " : ", ")}`;
    });
    const hints: string[] = [];
    if (items.some(o => !o.live && o.missing.length)) {
      hints.push(lang === "ar" ? `أرسل الناقص هنا فقط${many ? " (للإعلان 2 اكتب مثلاً: 2: 120 متر)" : ""}.` : `Just send what is missing${many ? " (for number 2 write e.g. 2: 120 sqm)" : ""}.`);
    }
    if (items.some(o => !o.live && !o.missing.length)) hints.push(lang === "ar" ? "أرسل *نشر* لتنزيلها." : "Send *publish* to put them live.");
    if (items.some(o => o.live)) hints.push(lang === "ar" ? `للتراجع أرسل *إلغاء${many ? " 1" : ""}*.` : `To undo, send *cancel${many ? " 1" : ""}*.`);
    if (items.some(o => o.live)) hints.push(lang === "ar" ? "لإدارة عقاراتك في أي وقت أرسل *عقاراتي*." : "To manage your listings any time, send *my listings*.");
    if (items.some(o => !o.live)) hints.push(site);
    if (postFollows) hints.push(lang === "ar" ? "📣 التالي منشور جاهز: أعد توجيهه إلى حالتك أو قروباتك." : "📣 Next is a ready post: forward it to your status or groups.");
    return `${lines.join("\n\n")}\n\n${hints.join("\n")}`;
  },
  /** Ready to forward as it is, in both languages. Only facts the listing has. */
  sharePost(f: DraftFacts, placeAr: string, linkAr: string, linkEn: string): string {
    const rent = f.transaction === "FOR_RENT";
    const price = f.price.toLocaleString("en-US");
    const block = (lang: Lang) => {
      const ar = lang === "ar";
      const beds = f.bedrooms && !NO_BEDROOMS.includes(f.propertyType) ? `🛏 ${f.bedrooms}` : "";
      const features = amenityWords(f.amenities || [], lang);
      return [
        `🏠 *${titlesFor(f, placeAr)[lang]}*`,
        [f.area > 0 ? `📐 ${f.area} ${ar ? "م²" : "sqm"}` : "", beds, f.bathrooms ? `🛁 ${f.bathrooms}` : ""].filter(Boolean).join("   "),
        `💰 ${ar ? `${price} ر.ق${rent ? " شهرياً" : ""}` : `QAR ${price}${rent ? " / month" : ""}`}`,
        features.length ? `✨ ${features.join(" • ")}` : "",
        `🔗 ${ar ? linkAr : linkEn}`
      ].filter(Boolean).join("\n");
    };
    return `${block("ar")}\n\n${block("en")}`;
  },
  heard: (lang: Lang, words: string) => `🎙️ ${lang === "ar" ? "سمعت" : "I heard"}: ${words.length > 300 ? `${words.slice(0, 300)}…` : words}`,
  noVoice: (lang: Lang) => (lang === "ar" ? "لم أستطع سماع الرسالة الصوتية. اكتب الإعلان من فضلك." : "I could not listen to the voice note. Please type the ad."),
  typeToDelete: (lang: Lang) => (lang === "ar" ? "للإلغاء أو الحذف اكتب الكلمة كتابةً." : "To cancel or delete, please type the word."),
  ask: (lang: Lang, fields: AskFor[]) => (lang === "ar" ? `وصلني الإعلان. ${fields.map(f => ASK[f][0]).join(" و")}` : `Got your ad. ${fields.map(f => ASK[f][1]).join(" And ")}`),
  published: (lang: Lang, title: string, link: string) => (lang === "ar" ? `🎉 نُشر الإعلان:\n*${title}*\n${link}` : `🎉 Your listing is live:\n*${title}*\n${link}`),
  unpublished: (lang: Lang, title: string) => (lang === "ar" ? `أوقفت نشر: *${title}*\nصار مسودة في حسابك.` : `Taken off the site: *${title}*\nIt is a draft in your account now.`),
  cannotPublish: (lang: Lang, missing: Missing[]) =>
    lang === "ar" ? `لا يمكن النشر بعد. ينقصه:\n${missing.map(m => `• ${MISSING_TEXT[m][0]}`).join("\n")}` : `Cannot publish yet. Still needed:\n${missing.map(m => `• ${MISSING_TEXT[m][1]}`).join("\n")}`,
  blocked: (lang: Lang) => (lang === "ar" ? "بقي الإعلان مسودة: يجب اعتماد خطاب تفويض المكتب في حسابك قبل النشر." : "It stays a draft: your agency authorization letter must be approved before you can publish."),
  deleted: (lang: Lang) => (lang === "ar" ? "حذفت المسودة." : "The draft was deleted."),
  noDraft: (lang: Lang) => (lang === "ar" ? "لا توجد مسودة مفتوحة. أرسل نص الإعلان أولاً." : "There is no open draft. Send the ad first."),
  photosWaiting: (lang: Lang, n: number, canAdd: boolean) =>
    lang === "ar"
      ? `وصلت الصور (${n}). أرسل نص إعلانها${canAdd ? "، أو اكتب *أضف* لإضافتها للإعلان السابق" : ""}.`
      : `Got ${n} photo(s). Send their ad text${canAdd ? ", or write *add* to put them on the previous listing" : ""}.`,
  linked: (lang: Lang) => (lang === "ar" ? "✅ تم ربط رقمك بحسابك. أنا *نيرو فايندر إيجنت*، أرسل إعلانك الآن مع صوره." : "✅ Your number is linked to your account. I am *Nerou Finder Agent*: send your ad with its photos."),
  badCode: (lang: Lang) => (lang === "ar" ? "الرمز غير صحيح أو انتهت مدته. أنشئ رمزاً جديداً من حسابك." : "That code is wrong or has expired. Make a new one in your account."),
  pending: (lang: Lang) => (lang === "ar" ? "حسابك ما زال قيد المراجعة. ستستطيع إرسال الإعلانات بعد الموافقة." : "Your account is still under review. You can send ads once it is approved."),
  unknown: (lang: Lang, site: string) =>
    lang === "ar"
      ? `أنا *نيرو فايندر إيجنت*. هذا الرقم غير مرتبط بحساب في Nerou Finder. سجّل أو ادخل حسابك ثم اربط رقمك من "إضافة عقار ← واتساب":\n${site}`
      : `I am *Nerou Finder Agent*. This number is not linked to a Nerou Finder account. Sign up or sign in, then link it under "Add listing → WhatsApp":\n${site}`,
  help: (lang: Lang) =>
    lang === "ar"
      ? "👋 أنا *نيرو فايندر إيجنت*.\nأرسل الإعلان كما هو ثم صوره، وينزل في حسابك. مثال:\nشقة للإيجار في لوسيل، 2 غرف، 120 متر، مفروشة، 8000 ريال\n\nعندك أكثر من إعلان؟ أرسلها واحداً تلو الآخر، كل إعلان ثم صوره.\n\nأرسل *عقاراتي* لترى المشاهدات والطلبات، وتغيّر السعر، أو تعلّم ما تأجر وانباع."
      : "👋 I am *Nerou Finder Agent*.\nSend your ad as it is, then its photos, and it goes into your account. Example:\nApartment for rent in Lusail, 2 bedrooms, 120 sqm, furnished, QAR 8000\n\nSeveral ads? Send them one after another, each followed by its photos.\n\nSend *my listings* to see views and inquiries, change a price, or mark what was rented or sold.",
  tooMany: (lang: Lang) => (lang === "ar" ? "وصلت الحد اليومي من الإعلانات عبر واتساب. أكمل من حسابك أو غداً." : "You reached today's limit of listings by WhatsApp. Continue in your account, or tomorrow.")
};
