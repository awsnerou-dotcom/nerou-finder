// Candidate search phrases made from what the site knows (its places, kinds of home, deals, sizes and the wishes people add), in
// English and Arabic. They are only CANDIDATES for research: a phrase becomes interesting when real data backs it (a Search Console
// view, or real homes that match it), and no page is ever made from a candidate alone.
import { TYPE_GROUPS } from "./seo.js";
import type { PlaceRow } from "./seoKeywords.js";

export interface Candidate { text: string; language: "ar" | "en" }

const DEAL = {
  rent: { en: "for rent", ar: "للايجار" },
  sale: { en: "for sale", ar: "للبيع" }
} as const;

const WISHES: { en: string; ar: string; deals: ("rent" | "sale")[] }[] = [
  { en: "luxury", ar: "فاخرة", deals: ["rent", "sale"] },
  { en: "furnished", ar: "مفروشة", deals: ["rent"] },
  { en: "sea view", ar: "اطلالة بحرية", deals: ["rent", "sale"] },
  { en: "with pool", ar: "بمسبح", deals: ["rent", "sale"] },
  { en: "family", ar: "للعائلات", deals: ["rent"] },
  { en: "cheap", ar: "رخيصة", deals: ["rent", "sale"] },
  { en: "off plan", ar: "على الخارطة", deals: ["sale"] },
  { en: "new", ar: "جديدة", deals: ["rent", "sale"] }
];

const SIZED = ["apartments", "villas"];
const FIRST_ONLY = ["apartments", "villas", "studios", "townhouses", "penthouses"];

export interface ExpansionInput {
  place: PlaceRow;
  /** live listings in this place (0 = a place worth researching with no homes yet) */
  listings: number;
  /** people already search for this place on Google: its ideas come first when the list has to be cut */
  demand?: boolean;
}

/**
 * Phrases for every place that has homes (more kinds and wishes the more homes it has) and for a few well-known places with none, so
 * that demand for them shows up as "people search, we have no homes". Most-stocked places come first; the list is cut at `max`.
 */
export function generateCandidates(input: ExpansionInput[], opts: { max?: number } = {}): Candidate[] {
  const max = opts.max ?? 3500;
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const add = (text: string, language: "ar" | "en") => { const k = `${language}|${text}`; if (!seen.has(k)) { seen.add(k); out.push({ text, language }); } };
  const ordered = [...input].sort((a, b) => Number(!!b.demand) - Number(!!a.demand) || b.listings - a.listings);

  // all of Qatar
  for (const tx of ["rent", "sale"] as const) for (const g of TYPE_GROUPS) {
    add(`${g.en.toLowerCase()} ${DEAL[tx].en} in Qatar`, "en");
    add(`${g.ar} ${DEAL[tx].ar} في قطر`, "ar");
  }

  for (const { place, listings } of ordered) {
    if (out.length >= max) break;
    const types = listings >= 1 ? TYPE_GROUPS : TYPE_GROUPS.filter(g => FIRST_ONLY.includes(g.slug));
    for (const tx of ["rent", "sale"] as const) {
      for (const g of types) {
        add(`${g.en.toLowerCase()} ${DEAL[tx].en} in ${place.nameEn}`, "en");
        if (place.nameAr) add(`${g.ar} ${DEAL[tx].ar} في ${place.nameAr}`, "ar");
        if (listings >= 2 && SIZED.includes(g.slug)) {
          for (let n = 1; n <= 5; n++) {
            add(`${n} bedroom ${g.enSingular} ${DEAL[tx].en} in ${place.nameEn}`, "en");
            if (place.nameAr) add(`${g.arSingular} ${n === 2 ? "غرفتين" : `${n} غرف`} ${DEAL[tx].ar} في ${place.nameAr}`, "ar");
          }
        }
        if (listings >= 3 && SIZED.includes(g.slug)) {
          for (const w of WISHES) {
            if (!w.deals.includes(tx)) continue;
            add(`${w.en} ${g.en.toLowerCase()} ${DEAL[tx].en} in ${place.nameEn}`, "en");
            if (place.nameAr) add(`${g.ar} ${w.ar} ${DEAL[tx].ar} في ${place.nameAr}`, "ar");
          }
        }
      }
    }
  }
  return out.slice(0, max);
}
