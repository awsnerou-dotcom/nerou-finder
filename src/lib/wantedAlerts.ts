// "Tell me when one is listed". A visitor whose search finds nothing leaves an email address (and agrees to be written to); when a
// matching home is published we send ONE email and the alert ends. Nothing is sent before the address is confirmed from a link in the
// first email, and every email carries a stop link. Pure functions (text and data in, text and data out), unit tested; server.ts keeps the
// file and sends the mail.

import { ListingStatus, PropertyType, TransactionType } from "../types.js";
import type { Property } from "../types.js";
import type { EmailParts } from "./onboardingEmails.js";
import { areaSlug } from "./seo.js";
import { esc } from "./seoHtml.js";

export type WantedLang = "en" | "ar";

export interface WantedCriteria {
  transactionType?: string;
  propertyType?: string;
  /** an area and the districts under it */
  districts?: string[];
  bedrooms?: number;
  minBedrooms?: number;
  minPrice?: number;
  maxPrice?: number;
}

/** A browser's push address for one device (what the browser gave the page when the visitor allowed notifications). */
export interface PushSub { endpoint: string; keys: { p256dh: string; auth: string } }

/** Only the push services the browsers themselves use: the server will post to this address, so it must never be an address of someone's choosing. */
const PUSH_HOSTS = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];
const B64URL = /^[A-Za-z0-9_-]{8,200}={0,2}$/;

