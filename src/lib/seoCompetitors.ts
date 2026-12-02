// Competitor gaps: searches where a competitor ranks well and we rank worse or not at all. The competitor figures need a data provider
// (none is set up, so nothing is invented); this is the rule that runs on whatever has been stored.

export interface OurRank { impressions: number; position: number | null }
export interface TheirRank { competitor: string; position: number; url?: string | null }
export interface Gap { key: string; kind: "missing" | "worse"; best: TheirRank; ourPosition: number | null; ourImpressions: number }

/** `their` is keyed by the same normalised key as ours. Only competitor positions in the top 20 count. */
export function computeGaps(ours: Map<string, OurRank>, their: Map<string, TheirRank[]>, opts: { topN?: number } = {}): Gap[] {
  const topN = opts.topN ?? 20;
  const out: Gap[] = [];
  for (const [key, ranks] of their) {
    const best = [...ranks].filter(r => r.position <= topN).sort((a, b) => a.position - b.position)[0];
    if (!best) continue;
    const mine = ours.get(key);
    const ourPosition = mine?.position ?? null;
    if (ourPosition === null) out.push({ key, kind: "missing", best, ourPosition, ourImpressions: mine?.impressions ?? 0 });
    else if (ourPosition > best.position + 3) out.push({ key, kind: "worse", best, ourPosition, ourImpressions: mine!.impressions });
  }
  // missing ones first, then the biggest difference
  return out.sort((a, b) => (a.kind === b.kind ? (b.ourPosition ?? 99) - b.best.position - ((a.ourPosition ?? 99) - a.best.position) : a.kind === "missing" ? -1 : 1));
}

/** A domain as it is written in an address bar, reduced to its host; null when it is not one. */
export function cleanDomain(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
  return /^(?=.{4,100}$)([a-z0-9-]+\.)+[a-z]{2,}$/.test(t) ? t : null;
}
