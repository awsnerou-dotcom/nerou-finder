// Keywords for the growth engine, pure parts: one way of writing a search phrase so spellings and word order do not make two of it, and
// the reading of a phrase into what it asks for (language, place, kind of home, deal, size, wishes). See docs/seo-engine-phase0.md.
import { areaKey } from "./areaNames.js";
import { AR_NUMBERS, BED_WORDS, FILLER, RENT, SALE, TYPE_WORDS } from "./queryGaps.js";

export type Intent = "buy" | "rent" | "sell" | "invest" | "short_term" | "long_term";
export const INTENTS: Intent[] = ["buy", "rent", "sell", "invest", "short_term", "long_term"];

/** The deal a page answers: investing and selling look at homes for sale, short and long stays at homes for rent. */
export const txOfIntent = (i: string | null | undefined): "rent" | "sale" | null =>
  i === "rent" || i === "short_term" || i === "long_term" ? "rent" : i === "buy" || i === "invest" || i === "sell" ? "sale" : null;

/** Arabic digits to plain digits, then the shared spelling reduction (case, spacing, alef/ya/ta marbuta, diacritics). */
export function normalizeKeyword(s: string): string {
  const digits = s.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0));
  return areaKey(digits);
}

export function detectLanguage(s: string): "ar" | "en" | "mixed" {
  const ar = (s.match(/[؀-ۿ]/g) || []).length;
  const en = (s.match(/[A-Za-z]/g) || []).length;
  if (ar && !en) return "ar";
  if (en && !ar) return "en";
  return ar >= en ? (ar ? "mixed" : "en") : "mixed";
}

/** What a place is called: every spelling of it maps to the place's id. Longest names are tried first. */
export interface PlaceRow { id: string; nameEn: string; nameAr: string; aliases: string[] }
export interface PlaceIndex { byPhrase: Map<string, string>; maxWords: number }

export function buildPlaceIndex(rows: PlaceRow[]): PlaceIndex {
  const byPhrase = new Map<string, string>();
  let maxWords = 1;
  for (const r of rows) {
    if (r.id === "qatar") continue; // "Qatar" is in every phrase: it names no part of it
    for (const n of [r.id.replace(/-/g, " "), r.nameEn, r.nameAr, ...r.aliases]) {
      const k = normalizeKeyword(n);
      if (!k) continue;
      if (!byPhrase.has(k)) byPhrase.set(k, r.id);
      maxWords = Math.max(maxWords, k.split(" ").length);
    }
  }
  return { byPhrase, maxWords: Math.min(maxWords, 5) };
}

/** Wishes people add to a search. Two-word wishes are listed before one-word ones so they are read first. */
const MODIFIERS: { id: string; words: string[][] }[] = [
  { id: "sea_view", words: [["sea", "view"], ["ocean", "view"], ["اطلاله", "بحريه"], ["اطلاله", "علي", "البحر"], ["اطلاله", "علي", "الماء"]] },
  { id: "near_metro", words: [["near", "metro"], ["close", "metro"], ["metro"], ["قريب", "المترو"], ["قريبه", "المترو"], ["المترو"]] },
  { id: "off_plan", words: [["off", "plan"], ["offplan"], ["علي", "الخارطه"], ["قيد", "الانشاء"]] },
  { id: "with_pool", words: [["with", "pool"], ["swimming", "pool"], ["pool"], ["مسبح"], ["بمسبح"]] },
  { id: "unfurnished", words: [["unfurnished"], ["semi", "furnished"], ["غير", "مفروش"], ["بدون", "اثاث"]] },
  { id: "furnished", words: [["furnished"], ["مفروش"], ["مفروشه"], ["مؤثث"], ["موثث"]] },
  { id: "luxury", words: [["luxury"], ["luxurious"], ["high", "end"], ["premium"], ["فاخر"], ["فاخره"], ["راقي"], ["راقيه"]] },
  { id: "freehold", words: [["freehold"], ["تملك", "حر"], ["تمليك", "للاجانب"], ["ملكيه", "حره"]] },
  { id: "family", words: [["family"], ["families"], ["عائلات"], ["عائلي"], ["عائليه"], ["للعائلات"]] },
  { id: "cheap", words: [["cheap"], ["affordable"], ["low", "price"], ["budget"], ["رخيص"], ["رخيصه"], ["اقتصادي"]] },
  { id: "new", words: [["brand", "new"], ["new"], ["جديد"], ["جديده"]] },
  { id: "balcony", words: [["balcony"], ["بلكونه"], ["شرفه"]] }
];

const INVEST = new Set(["invest", "investment", "investing", "roi", "yield", "استثمار", "استثماري", "استثماريه", "للاستثمار"]);
const SHORT = new Set(["daily", "short", "holiday", "weekly", "يومي", "يوميا", "اسبوعي", "قصير", "قصيره"]);
const LONG = new Set(["yearly", "annual", "long", "سنوي", "سنويه", "طويل", "طويله"]);
const SELL = new Set(["sell", "selling", "valuation", "appraisal", "تقييم", "تقدير"]);

