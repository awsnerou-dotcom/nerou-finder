// Watching the site: a drop in what Google shows, and pages that error or answer slowly. Pure decisions; the database and network side is in
// server-seo-pipeline.ts. Every alert has a key: the same problem is reported once, and closes by itself when the check passes again.

export interface DayTotals { date: string; impressions: number; clicks: number }
export interface AlertDraft { key: string; severity: "warning" | "critical"; title: string; detail: string }

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** The seven days ending at `end` against the seven before them. */
export function compareWindows(days: DayTotals[], end: string): { recent: { impressions: number; clicks: number }; prior: { impressions: number; clicks: number } } {
  const sum = (from: string, to: string) => days.filter(d => d.date >= from && d.date <= to).reduce((a, d) => ({ impressions: a.impressions + d.impressions, clicks: a.clicks + d.clicks }), { impressions: 0, clicks: 0 });
  return { recent: sum(addDays(end, -6), end), prior: sum(addDays(end, -13), addDays(end, -7)) };
}

export interface DropOptions { minPriorImpressions: number; dropRatio: number; criticalRatio: number }
export const SITE_DROP: DropOptions = { minPriorImpressions: 100, dropRatio: 0.4, criticalRatio: 0.7 };
export const PAGE_DROP: DropOptions = { minPriorImpressions: 50, dropRatio: 0.6, criticalRatio: 0.85 };

/** An alert when the recent week is far below the one before, and the one before was big enough to mean something. */
export function dropAlert(key: string, label: string, w: ReturnType<typeof compareWindows>, o: DropOptions): AlertDraft | null {
  if (w.prior.impressions < o.minPriorImpressions) return null;
  const drop = 1 - w.recent.impressions / w.prior.impressions;
  if (drop < o.dropRatio) return null;
  return {
    key, severity: drop >= o.criticalRatio ? "critical" : "warning",
    title: `${label}: Google views fell ${Math.round(drop * 100)}%`,
    detail: `${w.recent.impressions} views in the last 7 days against ${w.prior.impressions} the 7 days before (clicks ${w.recent.clicks} against ${w.prior.clicks}). Real Search Console figures.`
  };
}

export interface ProbeResult { url: string; status: number; ms: number; error?: string }
export const SLOW_MS = 4000;

export function probeAlert(r: ProbeResult): AlertDraft | null {
  const path = (() => { try { return new URL(r.url).pathname; } catch { return r.url; } })();
  if (r.error) return { key: `probe:${path}`, severity: "critical", title: `${path} does not answer`, detail: r.error };
  if (r.status >= 500) return { key: `probe:${path}`, severity: "critical", title: `${path} answers with an error (${r.status})`, detail: `Checked ${r.url}.` };
  if (r.status === 404) return { key: `probe:${path}`, severity: "warning", title: `${path} is not found (404)`, detail: `A page the sitemap or the site points to is missing: ${r.url}.` };
  if (r.ms > SLOW_MS) return { key: `probe:${path}`, severity: "warning", title: `${path} is slow (${(r.ms / 1000).toFixed(1)} s)`, detail: `Google prefers pages that answer in well under ${SLOW_MS / 1000} seconds.` };
  return null;
}

/** The sitemap shrinking suddenly usually means something broke. */
export function sitemapAlert(previous: number | null, now: number): AlertDraft | null {
  if (previous === null || previous < 20 || now >= previous * 0.7) return null;
  return { key: "sitemap:shrank", severity: "warning", title: `The sitemap lists ${now} addresses, was ${previous}`, detail: "More than 30% fewer. Check that listings were not hidden by mistake." };
}
