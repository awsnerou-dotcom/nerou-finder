// Turns the landing-page data from seo.ts into HTML a search engine can read without running any
// JavaScript: the head tags (title, description, canonical, language alternates, structured data)
// and a plain semantic body (heading, text, listings, links, FAQ). The app then loads over the top
// and takes over for people.

import type { Property } from "../types.js";
import type { Lang, Landing, LandingText } from "./seo.js";
import { SITE_NAME, SITE_NAME_AR, withLang } from "./seo.js";
import type { PublicProfile } from "./publicProfile.js";
import { bedroomsLabel, qar, roundedFigure } from "./priceReports.js";
import type { PriceReport, ReportText } from "./priceReports.js";

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** JSON for a <script type="application/ld+json">: "<" is escaped so listing text can never close the tag. */
export function jsonLdScript(data: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

export const absoluteUrl = (origin: string, pathOrUrl: string) => (/^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${origin}${pathOrUrl}`);

// ---------------------------------------------------------------------------------------------
// Head tags
// ---------------------------------------------------------------------------------------------

export interface HeadOptions {
  lang: Lang;
  title: string; // plain text, escaped here
  description: string;
  canonical: string; // absolute
  /** English and Arabic versions of this page (absolute URLs); omit a side that does not exist. */
  alternates?: { en?: string; ar?: string };
  noindex?: boolean;
  image?: string; // absolute
  jsonLd?: unknown[];
}

const replaceAll = (html: string, re: RegExp, to: string) => html.replace(re, () => to);

/**
 * Rewrites the shell's head for one page. Tags the shell already has are replaced in place;
 * robots, language alternates and structured data are added.
 */
export function applyHead(html: string, o: HeadOptions): string {
  const title = esc(o.title);
  const desc = esc(o.description);
  const url = esc(o.canonical);
  let out = html;
  out = out.replace(/<html lang="[^"]*"[^>]*>/, () => `<html lang="${o.lang}" dir="${o.lang === "ar" ? "rtl" : "ltr"}">`);
  out = replaceAll(out, /<title>[^<]*<\/title>/, `<title>${title}</title>`);
  out = replaceAll(out, /<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${desc}" />`);
  out = replaceAll(out, /<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${url}" />`);
  out = replaceAll(out, /<meta property="og:url" content="[^"]*"\s*\/?>/g, `<meta property="og:url" content="${url}" />`);
  out = replaceAll(out, /<meta name="twitter:url" content="[^"]*"\s*\/?>/g, `<meta name="twitter:url" content="${url}" />`);
  out = replaceAll(out, /<meta property="og:title" content="[^"]*"\s*\/?>/g, `<meta property="og:title" content="${title}" />`);
  out = replaceAll(out, /<meta name="twitter:title" content="[^"]*"\s*\/?>/g, `<meta name="twitter:title" content="${title}" />`);
  out = replaceAll(out, /<meta property="og:description" content="[^"]*"\s*\/?>/g, `<meta property="og:description" content="${desc}" />`);
  out = replaceAll(out, /<meta name="twitter:description" content="[^"]*"\s*\/?>/g, `<meta name="twitter:description" content="${desc}" />`);
  out = replaceAll(out, /<meta property="og:locale" content="[^"]*"\s*\/?>/, `<meta property="og:locale" content="${o.lang === "ar" ? "ar_QA" : "en_US"}" />`);
  out = replaceAll(out, /<meta property="og:locale:alternate" content="[^"]*"\s*\/?>/, `<meta property="og:locale:alternate" content="${o.lang === "ar" ? "en_US" : "ar_QA"}" />`);
  if (o.image) {
    const img = esc(o.image);
    out = replaceAll(out, /<meta property="og:image" content="[^"]*"\s*\/?>/g, `<meta property="og:image" content="${img}" />`);
    out = replaceAll(out, /<meta name="twitter:image" content="[^"]*"\s*\/?>/g, `<meta name="twitter:image" content="${img}" />`);
    out = out.replace(/\s*<meta property="og:image:(?:width|height)" content="[^"]*"\s*\/?>/g, "");
  }

  const extra: string[] = [];
  extra.push(o.noindex ? `<meta name="robots" content="noindex,follow" />` : `<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1" />`);
  if (o.alternates && (o.alternates.en || o.alternates.ar)) {
    if (o.alternates.en) extra.push(`<link rel="alternate" hreflang="en" href="${esc(o.alternates.en)}" />`);
    if (o.alternates.ar) extra.push(`<link rel="alternate" hreflang="ar" href="${esc(o.alternates.ar)}" />`);
    extra.push(`<link rel="alternate" hreflang="x-default" href="${esc(o.alternates.en || o.alternates.ar!)}" />`);
  }
  for (const ld of o.jsonLd || []) extra.push(jsonLdScript(ld));
  const block = extra.join("\n    ");
  return out.includes("</head>") ? out.replace("</head>", () => `    ${block}\n  </head>`) : out + block;
}

/** Puts server-rendered content into the empty app root. The app replaces it when it loads. */
export function applyRootContent(html: string, content: string): string {
  const withRoot = html.replace(/<div id="root"><\/div>/, () => `<div id="root" data-ssr="1">${content}</div>`);
  // The shell's generic English no-JavaScript text (in the body) would add a second, unrelated H1 to
  // this page. Only the body's is removed: the head's <noscript> loads the fonts for no-JS visitors.
  const at = withRoot.indexOf("<body");
  if (at < 0) return withRoot;
  return withRoot.slice(0, at) + withRoot.slice(at).replace(/\s*<noscript>[\s\S]*?<\/noscript>/, "");
}

// ---------------------------------------------------------------------------------------------
// Landing page body
// ---------------------------------------------------------------------------------------------

const money = (p: Property) => {
  const cur = p.currency || "QAR";
  const n = Math.round(p.price).toLocaleString("en-US");
  const tx = String(p.transactionType);
  const isRent = tx.includes("RENT") || tx.includes("LEASE");
  const per = isRent ? ({ MONTHLY: "/month", YEARLY: "/year", WEEKLY: "/week", DAILY: "/day" } as Record<string, string>)[p.rentalPeriod || "MONTHLY"] : "";
  return `${cur} ${n}${per}`;
};

export function listingCardHtml(p: Property, lang: Lang): string {
  const ar = lang === "ar";
  const img = p.images && p.images[0];
  const bits = [
    money(p),
    p.bedrooms === 0 ? (ar ? "استوديو" : "Studio") : typeof p.bedrooms === "number" ? `${p.bedrooms} ${ar ? "غرف نوم" : "bd"}` : "",
    typeof p.bathrooms === "number" && p.bathrooms > 0 ? `${p.bathrooms} ${ar ? "حمامات" : "ba"}` : "",
    p.area ? `${Math.round(p.area)} ${p.sizeUnit === "SQFT" ? (ar ? "قدم²" : "sqft") : (ar ? "م²" : "sqm")}` : "",
    p.district || ""
  ].filter(Boolean).join(" · ");
  return `<article>
      <a href="${esc(withLang(`/properties/${p.id}`, lang))}">${img ? `<img src="${esc(img)}" alt="${esc(`${(p.title || "").trim()} - ${p.district || ""}`)}" width="320" height="220" loading="lazy" />` : ""}</a>
      <h3><a href="${esc(withLang(`/properties/${p.id}`, lang))}">${esc((p.title || "").trim())}</a></h3>
      <p>${esc(bits)}</p>
    </article>`;
}

export interface LandingBodyInput {
  landing: Landing;
  text: LandingText;
  lang: Lang;
  related: { path: string; label: string }[];
  areaGuide?: { slug: string; title: string };
  otherLang?: { path: string; label: string };
  listingLimit?: number;
}

export function landingBodyHtml(i: LandingBodyInput): string {
  const { landing, text, lang } = i;
  const ar = lang === "ar";
  const shown = landing.listings.slice(0, i.listingLimit ?? 24);
  return `<main dir="${ar ? "rtl" : "ltr"}" style="max-width:1100px;margin:0 auto;padding:16px;font-family:system-ui,sans-serif">
    <nav aria-label="${ar ? "مسار التنقل" : "Breadcrumb"}"><ol style="list-style:none;display:flex;gap:8px;padding:0;flex-wrap:wrap">${text.breadcrumbs.map(b => `<li><a href="${esc(withLang(b.path, lang))}">${esc(b.name)}</a></li>`).join("<li aria-hidden=\"true\">/</li>")}</ol></nav>
    <h1>${esc(text.h1)}</h1>
    <p>${esc(text.intro)}</p>
    ${i.areaGuide ? `<p><a href="${esc(withLang(`/areas/${i.areaGuide.slug}`, lang))}">${esc(i.areaGuide.title)}</a></p>` : ""}
    <section aria-label="${ar ? "الإعلانات" : "Listings"}" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px">
    ${shown.map(p => listingCardHtml(p, lang)).join("\n    ")}
    </section>
    ${landing.listings.length > shown.length ? `<p>${ar ? `يعرض ${shown.length} من ${landing.listings.length} إعلانًا.` : `Showing ${shown.length} of ${landing.listings.length} listings.`}</p>` : ""}
    <section><h2>${ar ? "أسئلة شائعة" : "Frequently asked questions"}</h2>
    ${text.faq.map(f => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join("\n    ")}
    </section>
    ${i.related.length ? `<section><h2>${ar ? "عمليات بحث ذات صلة" : "Related searches"}</h2><ul>${i.related.map(r => `<li><a href="${esc(withLang(r.path, lang))}">${esc(r.label)}</a></li>`).join("")}</ul></section>` : ""}
    ${i.otherLang ? `<p><a href="${esc(i.otherLang.path)}" hreflang="${ar ? "en" : "ar"}">${esc(i.otherLang.label)}</a></p>` : ""}
  </main>`;
}

// ---------------------------------------------------------------------------------------------
// Structured data
// ---------------------------------------------------------------------------------------------

export function landingJsonLd(input: { landing: Landing; text: LandingText; lang: Lang; origin: string }): unknown[] {
  const { landing, text, lang, origin } = input;
  const url = `${origin}${withLang(landing.path, lang)}`;
  const items = landing.listings.slice(0, 24).map((p, idx) => ({
    "@type": "ListItem",
    position: idx + 1,
    url: `${origin}${withLang(`/properties/${p.id}`, lang)}`,
    name: (p.title || "").trim(),
    ...(p.images && p.images[0] ? { image: absoluteUrl(origin, p.images[0]) } : {})
  }));
  return [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      "@id": `${url}#page`,
      url,
      name: text.h1,
      description: text.description,
      inLanguage: lang,
      isPartOf: { "@id": `${origin}/#website` },
      mainEntity: { "@type": "ItemList", numberOfItems: landing.listings.length, itemListElement: items }
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: text.breadcrumbs.map((b, idx) => ({ "@type": "ListItem", position: idx + 1, name: b.name, item: `${origin}${withLang(b.path, lang)}` }))
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: text.faq.map(f => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } }))
    }
  ];
}

