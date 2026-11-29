// Reading what Google Search Console knows about the site (read only), and picking out what is worth doing about it:
// pages just off the first page of results (a small push may move them) and pages that are seen but rarely pressed.
// Sign-in is a Google "service account": the owner creates it, lets it read their Search Console property and puts its key
// in the host's settings. The key is only used to ask Google for a short-lived pass; it is never stored or shown.

import jwt from "jsonwebtoken";

export interface ServiceAccount { email: string; privateKey: string }

/** The key file's content, pasted as it is or base64 encoded. null when it is not a service account key. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  if (!raw?.trim()) return null;
  const text = raw.trim().startsWith("{") ? raw.trim() : Buffer.from(raw.trim(), "base64").toString("utf-8");
  try {
    const j = JSON.parse(text) as { client_email?: unknown; private_key?: unknown };
    if (typeof j.client_email !== "string" || typeof j.private_key !== "string" || !j.private_key.includes("PRIVATE KEY")) return null;
    // some settings screens turn the line breaks inside the key into the two characters "\n"
    return { email: j.client_email, privateKey: j.private_key.replace(/\\n/g, "\n") };
  } catch {
    return null;
  }
}

export interface SearchRow { page: string; query: string; clicks: number; impressions: number; position: number }

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/webmasters/v3";

async function json(res: Response, doing: string): Promise<any> {
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google refused while ${doing} (${res.status}): ${body?.error_description || body?.error?.message || body?.error || "no reason given"}`);
  return body;
}

export interface PageRow { page: string; clicks: number; impressions: number; position: number }
export interface Totals { clicks: number; impressions: number }

/**
 * The last 28 days of results (Google is about three days behind). Google leaves rare search phrases out of anything broken down by
 * phrase, taking their views and presses with them, so the totals and the pages are asked for separately, without phrases.
 */
export async function fetchSearchRows(account: ServiceAccount, host: string, opts: { send?: typeof fetch; now?: number } = {}): Promise<{ site: string; from: string; to: string; rows: SearchRow[]; pages: PageRow[]; totals: Totals }> {
  const send = opts.send || fetch;
  const now = opts.now ?? Date.now();
  const iat = Math.floor(now / 1000);
  const assertion = jwt.sign({ iss: account.email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }, account.privateKey, { algorithm: "RS256" });
  const token = await json(await send(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString()
  }), "signing in");
  const auth = { Authorization: `Bearer ${token.access_token}` };

  // the property may be registered for the whole domain or for one address: take whichever the account was given
  const bare = host.replace(/^www\./, "").replace(/:\d+$/, "");
  const sites = ((await json(await send(`${API}/sites`, { headers: auth }), "listing the sites")).siteEntry || []) as { siteUrl: string; permissionLevel?: string }[];
  const mine = sites.filter(s => s.permissionLevel !== "siteUnverifiedUser" && s.siteUrl.replace(/^sc-domain:|^https?:\/\/|\/$/g, "").replace(/^www\./, "") === bare);
  const site = (mine.find(s => s.siteUrl.startsWith("sc-domain:")) || mine.find(s => s.siteUrl.startsWith("https://www.")) || mine[0])?.siteUrl;
  if (!site) throw new Error(`The account ${account.email} cannot see ${bare} in Search Console. Add it under Settings, Users and permissions.`);

  const day = (back: number) => new Date(now - back * 864e5).toISOString().slice(0, 10);
  const from = day(30);
  const to = day(3);
  type ApiRow = { keys?: string[]; clicks: number; impressions: number; position: number };
  const ask = async (dimensions: string[]) => ((await json(await send(`${API}/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ startDate: from, endDate: to, dimensions, rowLimit: 5000 })
  }), "reading the results")).rows || []) as ApiRow[];

  const whole = (await ask([]))[0];
  const pages = (await ask(["page"])).map(r => ({ page: r.keys![0], clicks: r.clicks, impressions: r.impressions, position: r.position }));
  const rows = (await ask(["page", "query"])).map(r => ({ page: r.keys![0], query: r.keys![1], clicks: r.clicks, impressions: r.impressions, position: r.position }));
  return { site, from, to, rows, pages, totals: { clicks: whole?.clicks || 0, impressions: whole?.impressions || 0 } };
}

export interface PageResult { path: string; clicks: number; impressions: number; position: number; query: string }

export interface SearchSummary {
  clicks: number;
  impressions: number;
  pages: number;
  /** average place 8 to 20: close to the first page */
  nearFirstPage: PageResult[];
  /** on the first page and seen often, but pressed by fewer than 1 in 100 */
  rarelyPressed: PageResult[];
  topQueries: { query: string; clicks: number; impressions: number; position: number }[];
}

export const NEAR_MIN_IMPRESSIONS = 5;
export const RARE_MIN_IMPRESSIONS = 50;

/** Adds rows up by a key; the place is the average weighted by how often each was seen. */
function group(rows: SearchRow[], key: (r: SearchRow) => string) {
  const m = new Map<string, { clicks: number; impressions: number; weighted: number; top: SearchRow }>();
  for (const r of rows) {
    const k = key(r);
    const g = m.get(k) || { clicks: 0, impressions: 0, weighted: 0, top: r };
    g.clicks += r.clicks;
    g.impressions += r.impressions;
    g.weighted += r.position * r.impressions;
    if (r.impressions > g.top.impressions) g.top = r;
    m.set(k, g);
  }
  return [...m.entries()].map(([k, g]) => ({ key: k, clicks: g.clicks, impressions: g.impressions, position: g.impressions ? Math.round((g.weighted / g.impressions) * 10) / 10 : 0, query: g.top.query }));
}

export function summarise(rows: SearchRow[], pageRows?: PageRow[], totals?: Totals): SearchSummary {
  const pathOf = (url: string) => { try { return decodeURI(new URL(url).pathname).replace(/(.)\/$/, "$1"); } catch { return ""; } };
  // each page's most seen phrase, where Google names one
  const phrase = new Map(group(rows.filter(r => pathOf(r.page)), r => pathOf(r.page)).map(g => [g.key, g.query]));
  // the page figures: from Google's own page list when we have it (the same page under two addresses is added up)
  const source: SearchRow[] = pageRows ? pageRows.map(r => ({ ...r, query: "" })) : rows;
  const pages: PageResult[] = group(source.filter(r => pathOf(r.page)), r => pathOf(r.page)).map(({ key, ...g }) => ({ path: key, ...g, query: phrase.get(key) || "" }));
  const seen = (a: PageResult, b: PageResult) => b.impressions - a.impressions || a.path.localeCompare(b.path);
  return {
    clicks: totals ? totals.clicks : pages.reduce((s, p) => s + p.clicks, 0),
    impressions: totals ? totals.impressions : pages.reduce((s, p) => s + p.impressions, 0),
    pages: pages.length,
    nearFirstPage: pages.filter(p => p.position >= 8 && p.position <= 20 && p.impressions >= NEAR_MIN_IMPRESSIONS).sort(seen).slice(0, 20),
    rarelyPressed: pages.filter(p => p.position < 8 && p.impressions >= RARE_MIN_IMPRESSIONS && p.clicks / p.impressions < 0.01).sort(seen).slice(0, 10),
    topQueries: group(rows, r => r.query).map(({ key, query: _q, ...g }) => ({ query: key, ...g })).sort((a, b) => b.impressions - a.impressions).slice(0, 15)
  };
}
