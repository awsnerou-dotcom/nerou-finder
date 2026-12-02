// The opportunity score of a keyword: 0 to 100, from parts that are each stored and shown. A part with no data is left out (not guessed),
// and the score says how much of the picture it saw. Weights live in the database (seo_config "score:weights"), not in this file.

export interface Weights { demand: number; intent: number; headroom: number; competition: number; inventory: number; language: number; cannibalization: number }
export const DEFAULT_WEIGHTS: Weights = { demand: 30, intent: 15, headroom: 15, competition: 10, inventory: 20, language: 5, cannibalization: 5 };

/** A stored weight set with anything wrong in it replaced by the default. */
export function cleanWeights(raw: unknown): Weights {
  const out = { ...DEFAULT_WEIGHTS };
  if (raw && typeof raw === "object") for (const k of Object.keys(out) as (keyof Weights)[]) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100) out[k] = v;
  }
  return out;
}

export interface ScoreInput {
  intent: string | null;
  language: string;
  /** actual Search Console figures for the last 28 days, null when the phrase never appeared */
  gsc: { impressions: number; position: number } | null;
  /** homes that answer it */
  matches: number;
  /** how many different of our pages Google showed for it */
  pagesForQuery: number;
  /** the best position a competitor holds for it (null: unknown) */
  competitorBestPosition: number | null;
}

export interface Component { value: number | null; weight: number; note: string }
export interface ScoreResult { score: number; confidence: number; components: Record<keyof Weights, Component>; cap?: string }

const clamp = (n: number) => Math.max(0, Math.min(1, n));

export function scoreKeyword(i: ScoreInput, w: Weights = DEFAULT_WEIGHTS): ScoreResult {
  const c = {} as Record<keyof Weights, Component>;
  c.demand = i.gsc
    ? { value: clamp(Math.log10(1 + i.gsc.impressions) / Math.log10(1 + 1000)), weight: w.demand, note: `${i.gsc.impressions} views in Google (28 days, actual)` }
    : { value: null, weight: w.demand, note: "no Google views yet (n/a)" };
  const intentValue = ({ buy: 1, rent: 1, invest: 1, long_term: 0.9, short_term: 0.8, sell: 0.7 } as Record<string, number>)[i.intent || ""] ?? 0.3;
  c.intent = { value: intentValue, weight: w.intent, note: i.intent ? `${i.intent} intent` : "no clear intent" };
  if (i.gsc) {
    const p = i.gsc.position;
    const v = p < 3 ? 0.2 : p < 8 ? 0.4 : p <= 20 ? 1 : p <= 30 ? 0.7 : 0.3;
    c.headroom = { value: v, weight: w.headroom, note: `average position ${p.toFixed(1)}${p >= 8 && p <= 30 ? " (a small push may reach page one)" : ""}` };
  } else c.headroom = { value: null, weight: w.headroom, note: "no position yet (n/a)" };
  c.competition = i.competitorBestPosition === null
    ? { value: null, weight: w.competition, note: "no competitor data (n/a)" }
    : { value: clamp((i.competitorBestPosition - 1) / 10), weight: w.competition, note: `best competitor is at position ${i.competitorBestPosition}` };
  c.inventory = { value: i.matches <= 0 ? 0 : i.matches === 1 ? 0.4 : i.matches === 2 ? 0.6 : i.matches < 8 ? 0.8 : 1, weight: w.inventory, note: `${i.matches} matching home${i.matches === 1 ? "" : "s"}` };
  c.language = { value: i.language === "ar" || i.language === "en" ? 1 : 0.5, weight: w.language, note: i.language === "ar" || i.language === "en" ? "a language the site is written in" : "mixed languages" };
  c.cannibalization = { value: clamp(1 - Math.max(0, i.pagesForQuery - 1) / 2), weight: w.cannibalization, note: i.pagesForQuery > 1 ? `${i.pagesForQuery} of our pages compete for it` : "one page answers it" };

  let have = 0, total = 0, sum = 0;
  for (const k of Object.keys(c) as (keyof Weights)[]) {
    total += c[k].weight;
    if (c[k].value !== null) { have += c[k].weight; sum += c[k].weight * (c[k].value as number); }
  }
  let score = have > 0 ? (sum / have) * 100 : 0;
  let cap: string | undefined;
  // a phrase nobody has been seen searching is never a strong opportunity, however many homes match it
  if (!i.gsc && score > 35) { score = 35; cap = "limited to 35: no real search data for it yet"; }
  return { score: Math.round(score * 10) / 10, confidence: total > 0 ? Math.round((have / total) * 100) / 100 : 0, components: c, ...(cap ? { cap } : {}) };
}