export const brandFor = (lang: Lang) => (lang === "ar" ? SITE_NAME_AR : SITE_NAME);

// ---------------------------------------------------------------------------------------------
// Other pages: a property, an area guide, the home page, the plain pages
// ---------------------------------------------------------------------------------------------

const wrap = (lang: Lang, inner: string) =>
  `<main dir="${lang === "ar" ? "rtl" : "ltr"}" style="max-width:1100px;margin:0 auto;padding:16px;font-family:system-ui,sans-serif">${inner}</main>`;

export function linkList(items: { path: string; label: string }[], lang: Lang): string {
  return `<ul>${items.map(i => `<li><a href="${esc(withLang(i.path, lang))}">${esc(i.label)}</a></li>`).join("")}</ul>`;
}

type Crumb = { name: string; path: string };

const breadcrumbNav = (crumbs: Crumb[], lang: Lang) =>
  crumbs.length < 2 ? "" : `<nav aria-label="${lang === "ar" ? "مسار التنقل" : "Breadcrumb"}"><ol style="list-style:none;display:flex;gap:8px;padding:0;flex-wrap:wrap">${crumbs.map(b => `<li><a href="${esc(withLang(b.path, lang))}">${esc(b.name)}</a></li>`).join("<li aria-hidden=\"true\">/</li>")}</ol></nav>`;

