// Search-engine pages that don't need the server or the browser: which landing pages exist, what
// their URLs are, and what they say. Everything a landing page says is computed from the real
// published listings - counts, prices, sizes - so a page can never promise what isn't there, and a
// page with nothing to show simply does not exist.
//
// Why this shape: people search "apartments for rent in Lusail" or "شقق للإيجار في لوسيل", and the
// sites that win those searches have one real, crawlable page per such combination (Property
// Finder: /en/rent/lusail/apartments-for-rent.html; Qatar Living: ...-3-bedroom-apartments-for-
// rent-doha), in both languages, each with its own title, text and listings in the HTML itself.

import type { LocationItem, Property } from "../types.js";
import { findKnownArea, tidyAreaName } from "./areaNames.js";
import { priceProblem } from "./dataGuard.js"; // each uses the other only inside functions

export type Lang = "en" | "ar";

export const SITE_NAME = "Nerou Finder";
export const SITE_NAME_AR = "نيرو فايندر";

// ---------------------------------------------------------------------------------------------
// Language in the URL: /ar/... is the Arabic version of /...
// ---------------------------------------------------------------------------------------------

export function stripLang(pathname: string): { lang: Lang; path: string } {
  if (pathname === "/ar" || pathname === "/ar/") return { lang: "ar", path: "/" };
  if (pathname.startsWith("/ar/")) return { lang: "ar", path: pathname.slice(3) || "/" };
  return { lang: "en", path: pathname || "/" };
}

export function withLang(path: string, lang: Lang): string {
  if (lang === "en") return path;
  return path === "/" ? "/ar" : `/ar${path}`;
}

// ---------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------

/** ASCII URL slug: "The Pearl-Qatar" -> "the-pearl-qatar". */
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * The slug of an area. People type the same place several ways ("Alwaab", "Al Waab", "al-waab"), and each spelling used to get its own
 * landing page and report, competing with each other for the same search. "Al" glued to the name is the same area as "Al" apart.
 */
export function areaSlug(name: string): string {
  const known = findKnownArea(name); // other spellings, and Arabic, of a place with one address
  if (known) return known.slug;
  const s = slugify(name);
  const glued = /^al([a-z]{3,})$/.exec(s);
  return glued ? `al-${glued[1]}` : s;
}

export interface TypeGroup {
  slug: string; // plural, used in URLs: "apartments"
  en: string; // "Apartments"
  enSingular: string;
  ar: string; // "شقق"
  arSingular: string; // "شقة" - for the title of one listing
  types: string[]; // PropertyType values
}

export const TYPE_GROUPS: TypeGroup[] = [
  { slug: "apartments", en: "Apartments", enSingular: "apartment", ar: "شقق", arSingular: "شقة", types: ["APARTMENT", "HOTEL_APARTMENT"] },
  { slug: "studios", en: "Studios", enSingular: "studio", ar: "استوديوهات", arSingular: "استوديو", types: ["STUDIO"] },
  { slug: "villas", en: "Villas", enSingular: "villa", ar: "فلل", arSingular: "فيلا", types: ["VILLA"] },
  { slug: "townhouses", en: "Townhouses", enSingular: "townhouse", ar: "تاون هاوس", arSingular: "تاون هاوس", types: ["TOWNHOUSE"] },
  { slug: "penthouses", en: "Penthouses", enSingular: "penthouse", ar: "بنتهاوس", arSingular: "بنتهاوس", types: ["PENTHOUSE"] },
  { slug: "compounds", en: "Compound homes", enSingular: "compound home", ar: "وحدات في مجمعات سكنية", arSingular: "وحدة في مجمع سكني", types: ["COMPOUND"] },
  { slug: "offices", en: "Offices", enSingular: "office", ar: "مكاتب", arSingular: "مكتب", types: ["OFFICE"] },
  { slug: "shops", en: "Shops", enSingular: "shop", ar: "محلات تجارية", arSingular: "محل تجاري", types: ["SHOP", "RETAIL"] },
  { slug: "warehouses", en: "Warehouses", enSingular: "warehouse", ar: "مستودعات", arSingular: "مستودع", types: ["WAREHOUSE"] },
  { slug: "land", en: "Land", enSingular: "plot of land", ar: "أراضي", arSingular: "أرض", types: ["LAND"] },
  { slug: "rooms", en: "Rooms", enSingular: "room", ar: "غرف", arSingular: "غرفة", types: ["ROOM"] }
];

