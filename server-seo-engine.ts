// The Search Intelligence & Growth Engine, the part that touches the database (docs/seo-engine-phase0.md).
// Its tables are real relational tables (see prisma/schema.prisma), read and written here and nowhere else, never through readDb().
// Every job runs under a lease kept in seo_jobs, writes a row to seo_job_runs, and does nothing unless its switch is on.
import { prisma, readDb } from "./server-db.js";
import {
  FLAGS, JOBS, buildTaxonomy, defaultOnOf, engineKilled, isAvailableFlag, isKnownFlag, jobDue, providerStatuses, withBackoff, COUNTRY_ID, type JobDef
} from "./src/lib/seoEngine.js";
import { fetchSearchHistory, historySpan, openSession, parseServiceAccount, type DailyRow } from "./src/lib/searchConsole.js";

// ---------------------------------------------------------------------------------------------
// Hooks the server (and tests) set: who is told when a job fails, and where Google is reached.
// ---------------------------------------------------------------------------------------------

export interface EngineHooks {
  /** called once a day at most per job when it fails; the server emails the platform admins */
  notifyFailure?: (job: JobDef, error: string) => void;
  /** the fetch used to reach Google (tests pass a fake) */
  send?: typeof fetch;
  /** the Search Console key (tests pass their own); defaults to the environment */
  account?: string;
  host?: string;
  now?: () => number;
  /** the address the monitor and the index check treat as the live site (defaults to APP_URL) */
  probeOrigin?: string;
  /** called with the problems the monitor found for the first time; the server emails the platform admins */
  notifyAlerts?: (alerts: { key: string; severity: string; title: string; detail: string }[]) => void;
  /** called weekly with the searches we have too few homes for */
  sendDigest?: (items: { keyword: string; path: string | null; impressions: number; homes: number; needed: number }[]) => void;
}
let hooks: EngineHooks = {};
export function setEngineHooks(next: EngineHooks = {}): void { hooks = next; }
const nowMs = () => (hooks.now ? hooks.now() : Date.now());
export const engineNow = nowMs;
export const getEngineHooks = (): EngineHooks => hooks;
/**
 * The address search engines know the site by (its canonical address): SEO_PUBLIC_ORIGIN if set, else APP_URL, with "www." added to a bare
 * domain (the site's canonical address is the www one; the bare one redirects, and Google reports a redirect as "not indexed").
 */
export function publicOrigin(): string {
  const explicit = process.env.SEO_PUBLIC_ORIGIN;
  try {
    const u = new URL(explicit || process.env.APP_URL || "https://www.neroufinder.com");
    const bare = !explicit && /^[a-z0-9-]+\.[a-z]{2,}$/.test(u.hostname);
    return `${u.protocol}//${bare ? "www." : ""}${u.host}`;
  } catch { return "https://www.neroufinder.com"; }
}
/** The Search Console key: the one a test hands in, else the environment's. A test run never reads the real key from the environment. */
export const gscAccountRaw = (): string | undefined => hooks.account ?? (process.env.NODE_ENV === "test" ? undefined : process.env.GSC_SERVICE_ACCOUNT_JSON);

// ---------------------------------------------------------------------------------------------
// Switches
// ---------------------------------------------------------------------------------------------

let flagCache: Record<string, boolean> = {};

export async function loadFlags(): Promise<void> {
  try {
    const rows = await prisma.seoConfig.findMany({ where: { key: { startsWith: "flag:" } } });
    const next: Record<string, boolean> = {};
    for (const r of rows) next[r.key.slice(5)] = r.value === true;
    flagCache = next;
  } catch (err) {
    console.error("The SEO engine could not read its switches (is the migration applied?):", (err as Error).message);
  }
}

/** True only when the engine is not forced off, the switch exists in this version, and an admin turned it on. Synchronous: safe on a request. */
export function flagOn(name: string): boolean {
  // nobody chose: the engine runs by itself (see FlagInfo.defaultOn); an explicit choice always wins
  return !engineKilled() && isAvailableFlag(name) && (flagCache[name] ?? defaultOnOf(name));
}