export interface Classified {
  language: "ar" | "en" | "mixed";
  /** the one way of writing it that dedupe uses */
  key: string;
  locationId: string | null;
  propertyType: string | null; // TypeGroup.slug
  intent: Intent | null;
  bedrooms: number | null;
  modifiers: string[];
  /** words that are none of the above: a phrase with none left is fully understood */
  extras: string[];
}

/**
 * Reads a phrase. Every word is either part of a place, a kind of home, a deal, a size, a wish, filler, or left over. The key puts
 * the parts in a fixed order, so "villas for rent Lusail", "Lusail villa for rent" and a different spelling of Lusail are one keyword.
 */
export function classifyKeyword(raw: string, places: PlaceIndex): Classified {
  const t = normalizeKeyword(raw).split(" ").filter(Boolean);
  let locationId: string | null = null, propertyType: string | null = null, intent: Intent | null = null, bedrooms: number | null = null;
  let rentWord = false, saleWord = false, invest = false, short = false, long = false, sell = false;
  const modifiers: string[] = [];
  const extras: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const w = t[i];
    // a size
    const glued = /^(\d)(?:bhk|br|bed|beds|bedroom|bedrooms)$/.exec(w);
    if (glued) { bedrooms = Number(glued[1]); continue; }
    if (/^\d$/.test(w) && BED_WORDS.has(t[i + 1] || "")) { bedrooms = Number(w); i += 1; continue; }
    if (w === "غرفتين") { bedrooms = 2; continue; }
    if (AR_NUMBERS[w] && (t[i + 1] === "غرف" || t[i + 1] === "غرفه")) { bedrooms = AR_NUMBERS[w]; i += 1; continue; }
    if (w === "غرفه" && t[i + 1] === "وصاله") { bedrooms = 1; i += 1; continue; }
    // a wish (longest first)
    let hit = false;
    for (const m of MODIFIERS) {
      const phrase = m.words.find(ws => ws.every((x, j) => t[i + j] === x));
      if (phrase) { if (!modifiers.includes(m.id)) modifiers.push(m.id); i += phrase.length - 1; hit = true; break; }
    }
    if (hit) continue;
    // a place (longest run of words first)
    for (let len = Math.min(places.maxWords, t.length - i); len >= 1 && !hit; len--) {
      const id = places.byPhrase.get(t.slice(i, i + len).join(" "));
      if (id) { if (!locationId) locationId = id; i += len - 1; hit = true; }
    }
    if (hit) continue;
    if (TYPE_WORDS[w]) { propertyType ??= TYPE_WORDS[w]; continue; }
    if (RENT.has(w)) { rentWord = true; continue; }
    if (SALE.has(w)) { saleWord = true; continue; }
    if (INVEST.has(w)) { invest = true; continue; }
    if (SHORT.has(w)) { short = true; continue; }
    if (LONG.has(w)) { long = true; continue; }
    if (SELL.has(w)) { sell = true; continue; }
    if (FILLER.has(w) || /^(to|from|by|best|top|price|prices|cost|available|find|looking|اسعار|سعر|افضل|ابحث|وحدات|وحده|سكنيه|سكني|تجاريه|تجاري)$/.test(w)) continue;
    extras.push(w);
  }
  if (invest) intent = "invest";
  else if (short && (rentWord || !saleWord)) intent = "short_term";
  else if (long && rentWord) intent = "long_term";
  else if (rentWord) intent = "rent";
  else if (sell && !saleWord) intent = "sell";
  else if (saleWord) intent = "buy";
  if (propertyType === "studios" && bedrooms === null) bedrooms = null;

  const key = [
    intent ? `$${intent}` : "", propertyType ? `#${propertyType}` : "", locationId ? `@${locationId}` : "", bedrooms !== null ? `b${bedrooms}` : "",
    ...[...modifiers].sort().map(m => `+${m}`), ...[...extras].sort()
  ].filter(Boolean).join(" ");
  return { language: detectLanguage(raw), key: key || normalizeKeyword(raw), locationId, propertyType, intent, bedrooms, modifiers, extras };
}

/** The group a keyword belongs to: one kind of home, in one place, for one deal, in one language. A phrase that asks for none of it has no group. */
export function clusterKeyFor(c: { language: string; intent: string | null; propertyType: string | null; locationId: string | null; bedrooms: number | null }): string | null {
  if (!c.intent || (!c.propertyType && !c.locationId)) return null;
  if (c.language !== "ar" && c.language !== "en") return null;
  return [c.intent, c.propertyType || "-", c.locationId || "-", c.bedrooms ?? "-", c.language].join("|");
}

export function parseClusterKey(key: string): { intent: Intent; propertyType: string | null; locationId: string | null; bedrooms: number | null; language: "ar" | "en" } {
  const [intent, type, loc, beds, language] = key.split("|");
  return { intent: intent as Intent, propertyType: type === "-" ? null : type, locationId: loc === "-" ? null : loc, bedrooms: beds === "-" ? null : Number(beds), language: language as "ar" | "en" };
}
