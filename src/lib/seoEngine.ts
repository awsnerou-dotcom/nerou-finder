// The Search Intelligence & Growth Engine, pure parts (no database, no network): the switches, the schedule of its jobs, the limits on what
// it may spend, the way data sources are described, and the places taxonomy. See docs/seo-engine-phase0.md.
import type { LocationItem } from "../types.js";
import { areaNameFor, areaSlug } from "./seo.js";
import { KNOWN_AREAS, areaKey } from "./areaNames.js";
import { parseServiceAccount } from "./searchConsole.js";

// ---------------------------------------------------------------------------------------------
// Switches. Everything is OFF until an admin turns it on. SEO_ENGINE=off in the environment turns the whole engine off whatever is set.
// ---------------------------------------------------------------------------------------------

export interface FlagInfo {
  name: string;
  en: string;
  ar: string;
  descEn: string;
  descAr: string;
  /** false: the code for it arrives in a later phase, so the switch cannot be turned on yet */
  available: boolean;
}

export const FLAGS: FlagInfo[] = [
  { name: "gsc_history_sync", available: true, en: "Keep Search Console history", ar: "حفظ سجل Search Console",
    descEn: "Every day, stores Google's real search results for the site (clicks, views, position by phrase, page, country and device). The first run also reads back everything Google still keeps (about 16 months).",
    descAr: "يحفظ كل يوم نتائج البحث الحقيقية من جوجل (النقرات والظهور والترتيب لكل عبارة وصفحة ودولة وجهاز). أول تشغيل يجلب أيضاً كل ما تحتفظ به جوجل (نحو 16 شهراً)." },
  { name: "taxonomy_sync", available: true, en: "Places list (areas, spellings)", ar: "قائمة المناطق وطرق كتابتها",
    descEn: "Keeps one list of places with their English and Arabic names and every spelling people use, from the listings and the known areas.",
    descAr: "يحفظ قائمة واحدة بالمناطق بأسمائها العربية والإنجليزية وكل طرق كتابتها، من الإعلانات والمناطق المعروفة." },
  { name: "attribution_capture", available: true, en: "Remember where inquiries came from", ar: "تسجيل مصدر كل استفسار",
    descEn: "Stores, with each new inquiry, the page the visitor first landed on, the site they came from (host only) and any campaign tags. No cookies, no personal identifiers.",
    descAr: "يحفظ مع كل استفسار جديد الصفحة التي دخل منها الزائر أولاً والموقع الذي جاء منه (اسم الموقع فقط) وأي وسوم حملات. بلا كوكيز وبلا بيانات شخصية." },
  { name: "keyword_store", available: false, en: "Keyword store", ar: "مخزن الكلمات المفتاحية", descEn: "Phase 2.", descAr: "المرحلة 2." },
  { name: "expansion", available: false, en: "Keyword expansion and scoring", ar: "توليد الكلمات وتقييم الفرص", descEn: "Phase 3.", descAr: "المرحلة 3." },
  { name: "provider_dataforseo", available: false, en: "Paid data provider", ar: "مزوّد بيانات مدفوع", descEn: "Phase 3. Not used: no payment is set up.", descAr: "المرحلة 3. غير مستخدم: لا يوجد دفع." },
  { name: "property_matching", available: false, en: "Property matching and unmatched demand", ar: "مطابقة العقارات والطلب غير المُلبّى", descEn: "Phase 4.", descAr: "المرحلة 4." },
  { name: "page_engine_auto_publish", available: false, en: "Automatic page publishing", ar: "نشر الصفحات تلقائياً", descEn: "Phase 5.", descAr: "المرحلة 5." },
  { name: "competitors", available: false, en: "Competitor analysis", ar: "تحليل المنافسين", descEn: "Phase 6. Needs a paid provider.", descAr: "المرحلة 6. يحتاج مزوّداً مدفوعاً." }
];

export const FLAG_NAMES = FLAGS.map(f => f.name);
export const isKnownFlag = (name: unknown): name is string => typeof name === "string" && FLAG_NAMES.includes(name);
export const isAvailableFlag = (name: unknown): boolean => FLAGS.some(f => f.name === name && f.available);

/** True when the environment forces the whole engine off. */
export const engineKilled = (env: Record<string, string | undefined> = process.env): boolean => (env.SEO_ENGINE || "").trim().toLowerCase() === "off";

// ---------------------------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------------------------