export async function setFlag(name: string, on: boolean, actor: string): Promise<void> {
  if (!isKnownFlag(name)) throw new Error("Unknown switch.");
  if (!isAvailableFlag(name)) throw new Error("This part is not built yet.");
  await prisma.seoConfig.upsert({
    where: { key: `flag:${name}` },
    create: { key: `flag:${name}`, value: on, updatedBy: actor },
    update: { value: on, updatedBy: actor, updatedAt: new Date() }
  });
  flagCache = { ...flagCache, [name]: on };
}

// ---------------------------------------------------------------------------------------------
// Jobs: lease, run record, failure notice
// ---------------------------------------------------------------------------------------------

/** A job that has nothing to do right now (not set up, nothing due). Recorded as "skipped", never as a failure. */
export class JobSkip extends Error {}

export interface JobResult { rows?: number; units?: number; costUsd?: number; detail?: Record<string, unknown> }
/** `run` does the work; `due` (optional) lets a job that usually has nothing to do say so without leaving a row in the run log. */
export interface JobHandler { run: () => Promise<JobResult>; due?: () => Promise<boolean> }

const HANDLERS: Record<string, JobHandler> = {
  gsc_history_sync: { run: () => gscHistorySync() },
  taxonomy_sync: { run: () => taxonomySync() }
};
export function registerJob(name: string, h: JobHandler): void { HANDLERS[name] = h; }

export async function ensureJobRows(): Promise<void> {
  for (const j of JOBS) {
    await prisma.seoJob.upsert({ where: { name: j.name }, create: { name: j.name, schedule: j.schedule, enabled: flagOn(j.flag) }, update: { schedule: j.schedule } });
  }
  // a run that was cut short by a restart is closed, so the history never shows it as running forever
  await prisma.seoJobRun.updateMany({
    where: { status: "running", startedAt: { lt: new Date(nowMs() - 60 * 60_000) } },
    data: { status: "failed", finishedAt: new Date(), error: "Interrupted (the server restarted)." }
  });
  await prisma.seoJob.updateMany({ where: { lockedUntil: { lt: new Date(nowMs()) } }, data: { lockedUntil: null, lockedBy: null } });
}

const WHO = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

export async function runJob(name: string, opts: { manual?: boolean } = {}): Promise<{ status: string; error?: string; runId?: number; rows?: number }> {
  const def = JOBS.find(j => j.name === name);
  const handler = HANDLERS[name]?.run;
  if (!def || !handler) throw new Error("Unknown job.");
  if (!opts.manual && !flagOn(def.flag)) return { status: "off" };
  if (engineKilled()) return { status: "off" };

  // the lease: one run at a time, across restarts and instances; a dead run's lease runs out by itself
  const until = new Date(nowMs() + def.leaseMinutes * 60_000);
  const got = await prisma.$executeRaw`UPDATE "seo_jobs" SET "lockedUntil" = ${until}, "lockedBy" = ${WHO} WHERE "name" = ${name} AND ("lockedUntil" IS NULL OR "lockedUntil" < ${new Date(nowMs())})`;
  if (got === 0) {
    if (opts.manual) await prisma.seoJobRun.create({ data: { jobName: name, status: "skipped_locked", finishedAt: new Date(), error: "Another run is in progress." } });
    return { status: "skipped_locked" };
  }
  const run = await prisma.seoJobRun.create({ data: { jobName: name, status: "running", startedAt: new Date(nowMs()) } });
  try {
    const r = await handler();
    await prisma.seoJobRun.update({ where: { id: run.id }, data: { status: "ok", finishedAt: new Date(), rowsProcessed: r.rows ?? 0, apiUnits: r.units ?? 0, apiCostUsd: r.costUsd ?? 0, detail: (r.detail ?? undefined) as any } });
    await prisma.seoJob.update({ where: { name }, data: { lastRunAt: new Date(nowMs()) } });
    return { status: "ok", runId: run.id, rows: r.rows ?? 0 };
  } catch (err) {
    const skip = err instanceof JobSkip;
    const error = String((err as Error)?.message || err).slice(0, 500);
    await prisma.seoJobRun.update({ where: { id: run.id }, data: { status: skip ? "skipped" : "failed", finishedAt: new Date(), error } });
    await prisma.seoJob.update({ where: { name }, data: { lastRunAt: new Date(nowMs()) } });
    if (!skip) await maybeNotify(def, error);
    return { status: skip ? "skipped" : "failed", error, runId: run.id };
  } finally {
    await prisma.seoJob.update({ where: { name }, data: { lockedUntil: null, lockedBy: null } }).catch(() => {});
  }
}

