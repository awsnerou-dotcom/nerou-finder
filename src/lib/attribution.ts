// Where an inquiry came from. The first page of a visit is remembered in the browser's session storage (no cookie, no identifier) and
// goes with the inquiry, so "inquiries per page" is counted, not guessed. Only the page's path and the referring site's NAME are kept:
// never a query string (it can hold tokens or names) and never a full referring address.

export type Channel = "organic" | "paid" | "social" | "email" | "ai" | "referral" | "direct" | "unknown";
export const CHANNELS: Channel[] = ["organic", "paid", "social", "email", "ai", "referral", "direct", "unknown"];

export interface Touch {
  /** the first page of the visit, path only: "/villas-for-rent-in-al-markhiya" */
  landingPath: string;
  /** the site the visitor came from, name only: "www.google.com" */
  referrerHost?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  channel: Channel;
  lang: "en" | "ar";
  firstTouchAt: string;
}

const SEARCH = /(^|\.)(google|bing|yahoo|duckduckgo|yandex|baidu|ecosia|brave|startpage|qwant)\.[a-z.]+$/;
const SOCIAL = /(^|\.)(facebook|instagram|fb|twitter|x|t|linkedin|lnkd|tiktok|youtube|youtu|whatsapp|wa|snapchat|pinterest|telegram|reddit)\.(com|me|co|be|in|ly|net|org)$/;
const AI = /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|copilot\.microsoft\.com|you\.com|phind\.com)$/;
const PAID_MEDIUM = /^(cpc|ppc|paid|paidsearch|paid-search|display|banner|cpm|ads?)$/i;

export function classifyChannel(p: { referrerHost?: string; utmMedium?: string; utmSource?: string; campaignId?: boolean; ownHost?: string }): Channel {
  const medium = (p.utmMedium || "").toLowerCase();
  const host = (p.referrerHost || "").toLowerCase();
  if (p.campaignId || PAID_MEDIUM.test(medium)) return "paid";
  if (medium === "email" || medium === "newsletter") return "email";
  if (medium === "social" || medium === "social-media") return "social";
  if (AI.test(host)) return "ai";
  if (SEARCH.test(host) && !(p.utmSource && medium && medium !== "organic")) return "organic";
  if (SOCIAL.test(host)) return "social";
  if (host && (!p.ownHost || host.replace(/^www\./, "") !== p.ownHost.replace(/^www\./, ""))) return "referral";
  if (p.utmSource) return "referral";
  return "direct";
}

const UTM = /^[A-Za-z0-9 _.\-+:@|/]{1,80}$/;
const cleanUtm = (v: unknown): string | undefined => (typeof v === "string" && UTM.test(v.trim()) ? v.trim() : undefined);

/** Builds the first touch from a page address and a referrer. Never throws. */
export function parseTouch(href: string, referrer: string, now: Date = new Date()): Touch | undefined {
  let page: URL;
  try { page = new URL(href); } catch { return undefined; }
  let referrerHost: string | undefined;
  try { if (referrer) referrerHost = new URL(referrer).hostname.toLowerCase(); } catch { /* no usable referrer */ }
  if (referrerHost && referrerHost === page.hostname.toLowerCase()) referrerHost = undefined; // moving inside the site is not a source
  const q = page.searchParams;
  const utmMedium = cleanUtm(q.get("utm_medium"));
  const utmSource = cleanUtm(q.get("utm_source"));
  return {
    landingPath: page.pathname.slice(0, 200) || "/",
    referrerHost: referrerHost && /^[a-z0-9.-]{1,100}$/.test(referrerHost) ? referrerHost : undefined,
    utmSource,
    utmMedium,
    utmCampaign: cleanUtm(q.get("utm_campaign")),
    channel: classifyChannel({ referrerHost, utmMedium, utmSource, campaignId: q.has("campaignId"), ownHost: page.hostname }),
    lang: /^\/ar(\/|$)/.test(page.pathname) ? "ar" : "en",
    firstTouchAt: now.toISOString()
  };
}

/** What the server accepts from a browser: only well-formed values, everything else dropped. */
export function cleanTouch(input: unknown, now: Date = new Date()): Touch | undefined {
  if (!input || typeof input !== "object") return undefined;
  const t = input as Record<string, unknown>;
  const path = typeof t.landingPath === "string" ? t.landingPath : "";
  if (!/^\/[A-Za-z0-9/_\-.%~]{0,199}$/.test(path)) return undefined;
  const host = typeof t.referrerHost === "string" && /^[a-z0-9.-]{1,100}$/.test(t.referrerHost) ? t.referrerHost : undefined;
  const channel = CHANNELS.includes(t.channel as Channel) ? (t.channel as Channel) : "unknown";
  const at = typeof t.firstTouchAt === "string" ? Date.parse(t.firstTouchAt) : NaN;
  // a visit's first touch is recent; anything older, or in the future, is not trusted
  const recent = Number.isFinite(at) && at <= now.getTime() + 60_000 && now.getTime() - at < 7 * 864e5;
  return {
    landingPath: path,
    referrerHost: host,
    utmSource: cleanUtm(t.utmSource),
    utmMedium: cleanUtm(t.utmMedium),
    utmCampaign: cleanUtm(t.utmCampaign),
    channel,
    lang: t.lang === "ar" ? "ar" : "en",
    firstTouchAt: recent ? new Date(at).toISOString() : now.toISOString()
  };
}

const KEY = "nfTouch";
const CONSENT_KEY = "cookie_consent_analytics";
/** The first touch of this visit, kept in memory only until the visitor accepts analytics (the privacy policy: analytics only with consent). */
let pending: Touch | undefined;

const consented = (): boolean => { try { return localStorage.getItem(CONSENT_KEY) === "true"; } catch { return false; } };

/** Test helper: forget what was remembered in memory. */
export function resetTouchMemory(): void { pending = undefined; }

/**
 * Browser: remember the first page of this visit. Later pages never overwrite it. Nothing is written to the browser unless the visitor
 * accepted analytics; before that the first page is only held in memory, so a visitor who accepts a moment later still counts.
 */
export function captureTouch(): void {
  try {
    if (typeof window === "undefined") return;
    if (!pending && !sessionStorage.getItem(KEY)) pending = parseTouch(window.location.href, document.referrer);
    if (consented() && pending && !sessionStorage.getItem(KEY)) sessionStorage.setItem(KEY, JSON.stringify(pending));
  } catch { /* storage blocked: the inquiry just carries no source */ }
}

/** Browser: the first touch, to send with an inquiry, only for a visitor who accepted analytics. */
export function touchPayload(): Touch | undefined {
  try {
    if (typeof window === "undefined" || !consented()) return undefined;
    captureTouch(); // a visitor who accepted after the page loaded: remember it now
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Touch) : undefined;
  } catch { return undefined; }
}
