// Pictures other websites can show that lead back here: a badge for an agent or company ("Verified on Nerou Finder") and a live
// "typical rent in <area>" card. Each is a plain image inside a plain link: no scripts and no frames on anyone's site. The image is
// drawn on request, so it always says what is true now - a badge stops saying "verified" the moment the account is not.
//
// Search engines' rules on links: a link inside a widget that spreads across many sites must not try to earn ranking, so the
// price card's link is marked nofollow and names only the brand. The profile badge is the owner's own "find me here" link.

import type { Lang } from "./seo.js";

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const FONT = "font-family=\"Segoe UI, Tahoma, Arial, sans-serif\"";

function frame(width: number, height: number, label: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">` +
    `<title>${esc(label)}</title><rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="10" fill="#ffffff" stroke="#137a9e" stroke-width="1.5"/>${body}</svg>`;
}

/** One line of text starting at the reading side: the left in English, the right in Arabic. */
function line(text: string, o: { x: number; y: number; size: number; color: string; bold?: boolean; ar: boolean; width: number }): string {
  const x = o.ar ? o.width - o.x : o.x;
  return `<text x="${x}" y="${o.y}" ${FONT} font-size="${o.size}"${o.bold ? " font-weight=\"700\"" : ""} fill="${o.color}"${o.ar ? " direction=\"rtl\"" : ""} text-anchor="start">${esc(text)}</text>`;
}

export const PROFILE_BADGE = { width: 230, height: 60 };

export function profileBadgeSvg(verified: boolean, lang: Lang): string {
  const ar = lang === "ar";
  const { width, height } = PROFILE_BADGE;
  const top = verified ? (ar ? "موثّق على" : "Verified on") : (ar ? "تجدوننا على" : "Find us on");
  const cx = ar ? width - 31 : 31;
  const mark = verified
    ? `<circle cx="${cx}" cy="30" r="16" fill="#137a9e"/><path d="M${cx - 7} 30.5l5 5 9-10" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`
    : `<circle cx="${cx}" cy="30" r="16" fill="#ee8049"/><circle cx="${cx}" cy="30" r="5" fill="#ffffff"/>`;
  // the brand is written in Latin letters in both languages, so in Arabic it simply ends at the right edge of the text
  const brand = `<text x="${ar ? width - 58 : 58}" y="45" ${FONT} font-size="17" font-weight="700" fill="#137a9e" text-anchor="${ar ? "end" : "start"}">Nerou Finder</text>`;
  return frame(width, height, `${top} Nerou Finder`, mark + line(top, { x: 58, y: 25, size: 12, color: "#5b6b73", ar, width }) + brand);
}

export const PRICE_BADGE = { width: 300, height: 118 };

export interface PriceBadge { deal: "RENT" | "SALE"; area: string; figure: string; count: number; updated: string | null }

export function priceBadgeSvg(b: PriceBadge, lang: Lang): string {
  const ar = lang === "ar";
  const { width } = PRICE_BADGE;
  const rent = b.deal === "RENT";
  const heading = ar ? `${rent ? "الإيجار المعتاد" : "سعر البيع المعتاد"} في ${b.area}` : `Typical ${rent ? "rent" : "asking price"} in ${b.area}`;
  const figure = `${b.figure}${rent ? (ar ? " شهرياً" : " / month") : ""}`;
  const basis = ar ? `من ${b.count} عقاراً معروضاً${b.updated ? ` · حتى ${b.updated}` : ""}` : `From ${b.count} live listings${b.updated ? ` · as of ${b.updated}` : ""}`;
  const o = { x: 16, ar, width };
  return frame(width, PRICE_BADGE.height, `${heading}: ${figure}`,
    line(heading.length > 44 ? `${heading.slice(0, 43)}…` : heading, { ...o, y: 27, size: 13, color: "#1c2b33", bold: true }) +
    line(figure, { ...o, y: 59, size: 23, color: "#137a9e", bold: true }) +
    line(basis, { ...o, y: 82, size: 11, color: "#5b6b73" }) +
    line("Nerou Finder · neroufinder.com", { ...o, y: 103, size: 11, color: "#ee8049", bold: true }));
}

const attr = (s: string) => esc(s);
const localized = (path: string, lang: Lang) => (lang === "ar" ? `/ar${path}` : path);

/** The code an agent or company pastes into their own website or email signature. */
export function profileBadgeSnippet(origin: string, kind: "agents" | "agencies", slug: string, lang: Lang): string {
  const href = `${origin}${localized(`/${kind}/${slug}`, lang)}`;
  const src = `${origin}/badge/${kind}/${slug}.svg${lang === "ar" ? "?lang=ar" : ""}`;
  return `<a href="${attr(href)}"><img src="${attr(src)}" alt="Nerou Finder" width="${PROFILE_BADGE.width}" height="${PROFILE_BADGE.height}"></a>`;
}

/** The code a blog or website pastes to show an area's typical rent or price, kept up to date by itself. */
export function priceBadgeSnippet(origin: string, deal: "RENT" | "SALE", slug: string, reportPath: string, lang: Lang): string {
  const href = `${origin}${localized(reportPath, lang)}`;
  const src = `${origin}/badge/price/${deal === "RENT" ? "rent" : "sale"}-${slug}.svg${lang === "ar" ? "?lang=ar" : ""}`;
  return `<a href="${attr(href)}" rel="nofollow"><img src="${attr(src)}" alt="Nerou Finder" width="${PRICE_BADGE.width}" height="${PRICE_BADGE.height}"></a>`;
}