/** One failure notice per job per day, however often it retries. */
async function maybeNotify(def: JobDef, error: string): Promise<void> {
  try {
    const key = `alert:${def.name}`;
    const last = await prisma.seoConfig.findUnique({ where: { key } });
    const at = typeof last?.value === "string" ? Date.parse(last.value) : 0;
    if (nowMs() - at < 24 * 3_600_000) return;
    await prisma.seoConfig.upsert({ where: { key }, create: { key, value: new Date(nowMs()).toISOString() }, update: { value: new Date(nowMs()).toISOString(), updatedAt: new Date() } });
    hooks.notifyFailure?.(def, error);
  } catch (err) { console.error("Could not record the SEO engine failure notice:", (err as Error).message); }
}

/** Runs every job that is switched on and due. Called every half hour; a second instance or an overlapping call is stopped by the lease. */
export async function runDueJobs(): Promise<string[]> {
  if (engineKilled()) return [];
  const ran: string[] = [];
  for (const def of JOBS) {
    if (!flagOn(def.flag)) continue;
    const last = await prisma.seoJobRun.findFirst({ where: { jobName: def.name, status: { in: ["ok", "failed", "skipped"] } }, orderBy: { startedAt: "desc" } });
    if (!jobDue(def, { at: last?.startedAt, status: last?.status === "skipped" ? "ok" : last?.status }, nowMs())) continue;
    if (HANDLERS[def.name]?.due && !(await HANDLERS[def.name].due!())) continue;
    const r = await runJob(def.name);
    if (r.status !== "off") ran.push(`${def.name}:${r.status}`);
  }
  return ran;
}

// ---------------------------------------------------------------------------------------------
// Job: Search Console history
// ---------------------------------------------------------------------------------------------

const BATCH = 2000;

/** Stores rows; a row already there is corrected (Google revises recent days). Safe to run again over the same days. */
export async function storeGscRows(rows: DailyRow[]): Promise<number> {
  let n = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    await prisma.$executeRaw`
      INSERT INTO "seo_gsc_daily" ("date","query","page","country","device","clicks","impressions","ctr","position","fetchedAt")
      SELECT d::date, q, p, c, v, k, im, ct, po, now()
      FROM unnest(${part.map(r => r.date)}::text[], ${part.map(r => r.query)}::text[], ${part.map(r => r.page)}::text[], ${part.map(r => r.country)}::text[], ${part.map(r => r.device)}::text[], ${part.map(r => r.clicks)}::int[], ${part.map(r => r.impressions)}::int[], ${part.map(r => r.ctr)}::float8[], ${part.map(r => r.position)}::float8[])
        AS t(d, q, p, c, v, k, im, ct, po)
      ON CONFLICT ("date","query","page","country","device") DO UPDATE
        SET "clicks" = EXCLUDED."clicks", "impressions" = EXCLUDED."impressions", "ctr" = EXCLUDED."ctr", "position" = EXCLUDED."position", "fetchedAt" = now()`;
    n += part.length;
  }
  return n;
}

export async function gscHistorySync(): Promise<JobResult> {
  const account = parseServiceAccount(gscAccountRaw());
  if (!account) throw new JobSkip("Search Console is not set up.");
  const host = hooks.host ?? new URL(process.env.APP_URL || "https://neroufinder.com").host;
  const newest = (await prisma.$queryRaw<{ d: string | null }[]>`SELECT to_char(max("date"), 'YYYY-MM-DD') AS d FROM "seo_gsc_daily"`)[0]?.d ?? null;
  const span = historySpan(newest, nowMs());
  if (!span) return { rows: 0, detail: { note: "nothing new to read" } };
  const send = hooks.send ?? fetch;
  const session = await withBackoff(() => openSession(account, host, send, nowMs()));
  let stored = 0;
  const read = await fetchSearchHistory(session, span.from, span.to, async rows => { stored += await storeGscRows(rows); }, { send, wrap: fn => withBackoff(fn) });
  return { rows: stored, units: read, detail: { site: session.site, from: span.from, to: span.to, backfill: newest === null } };
}