export type Tx = "rent" | "sale";
export const TX_INFO: Record<Tx, { types: string[]; en: string; ar: string; enTitle: string }> = {
  rent: { types: ["FOR_RENT", "COMMERCIAL_LEASE"], en: "for rent", ar: "للإيجار", enTitle: "for Rent" },
  sale: { types: ["FOR_SALE", "COMMERCIAL_SALE", "LAND_SALE"], en: "for sale", ar: "للبيع", enTitle: "for Sale" }
};

/** Arabic names for the commonest districts, used when the location table has none. */
export const AR_FALLBACK: Record<string, string> = {
  "west bay": "الخليج الغربي", "the pearl": "اللؤلؤة", "pearl qatar": "اللؤلؤة", "the pearl qatar": "اللؤلؤة", "porto arabia": "بورتو أرابيا", "the pearl-qatar": "اللؤلؤة", "lusail": "لوسيل", "lusail city": "لوسيل",
  "al sadd": "السد", "al waab": "الوعب", "old airport": "المطار القديم", "msheireb": "مشيرب", "bin mahmoud": "بن محمود",
  "doha": "الدوحة", "al rayyan": "الريان", "al wakrah": "الوكرة", "al khor": "الخور", "umm salal": "أم صلال",
  "al daayen": "الدعين", "madinat khalifa": "مدينة خليفة", "al gharrafa": "الغرافة", "al thumama": "الثمامة",
  "al mansoura": "المنصورة", "al nasr": "النصر", "fox hills": "فوكس هيلز", "legtaifiya": "لقطيفية", "marina district": "ديستركت مارينا",
  "west bay lagoon": "لاجون الخليج الغربي", "al duhail": "الدحيل", "onaiza": "عنيزة", "al maamoura": "المعمورة", "mushaireb": "مشيرب"
};

export interface AreaName { slug: string; en: string; ar: string }

export function areaNameFor(name: string, locations: LocationItem[] = []): AreaName {
  const key = name.trim().toLowerCase();
  const slug = areaSlug(name);
  const known = findKnownArea(name);
  if (known) return { slug, en: known.en, ar: known.ar };
  // the listed place by its exact name, else by the same slug ("Alwaab" is the listed "Al Waab")
  const loc = locations.find(l => l.name?.trim().toLowerCase() === key)
    || locations.find(l => l.type !== "COUNTRY" && l.type !== "MUNICIPALITY" && !!l.name && areaSlug(l.name) === slug);
  return { slug, en: loc?.name?.trim() || tidyAreaName(name), ar: loc?.nameAr?.trim() || AR_FALLBACK[key] || tidyAreaName(name) };
}

// ---------------------------------------------------------------------------------------------
// Landing pages
// ---------------------------------------------------------------------------------------------

export interface LandingSpec {
  tx: Tx;
  type?: string; // TypeGroup.slug
  area?: string; // area slug
  beds?: number; // bedrooms, only for the home types people search by size ("2 BHK apartments")
}

/** Pages that real searches asked for and the site may show although they are small. Set from the Google results (queryGaps.ts). */
let demandSpecs: LandingSpec[] = [];
export function setDemandSpecs(specs: LandingSpec[]): void { demandSpecs = specs; }
export function getDemandSpecs(): LandingSpec[] { return demandSpecs; }

/** The types people search by number of bedrooms, and the sizes that get their own page. */
export const BEDROOM_TYPES = ["apartments", "villas"];
export const BEDROOM_COUNTS = [1, 2, 3, 4, 5, 6, 7];
/** A page for one size exists only with this many listings: one listing is not a search result. */
export const BEDROOM_MIN_LISTINGS = 2;

