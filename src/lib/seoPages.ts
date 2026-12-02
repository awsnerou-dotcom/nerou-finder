// When a page may be shown to search engines. Pages that already existed when the engine started are kept as they are ("legacy"); a
// new page must pass gates first: enough real homes, a search of its own, and not a copy of another page. A page whose homes are gone
// is closed and sent to its parent instead of becoming a dead end. Pure rules; the database side is in server-seo-pipeline.ts.
import type { LandingSpec } from "./seo.js";

export type PageStatus = "draft" | "review" | "published" | "noindex" | "retired";
export const PAGE_STATUSES: PageStatus[] = ["draft", "review", "published", "noindex", "retired"];
/** pages in these states stay reachable but are kept out of the sitemap and told not to be indexed */
export const HIDDEN_STATUSES: PageStatus[] = ["draft", "review", "noindex"];

export interface PageFacts {
  path: string;
  lang: "en" | "ar";
  clusterKey: string;
  listingIds: string[];
  title: string;
  description: string;
  hasPrices: boolean;
  relatedLinks: number;
}

export interface GateConfig { minListings: number; similarityMax: number }
export const DEFAULT_GATES: GateConfig = { minListings: 3, similarityMax: 0.85 };

export const jaccard = (a: string[], b: string[]): number => {
  if (a.length === 0 && b.length === 0) return 1;
  const sa = new Set(a);
  let both = 0;
  for (const x of new Set(b)) if (sa.has(x)) both++;
  const all = new Set([...a, ...b]).size;
  return all === 0 ? 0 : both / all;
};

export interface GateFailure { gate: "listings" | "intent" | "similarity" | "content"; detail: string }
export interface GateResult { pass: boolean; failures: GateFailure[]; quality: number; maxSimilarity: number; similarTo?: string }

/** The gates a new page must pass. `others` are the other pages of the same language that are, or are about to be, published. */
export function evaluateGates(f: PageFacts, others: PageFacts[], cfg: GateConfig = DEFAULT_GATES): GateResult {
  const failures: GateFailure[] = [];
  if (f.listingIds.length < cfg.minListings) failures.push({ gate: "listings", detail: `${f.listingIds.length} home${f.listingIds.length === 1 ? "" : "s"}, ${cfg.minListings} needed` });
  const clash = others.find(o => o.path !== f.path && o.lang === f.lang && o.clusterKey === f.clusterKey);
  if (clash) failures.push({ gate: "intent", detail: `${clash.path} already answers the same search` });
  let maxSimilarity = 0, similarTo: string | undefined;
  for (const o of others) {
    if (o.path === f.path || o.lang !== f.lang) continue;
    const s = jaccard(f.listingIds, o.listingIds);
    if (s > maxSimilarity) { maxSimilarity = s; similarTo = o.path; }
  }
  if (maxSimilarity >= cfg.similarityMax) failures.push({ gate: "similarity", detail: `${Math.round(maxSimilarity * 100)}% of its homes are the same as ${similarTo}` });
  if (f.title.trim().length < 20 || f.description.trim().length < 60) failures.push({ gate: "content", detail: "title or description too short" });

  const homes = Math.min(1, f.listingIds.length / 10) * 40;
  const unique = (1 - maxSimilarity) * 30;
  const rich = (f.hasPrices ? 10 : 0) + Math.min(10, f.relatedLinks * 2);
  const text = (f.title.length >= 20 && f.title.length <= 70 ? 5 : 0) + (f.description.length >= 80 && f.description.length <= 170 ? 5 : 0);
  return { pass: failures.length === 0, failures, quality: Math.round(homes + unique + rich + text), maxSimilarity: Math.round(maxSimilarity * 100) / 100, ...(similarTo ? { similarTo } : {}) };
}

export interface DecideInput {
  origin: "legacy" | "engine";
  /** the page's homes, now */
  listingCount: number;
  gates: GateResult;
  /** an admin approved this page although it failed a gate */
  approvedException: boolean;
  publishedToday: number;
  dailyCap: number;
  wasPublished: boolean;
}

/** The status a page should have, and why. */
export function decideStatus(i: DecideInput): { status: PageStatus; reason: string } {
  if (i.listingCount === 0) return { status: "retired", reason: "no homes left" };
  if (i.origin === "legacy") return { status: "published", reason: "live before the engine started" };
  if (i.approvedException) return { status: "published", reason: "approved by an admin" };
  if (i.gates.pass) {
    if (i.wasPublished) return { status: "published", reason: "passes every gate" };
    return i.publishedToday < i.dailyCap
      ? { status: "published", reason: "passes every gate" }
      : { status: "draft", reason: `waiting: at most ${i.dailyCap} new pages a day` };
  }
  const onlyCount = i.gates.failures.every(f => f.gate === "listings");
  const reason = i.gates.failures.map(f => f.detail).join("; ");
  if (i.wasPublished) return { status: "noindex", reason };
  return { status: onlyCount ? "draft" : "review", reason };
}

/** Where a closed page sends visitors: the same search with fewer words (no size, then no kind of home, then no place). */
export function parentSpec(s: LandingSpec): LandingSpec {
  if (s.beds) return { tx: s.tx, type: s.type, area: s.area };
  if (s.type && s.area) return { tx: s.tx, area: s.area };
  return { tx: s.tx };
}
