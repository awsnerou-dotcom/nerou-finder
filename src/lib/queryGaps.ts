// Reads what people really typed into Google (from Search Console) and answers three questions for each phrase:
//  - is there already a page for it?                         -> "covered"
//  - is there a page we may show for it, and do we have homes? -> "publish": the page is switched on by itself
//  - do people want it but we have no homes for it?           -> "no-supply": a page with nothing on it would be spam, so none is made;
//                                                                 the owner sees it as a list of homes to find
// Only phrases the site fully understands are used (every word recognised); anything it would have to guess is left alone.

import type { Property } from "../types.js";
import { areaKey, KNOWN_AREAS } from "./areaNames.js";
import {
  AR_FALLBACK, BEDROOM_COUNTS, BEDROOM_TYPES, TYPE_GROUPS, areaSlug, buildLandingPages, isPublishedListing, landingPath, listingsFor
} from "./seo.js";
import type { LandingSpec, Tx } from "./seo.js";
import type { SearchRow } from "./searchConsole.js";

export type DemandStatus = "covered" | "publish" | "no-supply";

export interface Demand {
  /** the most searched wording of it */
  query: string;
  impressions: number;
  clicks: number;
  position: number;
  /** the address of the page that answers it (English version) */
  path: string;
  status: DemandStatus;
  /** homes we have for it */
  listings: number;
}

export const DEMAND_MIN_IMPRESSIONS = 3;
export const DEMAND_MAX_PAGES = 10;

export const RENT = new Set(["rent", "rental", "rentals", "lease", "leasing", "للايجار", "ايجار", "ايجارات", "للتاجير", "تاجير"]);
export const SALE = new Set(["sale", "buy", "buying", "purchase", "للبيع", "بيع", "شراء", "للتمليك", "تمليك"]);
export const TYPE_WORDS: Record<string, string> = {
  apartment: "apartments", apartments: "apartments", flat: "apartments", flats: "apartments", شقه: "apartments", شقق: "apartments",
  studio: "studios", studios: "studios", استوديو: "studios", ستوديو: "studios", استوديوهات: "studios", ستوديوهات: "studios", استديو: "studios",
  villa: "villas", villas: "villas", فيلا: "villas", فلل: "villas", فيلات: "villas",
  townhouse: "townhouses", townhouses: "townhouses", تاون: "townhouses",
  penthouse: "penthouses", penthouses: "penthouses", بنتهاوس: "penthouses",
  compound: "compounds", compounds: "compounds", كمبوند: "compounds", مجمع: "compounds", مجمعات: "compounds",
  office: "offices", offices: "offices", مكتب: "offices", مكاتب: "offices",
  shop: "shops", shops: "shops", محل: "shops", محلات: "shops",
  warehouse: "warehouses", warehouses: "warehouses", مستودع: "warehouses", مستودعات: "warehouses",
  land: "land", plot: "land", plots: "land", ارض: "land", اراضي: "land"
};
/** words that change nothing about which page is meant */
export const FILLER = new Set([
  "in", "for", "at", "near", "the", "a", "an", "and", "with", "of", "qatar", "doha", "property", "properties", "home", "homes", "real", "estate",
  "في", "ب", "و", "قطر", "الدوحه", "عقار", "عقارات", "هاوس", "وصاله", "city"
]);
export const BED_WORDS = new Set(["bedroom", "bedrooms", "bed", "beds", "br", "bhk", "غرف", "غرفه"]);
export const AR_NUMBERS: Record<string, number> = { ثلاث: 3, ثلاثه: 3, اربع: 4, اربعه: 4, خمس: 5, خمسه: 5, ست: 6, سته: 6, سبع: 7, سبعه: 7 };

/** Every place the site knows by name -> its address: the homes' districts, the merged spellings, and the common names. */
export function areaIndex(properties: Property[]): Map<string, string> {
  const m = new Map<string, string>();
  const add = (name: string, slug: string) => { const k = areaKey(name); if (k && slug) m.set(k, slug); };
  for (const a of KNOWN_AREAS) for (const n of [a.slug, a.en, a.ar, ...a.also]) add(n, a.slug);
  // "lusail" and "lusail city" share one Arabic name: the first (shortest, listed first) keeps it
  for (const [en, ar] of Object.entries(AR_FALLBACK)) { const s = areaSlug(en); add(en, s); if (!m.has(areaKey(ar))) add(ar, s); }
  for (const p of properties) if (p.district) { const s = areaSlug(p.district); if (s) add(p.district, s); }
  return m;
}