/** schema.org breadcrumb trail; every step is a real page of this site. */
export function breadcrumbJsonLd(crumbs: Crumb[], lang: Lang, origin: string): unknown {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((b, idx) => ({ "@type": "ListItem", position: idx + 1, name: b.name, item: `${origin}${withLang(b.path, lang)}` }))
  };
}

export function propertyBodyHtml(p: Property, lang: Lang, links: { path: string; label: string }[], crumbs: Crumb[] = []): string {
  const ar = lang === "ar";
  const specs = [
    money(p),
    p.bedrooms === 0 ? (ar ? "استوديو" : "Studio") : typeof p.bedrooms === "number" ? `${p.bedrooms} ${ar ? "غرف نوم" : "bedrooms"}` : "",
    typeof p.bathrooms === "number" && p.bathrooms > 0 ? `${p.bathrooms} ${ar ? "حمامات" : "bathrooms"}` : "",
    p.area ? `${Math.round(p.area)} ${p.sizeUnit === "SQFT" ? (ar ? "قدم²" : "sqft") : (ar ? "م²" : "sqm")}` : "",
    [p.district, p.city].filter(Boolean).join(", ")
  ].filter(Boolean).join(" · ");
  const imgs = (p.images || []).slice(0, 6);
  // each photo says which one it is, so a page of identical alt texts does not look stuffed
  const altFor = (i: number) => `${(p.title || "").trim()} - ${p.district || ""}${i > 0 ? ` - ${ar ? "صورة" : "photo"} ${i + 1}` : ""}`;
  return wrap(lang, `
    ${breadcrumbNav(crumbs, lang)}
    <h1>${esc((p.title || "").trim())}</h1>
    <p>${esc(specs)}</p>
    ${imgs.map((src, i) => `<img src="${esc(src)}" alt="${esc(altFor(i))}" width="480" height="320" loading="lazy" />`).join("")}
    <p>${esc((p.description || "").replace(/\s+/g, " ").trim().slice(0, 1500))}</p>
    ${links.length ? `<h2>${ar ? "عقارات مشابهة" : "More like this"}</h2>${linkList(links, lang)}` : ""}`);
}