export interface JobDef {
  name: string;
  flag: string;
  en: string;
  ar: string;
  schedule: string;
  /** run again once the last run is at least this old */
  everyHours: number;
  /** after a failed run, try again sooner */
  retryHours: number;
  /** how long one run may hold its lock before it counts as dead */
  leaseMinutes: number;
}

export const JOBS: JobDef[] = [
  { name: "gsc_history_sync", flag: "gsc_history_sync", en: "Search Console history", ar: "سجل Search Console", schedule: "daily", everyHours: 20, retryHours: 3, leaseMinutes: 30 },
  { name: "taxonomy_sync", flag: "taxonomy_sync", en: "Places list", ar: "قائمة المناطق", schedule: "daily", everyHours: 22, retryHours: 3, leaseMinutes: 10 }
];

/** Whether a job is due: never run, or its last run is old enough (sooner after a failure). */
export function jobDue(job: JobDef, last: { at?: Date | null; status?: string | null }, now: number): boolean {
  if (!last.at) return true;
  const hours = (now - last.at.getTime()) / 3_600_000;
  if (last.status === "failed") return hours >= job.retryHours;
  return hours >= job.everyHours;
}

// ---------------------------------------------------------------------------------------------
// Limits on outside calls: a budget, a rate limit, and retries with waiting. Used by every data source adapter.
// ---------------------------------------------------------------------------------------------

/** A spending limit per day and per month, in whatever unit the source charges (US dollars, requests). Nothing is spent past a limit. */
export class BudgetGuard {
  private day = ""; private month = ""; private daySpent = 0; private monthSpent = 0;
  constructor(private limits: { perDay?: number; perMonth?: number; perRun?: number }, private clock: () => Date = () => new Date()) {}
  private roll() {
    const d = this.clock().toISOString();
    if (d.slice(0, 10) !== this.day) { this.day = d.slice(0, 10); this.daySpent = 0; }
    if (d.slice(0, 7) !== this.month) { this.month = d.slice(0, 7); this.monthSpent = 0; }
  }
  private runSpent = 0;
  canSpend(cost: number): boolean {
    this.roll();
    const { perDay, perMonth, perRun } = this.limits;
    if (perRun !== undefined && this.runSpent + cost > perRun) return false;
    if (perDay !== undefined && this.daySpent + cost > perDay) return false;
    if (perMonth !== undefined && this.monthSpent + cost > perMonth) return false;
    return true;
  }
  /** Records the cost and returns true, or returns false and records nothing when a limit would be passed. */
  spend(cost: number): boolean {
    if (!this.canSpend(cost)) return false;
    this.runSpent += cost; this.daySpent += cost; this.monthSpent += cost;
    return true;
  }
  get spentThisRun() { return this.runSpent; }
}

/** At most `perMinute` calls in any minute: `wait()` returns how many milliseconds to sleep before the next call (0 = go now). */
export class RateLimiter {
  private stamps: number[] = [];
  constructor(private perMinute: number, private clock: () => number = Date.now) {}
  wait(): number {
    const now = this.clock();
    this.stamps = this.stamps.filter(t => now - t < 60_000);
    if (this.stamps.length < this.perMinute) { this.stamps.push(now); return 0; }
    return this.stamps[0] + 60_000 - now;
  }
}

/** Runs `fn`, and again after a growing wait when it fails in a way worth retrying (rate limit, server trouble, network). */
export async function withBackoff<T>(fn: (attempt: number) => Promise<T>, opts: { retries?: number; baseMs?: number; sleep?: (ms: number) => Promise<void>; retryable?: (err: unknown) => boolean } = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  const base = opts.baseMs ?? 500;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const retryable = opts.retryable ?? defaultRetryable;
  for (let attempt = 0; ; attempt++) {
    try { return await fn(attempt); } catch (err) {
      if (attempt >= retries || !retryable(err)) throw err;
      await sleep(base * 2 ** attempt);
    }
  }
}

/** A 429, a 5xx, or a failure to reach the server is worth another try; a refusal (4xx) is not. */
export function defaultRetryable(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (typeof status === "number") return status === 429 || status >= 500;
  return true;
}

// ---------------------------------------------------------------------------------------------
// Data sources. Each one says what it is, whether it is set up, and whether its figures are real or estimates.
// ---------------------------------------------------------------------------------------------