/** "2 bhk apartments for rent in al sadd" -> { tx: "rent", type: "apartments", area: "al-sadd", beds: 2 }. null when any word is not understood. */
export function specFromQuery(query: string, areas: Map<string, string>): LandingSpec | null {
  const t = areaKey(query).split(" ").filter(Boolean);
  let tx: Tx | undefined, type: string | undefined, area: string | undefined, beds: number | undefined;
  const set = <T,>(cur: T | undefined, next: T): T | "clash" => (cur === undefined || cur === next ? next : "clash" as never);
  for (let i = 0; i < t.length; i++) {
    const w = t[i];
    if (RENT.has(w) || SALE.has(w)) { const r = set(tx, RENT.has(w) ? "rent" as Tx : "sale" as Tx); if ((r as string) === "clash") return null; tx = r as Tx; continue; }
    // sizes: "2 bhk", "2bhk", "3 bedroom", "غرفتين", "ثلاث غرف", "غرفة وصالة"
    let n: number | undefined;
    let used = 1;
    const glued = /^(\d)(?:bhk|br|bed|beds|bedroom|bedrooms)$/.exec(w);
    if (glued) n = Number(glued[1]);
    else if (/^\d$/.test(w) && BED_WORDS.has(t[i + 1] || "")) { n = Number(w); used = 2; }
    else if (w === "غرفتين") n = 2;
    else if (AR_NUMBERS[w] && (t[i + 1] === "غرف" || t[i + 1] === "غرفه")) { n = AR_NUMBERS[w]; used = 2; }
    else if (w === "غرفه" && t[i + 1] === "وصاله") { n = 1; used = 2; }
    if (n !== undefined) { const r = set(beds, n); if ((r as unknown) === "clash") return null; beds = r as number; i += used - 1; continue; }
    if (TYPE_WORDS[w]) { const r = set(type, TYPE_WORDS[w]); if ((r as string) === "clash") return null; type = r as string; continue; }
    // a place: the longest run of words that is one
    let found = false;
    for (let len = Math.min(4, t.length - i); len >= 1 && !found; len--) {
      const slug = areas.get(t.slice(i, i + len).join(" "));
      if (slug) { const r = set(area, slug); if ((r as string) === "clash") return null; area = r as string; i += len - 1; found = true; }
    }
    if (found) continue;
    if (FILLER.has(w)) continue;
    return null; // a word we do not understand: do not guess a page for it
  }
  if (!tx) return null;
  if (beds !== undefined && (!type || !BEDROOM_TYPES.includes(type) || !BEDROOM_COUNTS.includes(beds))) return null;
  if (type && !TYPE_GROUPS.some(g => g.slug === type)) return null;
  return { tx, ...(type ? { type } : {}), ...(area ? { area } : {}), ...(beds ? { beds } : {}) };
}

export function analyseDemand(rows: SearchRow[], properties: Property[], opts: { minImpressions?: number; maxPages?: number } = {}): { demand: Demand[]; publish: LandingSpec[] } {
  const minImpressions = opts.minImpressions ?? DEMAND_MIN_IMPRESSIONS;
  const maxPages = opts.maxPages ?? DEMAND_MAX_PAGES;
  const areas = areaIndex(properties);
  const live = properties.filter(isPublishedListing);
  const base = new Map(buildLandingPages(properties, []).map(l => [l.path, l])); // what exists without any page switched on by demand

  // one phrase may be seen on several of our pages: add them up
  const phrases = new Map<string, { impressions: number; clicks: number; weighted: number }>();
  for (const r of rows) {
    const key = r.query.trim().toLowerCase();
    if (!key) continue;
    const g = phrases.get(key) || { impressions: 0, clicks: 0, weighted: 0 };
    g.impressions += r.impressions; g.clicks += r.clicks; g.weighted += r.position * r.impressions;
    phrases.set(key, g);
  }

  // several wordings can mean the same page ("2 bhk apartments rent lusail" / "2 bedroom apartment for rent in lusail"): keep the most searched
  const byPath = new Map<string, { demand: Demand; spec: LandingSpec; total: number; top: number }>();
  for (const [query, g] of phrases) {
    if (g.impressions < minImpressions) continue;
    const spec = specFromQuery(query, areas);
    if (!spec) continue;
    const path = landingPath(spec);
    const have = listingsFor(live, spec).length;
    let status: DemandStatus;
    if (have === 0) status = "no-supply";
    else if (base.has(path)) status = "covered";
    else if (spec.beds) {
      // the page of this exact size does not exist: it would be a repeat of its parent page unless the size is only some of its homes
      const parent = listingsFor(live, { ...spec, beds: undefined }).length;
      status = have < parent ? "publish" : "covered";
    } else status = "covered";
    const position = g.impressions ? Math.round((g.weighted / g.impressions) * 10) / 10 : 0;
    const cur = byPath.get(path);
    if (cur) {
      cur.total += g.impressions;
      cur.demand.clicks += g.clicks;
      if (g.impressions > cur.top) { cur.top = g.impressions; cur.demand.query = query; cur.demand.position = position; }
      cur.demand.impressions = cur.total;
    } else {
      byPath.set(path, { spec, total: g.impressions, top: g.impressions, demand: { query, impressions: g.impressions, clicks: g.clicks, position, path, status, listings: have } });
    }
  }
  const all = [...byPath.values()].sort((a, b) => b.total - a.total || a.demand.path.localeCompare(b.demand.path));
  const publish = all.filter(x => x.demand.status === "publish").slice(0, maxPages);
  const live1 = new Set(publish.map(x => x.demand.path));
  // a "publish" beyond the limit waits: shown as covered would hide it, so mark it plainly as not yet
  return {
    demand: all.slice(0, 40).map(x => x.demand.status === "publish" && !live1.has(x.demand.path) ? { ...x.demand, status: "covered" as DemandStatus } : x.demand),
    publish: publish.map(x => x.spec)
  };
}