export function cleanPushSubscription(input: unknown): PushSub | null {
  const src = (input && typeof input === "object" ? input : {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof src.endpoint !== "string" || src.endpoint.length > 700) return null;
  let url: URL;
  try { url = new URL(src.endpoint); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
  if (!PUSH_HOSTS.some(h => url.hostname === h || url.hostname.endsWith(`.${h}`))) return null;
  const p256dh = src.keys?.p256dh, auth = src.keys?.auth;
  if (typeof p256dh !== "string" || typeof auth !== "string" || !B64URL.test(p256dh) || !B64URL.test(auth)) return null;
  return { endpoint: src.endpoint, keys: { p256dh, auth } };
}

export interface WantedAlert {
  id: string;
  /** an alert can reach the visitor by email, by a notification on their device, or both */
  email?: string;
  push?: PushSub;
  lang: WantedLang;
  criteria: WantedCriteria;
  /** the secret in the confirm and stop links */
  token: string;
  createdAt: string;
  confirmedAt?: string;
  notifiedAt?: string;
}

export interface WantedStore {
  alerts: WantedAlert[];
  /** ids of the homes already looked at: only a home that is new since the last look can trigger an email */
  seen: string[];
  primed?: boolean;
}

export const MAX_ALERTS_PER_EMAIL = 3;
export const MAX_ALERTS_TOTAL = 5000;
/** an address that never confirmed is forgotten after this long; a finished alert too (we keep no one's address longer than needed) */
export const UNCONFIRMED_DAYS = 7;
export const FINISHED_DAYS = 30;

const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 && n < 1e10 ? n : undefined;
};

export function validEmail(raw: unknown): string | null {
  const s = String(raw ?? "").trim().toLowerCase();
  return s.length <= 120 && /^[^\s@<>"',;()[\]]+@[^\s@<>"',;()[\]]+\.[a-z]{2,}$/.test(s) ? s : null;
}

/** Only what the search page itself can ask for; anything else is dropped. null when it would match nearly everything. */
export function cleanCriteria(input: unknown): WantedCriteria | null {
  const src = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const c: WantedCriteria = {};
  if (typeof src.transactionType === "string" && (Object.values(TransactionType) as string[]).includes(src.transactionType)) c.transactionType = src.transactionType;
  if (typeof src.propertyType === "string" && (Object.values(PropertyType) as string[]).includes(src.propertyType)) c.propertyType = src.propertyType;
  const d = (Array.isArray(src.districts) ? src.districts : []).map(x => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 12);
  if (d.length) c.districts = d;
  const beds = num(src.bedrooms); if (beds !== undefined && beds <= 20) c.bedrooms = beds;
  const minBeds = num(src.minBedrooms); if (minBeds !== undefined && minBeds <= 20) c.minBedrooms = minBeds;
  const lo = num(src.minPrice); if (lo !== undefined && lo > 0) c.minPrice = lo;
  const hi = num(src.maxPrice); if (hi !== undefined && hi > 0) c.maxPrice = hi;
  // "any home at all" is not a search: it needs a deal, a kind of home or a place
  return c.transactionType || c.propertyType || c.districts ? c : null;
}

/** The same rules the public search applies, so an alert fires for exactly the homes the search page would show. */
export function matchesWanted(p: Property, c: WantedCriteria): boolean {
  if (p.listingStatus !== ListingStatus.PUBLISHED) return false;
  if (c.transactionType && p.transactionType !== c.transactionType) return false;
  if (c.propertyType && p.propertyType !== c.propertyType) return false;
  if (c.districts) {
    const wanted = c.districts.map(d => d.toLowerCase());
    const slugs = new Set(wanted.map(d => areaSlug(d)).filter(Boolean));
    if (!wanted.includes((p.district || "").toLowerCase()) && !slugs.has(areaSlug(p.district || ""))) return false;
  }
  if (c.bedrooms !== undefined && p.bedrooms !== c.bedrooms) return false;
  if (c.minBedrooms !== undefined && !(p.bedrooms >= c.minBedrooms)) return false;
  if (c.minPrice !== undefined && !(p.price >= c.minPrice)) return false;
  if (c.maxPrice !== undefined && !(p.price <= c.maxPrice)) return false;
  return true;
}

const DEAL_WORDS: Record<string, { en: string; ar: string }> = {
  FOR_RENT: { en: "for rent", ar: "للإيجار" }, COMMERCIAL_LEASE: { en: "for lease", ar: "للإيجار التجاري" },
  FOR_SALE: { en: "for sale", ar: "للبيع" }, COMMERCIAL_SALE: { en: "for sale (commercial)", ar: "للبيع (تجاري)" }, LAND_SALE: { en: "land for sale", ar: "أراضٍ للبيع" },
  OFF_PLAN: { en: "off-plan", ar: "على المخطط" }
};
const TYPE_WORDS: Record<string, { en: string; ar: string }> = {
  APARTMENT: { en: "apartment", ar: "شقة" }, VILLA: { en: "villa", ar: "فيلا" }, TOWNHOUSE: { en: "townhouse", ar: "تاون هاوس" }, PENTHOUSE: { en: "penthouse", ar: "بنتهاوس" },
  COMPOUND: { en: "compound home", ar: "وحدة في مجمع" }, STUDIO: { en: "studio", ar: "استوديو" }, ROOM: { en: "room", ar: "غرفة" }, OFFICE: { en: "office", ar: "مكتب" },
  RETAIL: { en: "retail space", ar: "محل تجاري" }, SHOP: { en: "shop", ar: "محل" }, WAREHOUSE: { en: "warehouse", ar: "مستودع" }, BUILDING: { en: "building", ar: "مبنى" },
  LAND: { en: "land", ar: "أرض" }, HOTEL_APARTMENT: { en: "hotel apartment", ar: "شقة فندقية" }, COMMERCIAL: { en: "commercial property", ar: "عقار تجاري" },
  RESIDENTIAL: { en: "residential property", ar: "عقار سكني" }, FARM: { en: "farm", ar: "مزرعة" }, CHALET: { en: "chalet", ar: "شاليه" }, OTHER: { en: "property", ar: "عقار" }
};

/** The search in words: "apartment for rent in Al Sadd, 2 bedrooms, up to QAR 6,000". */
export function describeCriteria(c: WantedCriteria, lang: WantedLang): string {
  const ar = lang === "ar";
  const kind = c.propertyType ? TYPE_WORDS[c.propertyType]?.[lang] : (ar ? "عقار" : "property");
  const deal = c.transactionType ? DEAL_WORDS[c.transactionType]?.[lang] : "";
  const parts = [`${kind || (ar ? "عقار" : "property")}${deal ? ` ${deal}` : ""}`];
  if (c.districts?.length) parts[0] += ` ${ar ? "في" : "in"} ${c.districts[0]}`;
  if (c.bedrooms !== undefined) parts.push(ar ? `${c.bedrooms} غرف نوم` : `${c.bedrooms} bedroom${c.bedrooms === 1 ? "" : "s"}`);
  else if (c.minBedrooms) parts.push(ar ? `${c.minBedrooms} غرف نوم فأكثر` : `${c.minBedrooms}+ bedrooms`);
  const money = (n: number) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
  if (c.minPrice !== undefined && c.maxPrice !== undefined) parts.push(`${money(c.minPrice)} – ${money(c.maxPrice)}`);
  else if (c.maxPrice !== undefined) parts.push(ar ? `حتى ${money(c.maxPrice)}` : `up to ${money(c.maxPrice)}`);
  else if (c.minPrice !== undefined) parts.push(ar ? `من ${money(c.minPrice)}` : `from ${money(c.minPrice)}`);
  return parts.join(ar ? "، " : ", ");
}

// ---------------------------------------------------------------------------------------------
// The list of alerts
// ---------------------------------------------------------------------------------------------

const sameCriteria = (a: WantedCriteria, b: WantedCriteria) => JSON.stringify(a, Object.keys(a).sort()) === JSON.stringify(b, Object.keys(b).sort());

export type AddResult = { status: "created" | "exists"; alert: WantedAlert } | { status: "limit" | "full" };

/** Who an alert belongs to: the address, or the device when there is no address. */
const ownerOf = (a: { email?: string; push?: PushSub }) => a.email || a.push?.endpoint || "";

export function addAlert(store: WantedStore, input: { email?: string; push?: PushSub; lang: WantedLang; criteria: WantedCriteria }, now: number, token: string): AddResult {
  const owner = input.email || input.push?.endpoint || "";
  if (!owner) return { status: "full" };
  const mine = store.alerts.filter(a => ownerOf(a) === owner && !a.notifiedAt);
  const same = mine.find(a => sameCriteria(a.criteria, input.criteria));
  if (same) return { status: "exists", alert: same };
  if (mine.length >= MAX_ALERTS_PER_EMAIL) return { status: "limit" };
  if (store.alerts.length >= MAX_ALERTS_TOTAL) return { status: "full" };
  const alert: WantedAlert = {
    id: `wa-${now.toString(36)}-${token.slice(0, 6)}`, ...(input.email ? { email: input.email } : {}), ...(input.push ? { push: input.push } : {}),
    lang: input.lang, criteria: input.criteria, token, createdAt: new Date(now).toISOString(),
    // allowing notifications on the device is itself the consent; an address has to be confirmed from its email
    ...(!input.email && input.push ? { confirmedAt: new Date(now).toISOString() } : {})
  };
  store.alerts.push(alert);
  return { status: "created", alert };
}

export function confirmAlert(store: WantedStore, token: string, now: number): WantedAlert | null {
  const a = token ? store.alerts.find(x => x.token === token) : undefined;
  if (!a) return null;
  if (!a.confirmedAt) a.confirmedAt = new Date(now).toISOString();
  return a;
}

export function removeAlert(store: WantedStore, token: string): boolean {
  const before = store.alerts.length;
  if (token) store.alerts = store.alerts.filter(a => a.token !== token);
  return store.alerts.length < before;
}

/** Forgets addresses nobody confirmed and alerts that are done. */
export function tidyStore(store: WantedStore, now: number): void {
  const age = (iso: string) => (now - Date.parse(iso)) / 864e5;
  store.alerts = store.alerts.filter(a => (a.notifiedAt ? age(a.notifiedAt) < FINISHED_DAYS : a.confirmedAt ? true : age(a.createdAt) < UNCONFIRMED_DAYS));
}

/**
 * Looks at the homes published now. The first look only learns what exists (no one is mailed about old listings); after that, each
 * confirmed alert gets the homes that are new and match, once, and is finished.
 */
export function sweepStore(store: WantedStore, published: Property[], now: number): { alert: WantedAlert; homes: Property[] }[] {
  tidyStore(store, now);
  const seen = new Set(store.seen);
  const fresh = published.filter(p => !seen.has(p.id));
  store.seen = [...new Set([...store.seen, ...published.map(p => p.id)])];
  if (!store.primed) { store.primed = true; return []; }
  const out: { alert: WantedAlert; homes: Property[] }[] = [];
  for (const alert of store.alerts) {
    if (!alert.confirmedAt || alert.notifiedAt) continue;
    const homes = fresh.filter(p => matchesWanted(p, alert.criteria));
    if (homes.length === 0) continue;
    alert.notifiedAt = new Date(now).toISOString();
    out.push({ alert, homes: homes.slice(0, 5) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The two emails (English and Arabic in the same message)
// ---------------------------------------------------------------------------------------------

const bi = (en: string, ar: string) => `<p>${en}</p><p dir="rtl" style="text-align:right">${ar}</p>`;
const button = (href: string, label: string) => `<p><a href="${esc(href)}" style="display:inline-block;padding:12px 22px;background:#bf9b30;color:#000;font-weight:bold;text-decoration:none;border-radius:6px">${esc(label)}</a></p>`;

export function wantedConfirmEmail(o: { criteria: WantedCriteria; confirmUrl: string; stopUrl: string }): EmailParts {
  const en = esc(describeCriteria(o.criteria, "en"));
  const ar = esc(describeCriteria(o.criteria, "ar"));
  return {
    subject: "Confirm your property alert / أكّد تنبيه العقار",
    title: "Confirm your property alert",
    body:
      bi(`You asked us to tell you when this is listed: <strong>${en}</strong>. Press the button to switch the alert on. If it was not you, ignore this email and nothing will be sent.`,
        `طلبتَ أن نخبرك عند إدراج: <strong>${ar}</strong>. اضغط الزر لتفعيل التنبيه. إن لم تكن أنت، تجاهل هذه الرسالة ولن يُرسل لك شيء.`) +
      button(o.confirmUrl, "Confirm the alert / أكّد التنبيه") +
      bi(`<a href="${esc(o.stopUrl)}">Cancel this alert</a>`, `<a href="${esc(o.stopUrl)}">إلغاء هذا التنبيه</a>`)
  };
}

export function wantedMatchEmail(o: { criteria: WantedCriteria; homes: { title: string; price: number; district: string; url: string }[]; searchUrl: string; stopUrl: string }): EmailParts {
  const en = esc(describeCriteria(o.criteria, "en"));
  const ar = esc(describeCriteria(o.criteria, "ar"));
  const rows = o.homes.map(h => `<li><a href="${esc(h.url)}">${esc(h.title)}</a> — QAR ${Math.round(h.price).toLocaleString("en-US")}${h.district ? ` — ${esc(h.district)}` : ""}</li>`).join("");
  return {
    subject: "A property you wanted was just listed / عقار طلبته أُدرج للتو",
    title: "A property you wanted was just listed",
    body:
      bi(`Good news: something new matches your alert for <strong>${en}</strong>.`, `خبر سار: ظهر عقار جديد يطابق تنبيهك عن <strong>${ar}</strong>.`) +
      `<ul>${rows}</ul>` +
      button(o.searchUrl, "See it now / شاهده الآن") +
      bi(`This alert is now finished and we will not email you again about it. You can set a new one any time. <a href="${esc(o.stopUrl)}">Remove my address</a>`,
        `انتهى هذا التنبيه ولن نراسلك بشأنه مرة أخرى، ويمكنك إنشاء تنبيه جديد في أي وقت. <a href="${esc(o.stopUrl)}">احذف عنواني</a>`)
  };
}

/** The notification a device shows: short, in the visitor's language, opening the home (or the site when there are several). */
export function wantedPushPayload(o: { lang: WantedLang; homes: { title: string; price: number; id: string }[]; origin: string }): { title: string; body: string; url: string } {
  const ar = o.lang === "ar";
  const first = o.homes[0];
  const price = `QAR ${Math.round(first.price).toLocaleString("en-US")}`;
  return {
    title: ar ? "عقار جديد يطابق طلبك" : "A property you wanted was listed",
    body: o.homes.length > 1 ? (ar ? `${o.homes.length} عقارات جديدة تطابق بحثك` : `${o.homes.length} new properties match your search`) : `${first.title.slice(0, 80)} — ${price}`,
    url: o.homes.length === 1 ? `${o.origin}/properties/${first.id}` : o.origin
  };
}
