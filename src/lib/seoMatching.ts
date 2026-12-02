// Which real homes answer a group of searches (a cluster: one deal, one kind of home, one place, one size). Only homes that are live
// and not a repeat of another listing count; a place also covers the places inside it. The reasons are kept with the score.
import type { Property } from "../types.js";
import { TYPE_GROUPS, areaSlug, isPublishedListing } from "./seo.js";
import { txOfIntent } from "./seoKeywords.js";

export interface ClusterShape { intent: string; propertyType: string | null; locationId: string | null; bedrooms: number | null }
export interface Match { score: number; reasons: string[] }

/** place id -> that place and every place inside it */
export function descendantsMap(rows: { id: string; parentId: string | null }[]): Map<string, Set<string>> {
  const kids = new Map<string, string[]>();
  for (const r of rows) if (r.parentId) kids.set(r.parentId, [...(kids.get(r.parentId) || []), r.id]);
  const out = new Map<string, Set<string>>();
  const walk = (id: string, seen: Set<string>): Set<string> => {
    const s = new Set<string>([id]);
    for (const c of kids.get(id) || []) if (!seen.has(c)) { seen.add(c); for (const x of walk(c, seen)) s.add(x); }
    return s;
  };
  for (const r of rows) out.set(r.id, walk(r.id, new Set([r.id])));
  return out;
}

const FEATURE_TEST: Record<string, (p: Property) => boolean> = {
  furnished: p => (p.furnished as unknown as string) === "YES",
  unfurnished: p => (p.furnished as unknown as string) === "NO",
  with_pool: p => (p.amenities || []).some(a => /pool/i.test(a)),
  sea_view: p => /sea|ocean|marina|lagoon/i.test(p.viewType || ""),
  balcony: p => (p.amenities || []).some(a => /balcon/i.test(a))
};

/** One home against one cluster: null when it does not answer the search, else how well and why. */
export function matchProperty(c: ClusterShape, p: Property, areas: Map<string, Set<string>>, features: string[] = []): Match | null {
  if (!isPublishedListing(p)) return null;
  const reasons: string[] = [];
  let score = 50;
  const tx = txOfIntent(c.intent);
  if (tx) {
    const t = p.transactionType as unknown as string;
    const isRent = t === "FOR_RENT" || t === "COMMERCIAL_LEASE";
    const isSale = t === "FOR_SALE" || t === "COMMERCIAL_SALE" || t === "LAND_SALE";
    if (!((tx === "rent" && isRent) || (tx === "sale" && isSale))) return null;
    score += 10; reasons.push(tx === "rent" ? "for rent" : "for sale");
  }
  if (c.propertyType) {
    const g = TYPE_GROUPS.find(x => x.slug === c.propertyType);
    if (!g || !g.types.includes(p.propertyType as unknown as string)) return null;
    score += 15; reasons.push(`type: ${c.propertyType}`);
  }
  if (c.locationId) {
    const here = areaSlug(p.district || "");
    const inside = areas.get(c.locationId);
    if (!here) return null;
    if (here === c.locationId) { score += 15; reasons.push(`area: ${here}`); }
    else if (inside?.has(here)) { score += 8; reasons.push(`inside ${c.locationId}: ${here}`); }
    else return null;
  }
  if (c.bedrooms !== null) {
    if (p.bedrooms !== c.bedrooms) return null;
    score += 10; reasons.push(`${c.bedrooms} bedrooms`);
  }
  let bonus = 0;
  for (const f of features) if (FEATURE_TEST[f]?.(p) && bonus < 10) { bonus += 5; reasons.push(f.replace("_", " ")); }
  return { score: Math.min(100, score + bonus), reasons };
}

/** A key that is the same for two listings of one home posted twice (same place, kind, deal, size, price). */
export const repeatKey = (p: Property): string => [areaSlug(p.district || ""), p.propertyType, p.transactionType, p.bedrooms, p.price, p.area].join("|");

/** The live homes without the repeats (the first of each stays). */
export function liveDistinct(properties: Property[]): Property[] {
  const seen = new Set<string>();
  const out: Property[] = [];
  for (const p of properties) {
    if (!isPublishedListing(p)) continue;
    const k = repeatKey(p);
    if (seen.has(k)) continue;
    seen.add(k); out.push(p);
  }
  return out;
}

export function matchCluster(c: ClusterShape, homes: Property[], areas: Map<string, Set<string>>, features: string[] = []): { property: Property; match: Match }[] {
  const out: { property: Property; match: Match }[] = [];
  for (const p of homes) { const m = matchProperty(c, p, areas, features); if (m) out.push({ property: p, match: m }); }
  return out.sort((a, b) => b.match.score - a.match.score);
}

/** A cheap fingerprint of the live homes: when it changes, matches are worked out again. */
export function inventorySignature(properties: Property[]): string {
  const live = properties.filter(isPublishedListing).map(p => `${p.id}:${p.updatedDate || ""}:${p.price}`).sort();
  let h = 5381;
  for (const s of live) for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${live.length}:${h.toString(36)}`;
}