/** How people in Qatar say the size: "2 BHK", «غرفتين وصالة». */
export function bedroomPhrase(beds: number, lang: Lang): string {
  if (lang === "en") return `${beds} BHK`;
  return beds === 1 ? "غرفة وصالة" : beds === 2 ? "غرفتين وصالة" : `${beds} غرف وصالة`;
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function landingPath(spec: LandingSpec): string {
  return `/${spec.beds ? `${spec.beds}-bhk-` : ""}${spec.type || "properties"}-for-${spec.tx}-in-${spec.area || "qatar"}`;
}

/** "/ar/villas-for-sale-in-lusail" -> { lang: "ar", spec: {tx:"sale", type:"villas", area:"lusail"} } */
export function parseLandingPath(pathname: string): { lang: Lang; spec: LandingSpec } | null {
  const { lang, path } = stripLang(pathname.replace(/\/+$/, "") || "/");
  const m = path.match(/^\/([a-z0-9-]+?)-for-(rent|sale)-in-([a-z0-9-]+)$/);
  if (!m) return null;
  const [, kind, tx, areaSlug] = m;
  const sized = kind.match(/^(\d)-bhk-(.+)$/);
  const beds = sized ? Number(sized[1]) : undefined;
  const typeSlug = sized ? sized[2] : kind;
  if (sized && (!BEDROOM_COUNTS.includes(beds!) || !BEDROOM_TYPES.includes(typeSlug))) return null;
  if (typeSlug !== "properties" && !TYPE_GROUPS.some(g => g.slug === typeSlug)) return null;
  if (!SLUG_RE.test(areaSlug)) return null;
  return {
    lang,
    spec: { tx: tx as Tx, type: typeSlug === "properties" ? undefined : typeSlug, area: areaSlug === "qatar" ? undefined : areaSlug, ...(beds ? { beds } : {}) }
  };
}

/** A listing a visitor can actually see: the same rule the sitemap and the public API use. */
export function isPublishedListing(p: Pick<Property, "listingStatus">): boolean {
  const s = p.listingStatus as unknown as string;
  return s === "PUBLISHED" || s === "ACTIVE" || s === "APPROVED";
}

function matches(p: Property, spec: LandingSpec): boolean {
  if (!TX_INFO[spec.tx].types.includes(p.transactionType as unknown as string)) return false;
  if (spec.type) {
    const g = TYPE_GROUPS.find(x => x.slug === spec.type);
    if (!g || !g.types.includes(p.propertyType as unknown as string)) return false;
  }
  if (spec.area && areaSlug(p.district || "") !== spec.area) return false;
  if (spec.beds && p.bedrooms !== spec.beds) return false;
  return true;
}

export function listingsFor(properties: Property[], spec: LandingSpec): Property[] {
  return properties.filter(p => isPublishedListing(p) && matches(p, spec));
}

export interface Landing {
  spec: LandingSpec;
  path: string;
  listings: Property[];
  /** The page search engines should treat as the original. Equal to `path` unless a broader page shows exactly the same listings. */
  canonicalPath: string;
  indexable: boolean;
}

function specificity(s: LandingSpec): number {
  // broader = smaller: all of Qatar < one type < one area < one type in one area
  return (s.area ? 2 : 0) + (s.type ? 1 : 0) + (s.beds ? 4 : 0);
}

/**
 * Every landing page that has something to show. When several pages would list exactly the same
 * properties (e.g. "apartments in Lusail", "properties in Lusail" and "apartments in Qatar" when
 * Lusail's only listing is one apartment) the MOST SPECIFIC one is the original - it is the search
 * people actually make - and the others keep working for visitors but point their canonical at it,
 * so the site does not offer search engines a pile of near-identical pages.
 */
export function buildLandingPages(properties: Property[], demanded: LandingSpec[] = demandSpecs): Landing[] {
  const live = properties.filter(isPublishedListing);
  const wanted = new Set(demanded.map(landingPath));
  const areas = new Set<string>();

  // Sort every live listing into the buckets it belongs to ONCE (by deal, kind, area and size), so each page's listings
  // are read from a bucket instead of re-filtering the whole stock for every page: the work grows with the number of
  // listings, not with listings x pages. A bucket keeps the stock's own order, exactly what filtering would give.
  const typeSlugOf = new Map<string, string>(); // PropertyType -> TypeGroup.slug
  for (const g of TYPE_GROUPS) for (const t of g.types) typeSlugOf.set(t, g.slug);
  const txOf = new Map<string, Tx>(); // transactionType -> Tx
  for (const tx of ["rent", "sale"] as Tx[]) for (const t of TX_INFO[tx].types) txOf.set(t, tx);
  const sizes = new Set(BEDROOM_COUNTS);
  const sized = new Set(BEDROOM_TYPES);
  const buckets = new Map<string, Property[]>();
  const keyOf = (tx: Tx, type?: string, area?: string, beds?: number) => `${tx}|${type ?? ""}|${area ?? ""}|${beds ?? ""}`;
  const put = (key: string, p: Property) => { const b = buckets.get(key); if (b) b.push(p); else buckets.set(key, [p]); };
  for (const p of live) {
    const area = areaSlug(p.district || "");
    if (area) areas.add(area);
    const tx = txOf.get(p.transactionType as unknown as string);
    if (!tx) continue; // belongs to no deal, so to no page
    const type = typeSlugOf.get(p.propertyType as unknown as string);
    const beds = type && sized.has(type) && typeof p.bedrooms === "number" && sizes.has(p.bedrooms) ? p.bedrooms : undefined;
    put(keyOf(tx), p);
    if (area) put(keyOf(tx, undefined, area), p);
    if (type) {
      put(keyOf(tx, type), p);
      if (area) put(keyOf(tx, type, area), p);
      if (beds) {
        put(keyOf(tx, type, undefined, beds), p);
        if (area) put(keyOf(tx, type, area, beds), p);
      }
    }
  }
  const bucket = (spec: LandingSpec): Property[] => buckets.get(keyOf(spec.tx, spec.type, spec.area, spec.beds)) ?? [];

  const out: Landing[] = [];
  for (const tx of ["rent", "sale"] as Tx[]) {
    const specs: LandingSpec[] = [{ tx }];
    for (const g of TYPE_GROUPS) specs.push({ tx, type: g.slug });
    for (const area of areas) {
      specs.push({ tx, area });
      for (const g of TYPE_GROUPS) specs.push({ tx, type: g.slug, area });
    }
    // Pages by size ("2 BHK apartments for rent in Al Sadd"): only where there are enough of that size AND the page differs from
    // the all-sizes page it narrows. Otherwise it would repeat that page and take its place with search engines.
    for (const type of BEDROOM_TYPES) {
      for (const area of [undefined, ...areas]) {
        const parent = bucket({ tx, type, area }).length;
        for (const beds of BEDROOM_COUNTS) {
          const n = bucket({ tx, type, area, beds }).length;
          // a size with ONE listing gets a page only when people are really searching for it (see queryGaps.ts)
          if ((n >= BEDROOM_MIN_LISTINGS || (n >= 1 && wanted.has(landingPath({ tx, type, area, beds })))) && n < parent) specs.push({ tx, type, area, beds });
        }
      }
    }
    const made = specs
      .map(spec => ({ spec, path: landingPath(spec), listings: bucket(spec) }))
      .filter(l => l.listings.length > 0)
      .sort((a, b) => specificity(b.spec) - specificity(a.spec)); // most specific first
    const originalOf = new Map<string, string>(); // listing-set signature -> the page that owns it
    for (const l of made) {
      const sig = l.listings.map(p => p.id).sort().join("|");
      if (!originalOf.has(sig)) originalOf.set(sig, l.path);
      const canonicalPath = originalOf.get(sig)!;
      out.push({ ...l, canonicalPath, indexable: canonicalPath === l.path });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// What a landing page says
// ---------------------------------------------------------------------------------------------

const fmtNum = (n: number) => Math.round(n).toLocaleString("en-US");

export interface LandingContext {
  areaName?: AreaName;
  areaGuide?: { slug: string; overview: string; overviewAr: string };
  lang: Lang;
}

export interface LandingText {
  title: string;
  description: string;
  h1: string;
  intro: string;
  facts: string[];
  faq: { q: string; a: string }[];
  breadcrumbs: { name: string; path: string }[];
}

function priceSummary(listings: Property[], tx: Tx) {
  const prices = listings
    .filter(p => typeof p.price === "number" && p.price > 0 && (p.currency || "QAR") === "QAR" && (tx === "sale" || !p.rentalPeriod || p.rentalPeriod === "MONTHLY") && !priceProblem(p))
    .map(p => p.price);
  if (prices.length === 0) return null;
  return { min: Math.min(...prices), max: Math.max(...prices), avg: prices.reduce((a, b) => a + b, 0) / prices.length, n: prices.length };
}

function bedroomSummary(listings: Property[]) {
  const beds = listings.map(p => p.bedrooms).filter(b => typeof b === "number" && b >= 0);
  if (beds.length === 0) return null;
  return { min: Math.min(...beds), max: Math.max(...beds) };
}

/** Title that stays near 60 characters: drops the brand before it drops the place. */
export function fitTitle(core: string, brand: string): string {
  const full = `${core} | ${brand}`;
  return full.length <= 62 ? full : core.length <= 62 ? core : core.slice(0, 59).trimEnd() + "…";
}

export function landingText(landing: Landing, ctx: LandingContext): LandingText {
  const { spec, listings } = landing;
  const lang = ctx.lang;
  const ar = lang === "ar";
  const group = TYPE_GROUPS.find(g => g.slug === spec.type);
  const n = listings.length;
  const placeEn = ctx.areaName ? `${ctx.areaName.en}, Qatar` : "Qatar";
  const placeAr = ctx.areaName ? `${ctx.areaName.ar}، قطر` : "قطر";
  const baseEn = group ? group.en : "Properties";
  const baseAr = group ? group.ar : "عقارات";
  // a size page names the size the way it is searched for, in the heading, title and text
  const typeEn = spec.beds ? `${bedroomPhrase(spec.beds, "en")} ${baseEn}` : baseEn;
  const typeAr = spec.beds ? `${baseAr} ${bedroomPhrase(spec.beds, "ar")}` : baseAr;
  const lower = (s: string) => s.toLowerCase().replace(/\bbhk\b/g, "BHK");
  const txEn = TX_INFO[spec.tx];
  const price = priceSummary(listings, spec.tx);
  const beds = spec.beds ? null : bedroomSummary(listings);
  const per = spec.tx === "rent" ? (ar ? " شهريًا" : " per month") : "";

  const h1 = ar ? `${typeAr} ${txEn.ar} في ${placeAr}` : `${typeEn} ${txEn.enTitle} in ${placeEn}`;
  // the count goes in when it fits; a long place name keeps its heading whole instead of being cut mid-word
  const counted = ar ? `${h1} - ${n} ${n === 1 ? "إعلان موثّق" : "إعلانات موثّقة"}` : `${h1} - ${n} Verified ${n === 1 ? "Listing" : "Listings"}`;
  const title = fitTitle(counted.length <= 62 ? counted : h1, ar ? SITE_NAME_AR : SITE_NAME);

  const facts: string[] = [];
  if (price) {
    facts.push(ar
      ? (price.min === price.max ? `السعر ${fmtNum(price.min)} ر.ق${per}` : `الأسعار من ${fmtNum(price.min)} إلى ${fmtNum(price.max)} ر.ق${per}${price.n > 1 ? ` (المتوسط ${fmtNum(price.avg)} ر.ق)` : ""}`)
      : (price.min === price.max ? `Price: QAR ${fmtNum(price.min)}${per}` : `Prices from QAR ${fmtNum(price.min)} to QAR ${fmtNum(price.max)}${per}${price.n > 1 ? ` (average QAR ${fmtNum(price.avg)})` : ""}`));
  }
  if (beds) {
    facts.push(ar
      ? (beds.min === beds.max ? `عدد غرف النوم: ${beds.min === 0 ? "استوديو" : beds.min}` : `من ${beds.min === 0 ? "استوديو" : beds.min} إلى ${beds.max} غرف نوم`)
      : (beds.min === beds.max ? `Bedrooms: ${beds.min === 0 ? "studio" : beds.min}` : `${beds.min === 0 ? "Studio" : beds.min} to ${beds.max} bedrooms`));
  }

  const verifiedEn = "Every agent's licence is verified and each listing's availability is confirmed before it is published.";
  const verifiedAr = "يتم التحقق من رخصة كل وسيط، ويُؤكَّد توفر كل عقار قبل نشره.";
  const guideBitEn = ctx.areaGuide ? ` ${ctx.areaGuide.overview.split(/(?<=[.!?])\s/)[0]}` : "";
  const guideBitAr = ctx.areaGuide ? ` ${ctx.areaGuide.overviewAr.split(/(?<=[.!?۔])\s/)[0]}` : "";

  const intro = ar
    ? `${n === 1 ? "إعلان موثّق واحد" : `${n} إعلانات موثّقة`} لـ${typeAr} ${txEn.ar} في ${placeAr}. ${facts.join("، ")}${facts.length ? ". " : ""}${verifiedAr}${guideBitAr}`
    : `${n} verified ${n === 1 ? "listing" : "listings"} of ${lower(typeEn)} ${txEn.en} in ${placeEn}. ${facts.join(". ")}${facts.length ? ". " : ""}${verifiedEn}${guideBitEn}`;

  const description = (ar
    ? `تصفّح ${n} ${n === 1 ? "إعلانًا" : "إعلانات"} لـ${typeAr} ${txEn.ar} في ${placeAr}${price ? ` بأسعار تبدأ من ${fmtNum(price.min)} ر.ق${per}` : ""}. وسطاء موثّقون وتوفر مؤكَّد قبل النشر.`
    : `Browse ${n} ${lower(typeEn)}${spec.beds ? ` (${spec.beds}-bedroom)` : ""} ${txEn.en} in ${placeEn}${price ? ` from QAR ${fmtNum(price.min)}${per}` : ""}. Licence-verified agents, availability confirmed before publishing.`
  ).slice(0, 300);

  const faq: { q: string; a: string }[] = [];
  if (price) {
    faq.push(ar
      ? { q: `كم سعر ${typeAr} ${txEn.ar} في ${placeAr}؟`, a: `بحسب الإعلانات المنشورة الآن على نيرو فايندر، ${price.min === price.max ? `السعر ${fmtNum(price.min)} ر.ق${per}` : `تتراوح الأسعار بين ${fmtNum(price.min)} و${fmtNum(price.max)} ر.ق${per}`}. تتغير الأسعار بحسب المبنى والمساحة والتأثيث.` }
      : { q: `How much are ${lower(typeEn)} ${txEn.en} in ${placeEn}?`, a: `Based on the listings published on Nerou Finder right now, ${price.min === price.max ? `the price is QAR ${fmtNum(price.min)}${per}` : `prices range from QAR ${fmtNum(price.min)} to QAR ${fmtNum(price.max)}${per}`}. Prices vary with the building, size and furnishing.` });
  }
  faq.push(ar
    ? { q: "هل الإعلانات موثّقة؟", a: "نعم. يتم التحقق من رخصة كل وسيط، ويُؤكَّد توفر كل عقار قبل نشره، ويظهر كل عقار مرة واحدة فقط." }
    : { q: "Are these listings verified?", a: "Yes. Every agent's licence is verified, each listing's availability is confirmed before it is published, and each unit is listed once." });
  faq.push(ar
    ? { q: "كيف أحجز معاينة؟", a: "افتح أي إعلان واضغط على طلب معاينة، وسيؤكد لك الوسيط الموعد." }
    : { q: "How do I arrange a viewing?", a: "Open any listing and request a viewing. The agent confirms the time with you." });

  const home = { name: ar ? "الرئيسية" : "Home", path: "/" };
  const breadcrumbs = [home];
  if (spec.area || spec.type) breadcrumbs.push({ name: ar ? `عقارات ${txEn.ar} في قطر` : `Properties ${txEn.en} in Qatar`, path: landingPath({ tx: spec.tx }) });
  if (spec.area && spec.type) breadcrumbs.push({ name: ar ? `عقارات ${txEn.ar} في ${ctx.areaName?.ar || ""}` : `Properties ${txEn.en} in ${ctx.areaName?.en || ""}`, path: landingPath({ tx: spec.tx, area: spec.area }) });
  if (spec.beds) breadcrumbs.push({ name: ar ? `${baseAr} ${txEn.ar} في ${ctx.areaName?.ar || "قطر"}` : `${baseEn} ${txEn.en} in ${ctx.areaName?.en || "Qatar"}`, path: landingPath({ tx: spec.tx, type: spec.type, area: spec.area }) });
  breadcrumbs.push({ name: h1, path: landing.path });
  // collapse a duplicate when the page is itself the breadcrumb's parent level
  const seen = new Set<string>();
  const crumbs = breadcrumbs.filter(b => (seen.has(b.path) ? false : (seen.add(b.path), true)));

  return { title, description, h1, intro, facts, faq, breadcrumbs: crumbs };
}

/** Pages worth linking to from a landing page: its siblings that exist and are indexable. */
export function relatedLandings(all: Landing[], current: Landing, limit = 8): Landing[] {
  const ok = all.filter(l => l.indexable && l.path !== current.path);
  const score = (l: Landing) =>
    (l.spec.area === current.spec.area ? 2 : 0) + (l.spec.type === current.spec.type ? 2 : 0) + (l.spec.tx === current.spec.tx ? 1 : 0)
    // from a size page offer the other sizes; from the all-sizes page offer its sizes
    + (l.spec.beds && l.spec.type === current.spec.type && l.spec.area === current.spec.area && l.spec.tx === current.spec.tx ? 2 : 0);
  return ok.sort((a, b) => score(b) - score(a) || b.listings.length - a.listings.length).slice(0, limit);
}

/** Short label for a landing page, e.g. in a "popular searches" list. */
export function landingLabel(l: Landing, lang: Lang, locations: LocationItem[] = []): string {
  const g = TYPE_GROUPS.find(x => x.slug === l.spec.type);
  const district = l.listings[0]?.district;
  const area = l.spec.area && district ? areaNameFor(district, locations) : null;
  const size = l.spec.beds ? bedroomPhrase(l.spec.beds, lang) : "";
  return lang === "ar"
    ? `${g ? g.ar : "عقارات"}${size ? ` ${size}` : ""} ${TX_INFO[l.spec.tx].ar} في ${area ? area.ar : "قطر"}`
    : `${size ? `${size} ` : ""}${g ? g.en : "Properties"} ${TX_INFO[l.spec.tx].en} in ${area ? area.en : "Qatar"}`;
}

/**
 * The <title> of one listing's page, built from its structured fields: "2-Bed Villa for Rent in Al Markhiya - QAR 40,000/mo".
 * It used to be the agent's own headline, which is often cut short ("...Villa in Al"), padded with "For Rent:", or just
 * "Office For Rent In Qatar" - none of which says what or where the listing is. Same wording rules as the landing pages.
 */
export function listingTitle(p: Property, lang: Lang, locations: LocationItem[] = []): string {
  const ar = lang === "ar";
  const group = TYPE_GROUPS.find(g => g.types.includes(p.propertyType as unknown as string));
  const isRent = TX_INFO.rent.types.includes(p.transactionType as unknown as string);
  const tx = isRent ? TX_INFO.rent : TX_INFO.sale;
  // a district an agent typed in Arabic has no English name in the table: say "Qatar" (or the Latin city) rather than put Arabic letters in an English title
  const rawArea = p.district?.trim() || "";
  const arabicLetters = /[؀-ۿ]/;
  let area: AreaName | null = rawArea ? areaNameFor(rawArea, locations) : null;
  if (area && arabicLetters.test(area.en)) {
    const listed = locations.find(l => l.nameAr?.trim() === rawArea && l.name && !arabicLetters.test(l.name));
    area = { ...area, en: listed ? listed.name.trim() : (p.city && !arabicLetters.test(p.city) && p.city.trim().toLowerCase() !== "qatar" ? p.city.trim() : "") };
  }
  // a "room" or a "shop" with bedrooms is a typing slip by the agent; only homes with bedrooms get the count
  const beds = ["apartments", "villas", "townhouses", "penthouses", "compounds"].includes(group?.slug || "") && typeof p.bedrooms === "number" && p.bedrooms > 0 ? p.bedrooms : 0;
  const cur = (p.currency || "QAR") === "USD" ? (ar ? "دولار" : "USD") : (ar ? "ر.ق" : "QAR");
  const price = typeof p.price === "number" && p.price > 0
    ? (ar ? `${fmtNum(p.price)} ${cur}${isRent ? " شهريًا" : ""}` : `${cur} ${fmtNum(p.price)}${isRent ? "/mo" : ""}`)
    : "";
  const core = ar
    ? `${group ? group.arSingular : "عقار"} ${tx.ar}${area?.ar ? ` في ${area.ar}` : " في قطر"}${beds ? ` - ${beds === 1 ? "غرفة نوم" : beds === 2 ? "غرفتا نوم" : `${beds} غرف نوم`}` : ""}`
    : `${beds ? `${beds}-Bed ` : ""}${group ? group.enSingular.replace(/^./, c => c.toUpperCase()) : "Property"} ${tx.enTitle}${area?.en ? ` in ${area.en}` : " in Qatar"}`;
  return fitTitle(price ? `${core} - ${price}` : core, ar ? SITE_NAME_AR : SITE_NAME);
}

/** Where a listing sits in the site, for its breadcrumb: Home > the most specific search page that lists it > the listing. */
export function listingCrumbs(p: Property, own: Landing[], lang: Lang, locations: LocationItem[], title: string): { name: string; path: string }[] {
  const best = own.filter(l => l.indexable).sort((a, b) => specificity(b.spec) - specificity(a.spec) || b.listings.length - a.listings.length)[0];
  return [
    { name: lang === "ar" ? "الرئيسية" : "Home", path: "/" },
    ...(best ? [{ name: landingLabel(best, lang, locations), path: best.path }] : []),
    { name: title, path: `/properties/${p.id}` }
  ];
}

/** Arabic search snippet for a listing page, built from its structured fields (never the agent's free text). */
export function listingMetaAr(p: Property, locations: LocationItem[] = []): string {
  const g = TYPE_GROUPS.find(x => x.types.includes(p.propertyType as unknown as string));
  const isRent = TX_INFO.rent.types.includes(p.transactionType as unknown as string);
  const area = p.district ? areaNameFor(p.district, locations).ar : "";
  const parts = [
    `${g ? g.ar : "عقار"} ${isRent ? TX_INFO.rent.ar : TX_INFO.sale.ar}${area ? ` في ${area}` : ""}، قطر`,
    p.bedrooms === 0 ? "استوديو" : typeof p.bedrooms === "number" ? `${p.bedrooms} غرف نوم` : "",
    p.area ? `${Math.round(p.area)} ${p.sizeUnit === "SQFT" ? "قدم²" : "م²"}` : "",
    p.price ? `${Math.round(p.price).toLocaleString("en-US")} ${p.currency === "USD" ? "دولار" : "ر.ق"}${isRent ? " شهريًا" : ""}` : "",
    "من وسيط موثّق الرخصة على نيرو فايندر."
  ].filter(Boolean);
  const out = parts.join(" · ");
  return out.length > 160 ? out.slice(0, 157).trimEnd() + "…" : out;
}