export interface KeywordSourceProvider {
  id: string;
  name: string;
  /** "actual": what really happened on our site. "estimate": a market figure from a data vendor. Never mixed. */
  kind: "actual" | "estimate";
  status(env?: Record<string, string | undefined>): { configured: boolean; reason?: string };
}

export const PROVIDERS: KeywordSourceProvider[] = [
  {
    id: "search_console", name: "Google Search Console", kind: "actual",
    status: env => {
      const raw = (env ?? process.env).GSC_SERVICE_ACCOUNT_JSON;
      if (!raw) return { configured: false, reason: "GSC_SERVICE_ACCOUNT_JSON is not set" };
      return parseServiceAccount(raw) ? { configured: true } : { configured: false, reason: "the key could not be read" };
    }
  },
  {
    id: "dataforseo", name: "DataForSEO (paid)", kind: "estimate",
    // Not built yet and not paid for. Even with credentials present nothing is called in phase 1.
    status: env => {
      const e = env ?? process.env;
      return e.DATAFORSEO_LOGIN && e.DATAFORSEO_PASSWORD
        ? { configured: false, reason: "credentials found, but its connection is built in phase 3" }
        : { configured: false, reason: "not set up (no payment)" };
    }
  }
];

export const providerStatuses = (env?: Record<string, string | undefined>) => PROVIDERS.map(p => ({ id: p.id, name: p.name, kind: p.kind, ...p.status(env) }));

// ---------------------------------------------------------------------------------------------
// Places taxonomy: one row per place, with every spelling.
// ---------------------------------------------------------------------------------------------

export interface TaxonomyRow {
  id: string;
  parentId: string | null;
  level: "country" | "city" | "district";
  nameEn: string;
  nameAr: string;
  aliases: string[];
  source: "seed" | "listings" | "locations";
}

export const COUNTRY_ID = "qatar";

/**
 * The places list from what we already know: the known areas, the places in the locations table, and every district a listing uses.
 * Where a place sits in a city is not guessed: districts hang under Qatar until someone sets a parent.
 */
export function buildTaxonomy(locations: LocationItem[], listingDistricts: string[]): TaxonomyRow[] {
  const rows = new Map<string, TaxonomyRow>();
  const addAlias = (row: TaxonomyRow, ...names: string[]) => {
    const seen = new Set(row.aliases.map(areaKey));
    for (const n of names) {
      const t = (n || "").replace(/\s+/g, " ").trim();
      if (t && !seen.has(areaKey(t))) { row.aliases.push(t); seen.add(areaKey(t)); }
    }
  };
  rows.set(COUNTRY_ID, { id: COUNTRY_ID, parentId: null, level: "country", nameEn: "Qatar", nameAr: "قطر", aliases: ["State of Qatar", "دولة قطر"], source: "seed" });

  for (const k of KNOWN_AREAS) {
    const row: TaxonomyRow = { id: k.slug, parentId: COUNTRY_ID, level: "district", nameEn: k.en, nameAr: k.ar, aliases: [], source: "seed" };
    addAlias(row, ...k.also);
    rows.set(k.slug, row);
  }

  const place = (raw: string, source: "listings" | "locations", level: "city" | "district", arabic?: string) => {
    const name = (raw || "").trim();
    if (!name) return;
    const id = areaSlug(name);
    if (!id || id === COUNTRY_ID) return;
    const names = areaNameFor(name, []);
    const row = rows.get(id) ?? { id, parentId: COUNTRY_ID, level, nameEn: names.en, nameAr: arabic?.trim() || names.ar, aliases: [], source } as TaxonomyRow;
    if (!rows.has(id)) rows.set(id, row);
    addAlias(row, name, arabic || "");
  };

  for (const l of locations) {
    if (!l.isActive || l.type === "COUNTRY") continue;
    place(l.name, "locations", l.type === "CITY" || l.type === "MUNICIPALITY" ? "city" : "district", l.nameAr);
  }
  for (const d of listingDistricts) place(d, "listings", "district");

  // an alias that is also another place's own name would make a search resolve to the wrong place: keep it only on its owner
  const owner = new Map<string, string>();
  for (const r of rows.values()) for (const n of [r.nameEn, r.nameAr, r.id]) owner.set(areaKey(n), r.id);
  for (const r of rows.values()) r.aliases = r.aliases.filter(a => { const o = owner.get(areaKey(a)); return !o || o === r.id; });
  return [...rows.values()];
}