// ---------------------------------------------------------------------------------------------
// Job: places list
// ---------------------------------------------------------------------------------------------

export async function taxonomySync(): Promise<JobResult> {
  const db = readDb();
  const rows = buildTaxonomy(db.locations, db.properties.map(p => p.district || "").filter(Boolean));
  const mine = new Map((await prisma.seoLocation.findMany({ select: { id: true, source: true } })).map(r => [r.id, r.source]));
  let written = 0;
  // the country first: every other row points at it
  const ordered = [...rows].sort((a, b) => (a.id === COUNTRY_ID ? -1 : b.id === COUNTRY_ID ? 1 : 0));
  for (const r of ordered) {
    if (mine.get(r.id) === "admin") continue; // an admin's own row is never overwritten
    const parentId = r.parentId && (r.parentId === COUNTRY_ID || rows.some(x => x.id === r.parentId)) ? r.parentId : null;
    await prisma.seoLocation.upsert({
      where: { id: r.id },
      create: { id: r.id, parentId, level: r.level, nameEn: r.nameEn, nameAr: r.nameAr, aliases: r.aliases, source: r.source },
      // the parent is kept as it is once set: someone may have placed the district in a city
      update: { level: r.level, nameEn: r.nameEn, nameAr: r.nameAr, aliases: r.aliases, source: r.source }
    });
    written++;
  }
  return { rows: written, detail: { places: rows.length } };
}

// ---------------------------------------------------------------------------------------------
// What the admin screen shows
// ---------------------------------------------------------------------------------------------

export async function engineStatus() {
  const killed = engineKilled();
  const jobs = await prisma.seoJob.findMany();
  const runs = await prisma.seoJobRun.findMany({ orderBy: { startedAt: "desc" }, take: 20 });
  // a refused second click ("already running") is not the job's result: show the run that actually did the work
  const lastOf = (name: string) => runs.find(r => r.jobName === name && r.status !== "skipped_locked");
  const gsc = (await prisma.$queryRaw<{ rows: bigint; days: bigint; oldest: string | null; newest: string | null; clicks: bigint | null; impressions: bigint | null }[]>`
    SELECT count(*) AS rows, count(DISTINCT "date") AS days, to_char(min("date"), 'YYYY-MM-DD') AS oldest, to_char(max("date"), 'YYYY-MM-DD') AS newest,
           sum("clicks") AS clicks, sum("impressions") AS impressions FROM "seo_gsc_daily"`)[0];
  const places = await prisma.seoLocation.count();
  const account = parseServiceAccount(gscAccountRaw());
  return {
    killed,
    flags: FLAGS.map(f => ({ ...f, on: flagOn(f.name) })),
    jobs: JOBS.map(j => {
      const row = jobs.find(x => x.name === j.name);
      const last = lastOf(j.name);
      return { name: j.name, en: j.en, ar: j.ar, schedule: j.schedule, flag: j.flag, on: flagOn(j.flag), running: !!row?.lockedUntil && row.lockedUntil.getTime() > nowMs(), lastStatus: last?.status ?? null, lastAt: last?.startedAt ?? null, lastRows: last?.rowsProcessed ?? null, lastError: last?.error ?? null };
    }),
    runs: runs.map(r => ({ id: r.id, job: r.jobName, status: r.status, startedAt: r.startedAt, finishedAt: r.finishedAt, rows: r.rowsProcessed, error: r.error })),
    providers: providerStatuses(),
    gscHistory: { rows: Number(gsc.rows), days: Number(gsc.days), oldest: gsc.oldest, newest: gsc.newest, clicks: Number(gsc.clicks ?? 0), impressions: Number(gsc.impressions ?? 0), account: account?.email ?? null },
    places
  };
}