export function areaBodyHtml(i: {
  title: string; overview: string; highlights: string[]; lang: Lang; links: { path: string; label: string }[];
  crumbs?: Crumb[];
  /** further groups of links (prices here, search in all Qatar, other areas...), each under its own heading */
  sections?: { heading: string; links: { path: string; label: string }[] }[];
}): string {
  const ar = i.lang === "ar";
  return wrap(i.lang, `
    ${breadcrumbNav(i.crumbs || [], i.lang)}
    <h1>${esc(i.title)}</h1>
    <p>${esc(i.overview)}</p>
    ${i.highlights.length ? `<h2>${ar ? "أبرز المعالم" : "Highlights"}</h2><ul>${i.highlights.map(h => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}
    ${i.links.length ? `<h2>${ar ? "العقارات المتاحة في هذه المنطقة" : "Properties in this area"}</h2>${linkList(i.links, i.lang)}` : ""}
    ${(i.sections || []).filter(s => s.links.length).map(s => `<h2>${esc(s.heading)}</h2>${linkList(s.links, i.lang)}`).join("\n    ")}`);
}

export function homeBodyHtml(i: {
  lang: Lang; h1: string; intro: string; popular: { path: string; label: string }[]; areas: { path: string; label: string }[]; pages: { path: string; label: string }[];
}): string {
  const ar = i.lang === "ar";
  return wrap(i.lang, `
    <h1>${esc(i.h1)}</h1>
    <p>${esc(i.intro)}</p>
    ${i.popular.length ? `<h2>${ar ? "عمليات بحث شائعة" : "Popular searches"}</h2>${linkList(i.popular, i.lang)}` : ""}
    <h2>${ar ? "أدلة المناطق" : "Area guides"}</h2>${linkList(i.areas, i.lang)}
    <h2>${ar ? "صفحات" : "Pages"}</h2>${linkList(i.pages, i.lang)}`);
}

export function simpleBodyHtml(i: { lang: Lang; h1: string; intro: string; links: { path: string; label: string }[] }): string {
  return wrap(i.lang, `<h1>${esc(i.h1)}</h1><p>${esc(i.intro)}</p>${i.links.length ? linkList(i.links, i.lang) : ""}`);
}

/** hreflang pair + robots for a page whose head was already written (used on the English originals). */
export function addAlternates(html: string, alts: { en?: string; ar?: string }, robots?: string): string {
  const parts: string[] = [];
  if (robots) parts.push(`<meta name="robots" content="${esc(robots)}" />`);
  if (alts.en) parts.push(`<link rel="alternate" hreflang="en" href="${esc(alts.en)}" />`);
  if (alts.ar) parts.push(`<link rel="alternate" hreflang="ar" href="${esc(alts.ar)}" />`);
  if (alts.en || alts.ar) parts.push(`<link rel="alternate" hreflang="x-default" href="${esc(alts.en || alts.ar!)}" />`);
  const block = parts.join("\n    ");
  return html.includes("</head>") ? html.replace("</head>", () => `    ${block}\n  </head>`) : html + block;
}

// ---------------------------------------------------------------------------------------------
// Agent and agency profile pages
// ---------------------------------------------------------------------------------------------

/** The readable content of a profile page: who they are, their live listings, their approved reviews, their team. */
export function profileBodyHtml(p: PublicProfile, lang: Lang): string {
  const ar = lang === "ar";
  const name = ar && p.nameAr ? p.nameAr : p.name;
  const sub = ar ? p.subtitle.ar : p.subtitle.en;
  const badge = ar ? p.verifiedLabelAr : p.verifiedLabel;
  return wrap(lang, `
    <h1>${esc(name)}</h1>
    <p>${esc(sub)}${p.verified ? ` · ${esc(badge || (ar ? "موثّق" : "Verified"))}` : ""}</p>
    ${p.image ? `<img src="${esc(p.image)}" alt="${esc(name)}" width="120" height="120" />` : ""}
    ${p.bio ? `<p>${esc(p.bio.replace(/\s+/g, " ").trim().slice(0, 1200))}</p>` : ""}
    ${p.specialties.length ? `<p>${ar ? "التخصصات: " : "Specialities: "}${esc(p.specialties.join(", "))}</p>` : ""}
    ${p.languages.length ? `<p>${ar ? "اللغات: " : "Languages: "}${esc(p.languages.join(", "))}</p>` : ""}
    ${p.rating.count > 0 ? `<p>${ar ? `التقييم ${p.rating.average} من 5 (${p.rating.count} تقييم)` : `Rated ${p.rating.average} out of 5 from ${p.rating.count} review${p.rating.count === 1 ? "" : "s"}`}</p>` : ""}
    ${p.listings.length ? `<h2>${ar ? "العقارات المنشورة" : "Live listings"}</h2><section style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px">${p.listings.slice(0, 24).map(l => listingCardHtml(l, lang)).join("")}</section>` : ""}
    ${p.reviews.length ? `<h2>${ar ? "آراء العملاء" : "Client reviews"}</h2>${p.reviews.slice(0, 10).map(r => `<blockquote><p>${"★".repeat(Math.max(1, Math.min(5, Math.round(r.rating))))} ${esc(r.comment)}</p><footer>${esc(r.reviewerName)}</footer></blockquote>`).join("")}` : ""}
    ${p.team && p.team.length ? `<h2>${ar ? "فريق العمل" : "Team"}</h2><ul>${p.team.map(t => `<li><a href="${esc(withLang(`/agents/${t.slug}`, lang))}">${esc(t.name)}</a></li>`).join("")}</ul>` : ""}
    ${p.org ? `<p><a href="${esc(withLang(`/agencies/${p.org.slug}`, lang))}">${esc(p.org.name)}</a></p>` : ""}`);
}

/** schema.org data for a profile; the rating appears only when there are real approved reviews. */
export function profileJsonLd(p: PublicProfile, o: { origin: string; url: string; lang: Lang }): unknown {
  const name = o.lang === "ar" && p.nameAr ? p.nameAr : p.name;
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "RealEstateAgent",
    name,
    url: o.url,
    areaServed: { "@type": "Country", name: "Qatar" },
    ...(p.image ? { image: absoluteUrl(o.origin, p.image) } : {}),
    ...(p.bio ? { description: p.bio.replace(/\s+/g, " ").trim().slice(0, 300) } : {}),
    ...(p.kind === "agents" && p.org ? { worksFor: { "@type": "Organization", name: p.org.name } } : {}),
    ...(p.website ? { sameAs: [p.website] } : {}),
    ...(p.rating.count > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: p.rating.average, reviewCount: p.rating.count, bestRating: 5, worstRating: 1 } } : {})
  };
  return data;
}

// ---------------------------------------------------------------------------------------------
// Price report pages ("Average rent in Lusail")
// ---------------------------------------------------------------------------------------------

/** The readable content of a price report: the figures, the bedroom table, the cheapest listings, the answers and the links. */
export function reportBodyHtml(i: {
  report: PriceReport;
  text: ReportText;
  lang: Lang;
  /** the cheapest live listings, in full, for the cards */
  listings: Property[];
  related: { path: string; label: string }[];
  links: { path: string; label: string }[];
}): string {
  const { report: r, text, lang } = i;
  const ar = lang === "ar";
  const rent = r.deal === "RENT";
  const per = rent ? (ar ? " شهرياً" : " / month") : "";
  const fig = (n: number) => `${qar(roundedFigure(r.deal, n))}${per}`;
  return `<main dir="${ar ? "rtl" : "ltr"}" style="max-width:1100px;margin:0 auto;padding:16px;font-family:system-ui,sans-serif">
    <nav aria-label="${ar ? "مسار التنقل" : "Breadcrumb"}"><ol style="list-style:none;display:flex;gap:8px;padding:0;flex-wrap:wrap">${text.breadcrumbs.map(b => `<li><a href="${esc(withLang(b.path, lang))}">${esc(b.name)}</a></li>`).join("<li aria-hidden=\"true\">/</li>")}</ol></nav>
    <h1>${esc(text.h1)}</h1>
    <p>${esc(text.intro)}</p>
    <h2>${ar ? "الأرقام الأساسية" : "Key figures"}</h2>
    <ul>
      <li>${ar ? "المعتاد" : "Typical"}: ${esc(fig(r.median))}</li>
      <li>${ar ? "المتوسط الحسابي" : "Average"}: ${esc(fig(r.average))}</li>
      <li>${ar ? "المدى المعتاد" : "Usual range"}: ${esc(fig(r.p25))} - ${esc(fig(r.p75))}</li>
      <li>${ar ? "الأدنى والأعلى" : "Lowest and highest"}: ${esc(fig(r.min))} - ${esc(fig(r.max))}</li>
      <li>${ar ? "عدد الإعلانات" : "Live listings"}: ${r.count}</li>
    </ul>
    ${r.byBedrooms.length ? `<h2>${ar ? (rent ? "الإيجار حسب عدد الغرف" : "السعر حسب عدد الغرف") : (rent ? "Rent by number of bedrooms" : "Price by number of bedrooms")}</h2>
    <table><thead><tr><th>${ar ? "الغرف" : "Bedrooms"}</th><th>${ar ? "المعتاد" : "Typical"}</th><th>${ar ? "من - إلى" : "Range"}</th><th>${ar ? "الإعلانات" : "Listings"}</th></tr></thead><tbody>
    ${r.byBedrooms.map(b => `<tr><td>${esc(bedroomsLabel(b.bedrooms, lang))}</td><td>${esc(fig(b.median))}</td><td>${esc(fig(b.min))} - ${esc(fig(b.max))}</td><td>${b.count}</td></tr>`).join("\n    ")}
    </tbody></table>` : ""}
    ${i.listings.length ? `<h2>${ar ? "أرخص المعروض الآن" : "Cheapest available now"}</h2><section style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px">${i.listings.map(l => listingCardHtml(l, lang)).join("")}</section>` : ""}
    <p><a href="${esc(withLang("/price-check", lang))}">${ar ? "هل السعر الذي عُرض عليك عادل؟ افحصه مجاناً" : "Was the price you were offered fair? Check it for free"}</a></p>
    <h2>${ar ? "أسئلة شائعة" : "Frequently asked questions"}</h2>
    ${text.faq.map(f => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join("\n    ")}
    ${i.links.length ? `<section><h2>${ar ? "ابحث في العقارات" : "Browse listings"}</h2>${linkList(i.links, lang)}</section>` : ""}
    ${i.related.length ? `<section><h2>${ar ? (r.segment ? "تقارير أسعار ذات صلة" : "مناطق أخرى") : (r.segment ? "Related price reports" : "Other areas")}</h2>${linkList(i.related, lang)}</section>` : ""}
    <p>${ar ? "الأرقام من الإعلانات المنشورة الآن على نيرو فايندر، وهي أسعار معروضة وليست صفقات مكتملة." : "Figures come from the listings live now on Nerou Finder. They are asking prices, not completed deals."}${r.updated ? ` ${ar ? "آخر تحديث" : "Last updated"}: ${esc(r.updated)}.` : ""}</p>
  </main>`;
}

/** FAQ and breadcrumb structured data for a price report. */
export function reportJsonLd(i: { text: ReportText; lang: Lang; origin: string; url: string; updated: string | null }): unknown[] {
  return [
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: i.text.faq.map(f => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } }))
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: i.text.breadcrumbs.map((b, n) => ({ "@type": "ListItem", position: n + 1, name: b.name, item: `${i.origin}${withLang(b.path, i.lang)}` }))
    },
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: i.text.title,
      url: i.url,
      inLanguage: i.lang,
      ...(i.updated ? { dateModified: i.updated } : {})
    }
  ];
}
