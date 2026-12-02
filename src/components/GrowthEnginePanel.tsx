// Admin: the growth engine (docs/seo-engine-phase0.md). Switches (all off until turned on here), what each background job did last, how much
// real Search Console history is stored, which data sources are set up, and the run log. Real Google figures are always labelled "Actual".
import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, Play, TrendingUp } from "lucide-react";
import { Button } from "./ui/Button.js";

interface Flag { name: string; en: string; ar: string; descEn: string; descAr: string; available: boolean; on: boolean }
interface Job { name: string; en: string; ar: string; schedule: string; flag: string; on: boolean; running: boolean; lastStatus: string | null; lastAt: string | null; lastRows: number | null; lastError: string | null }
interface Run { id: number; job: string; status: string; startedAt: string; finishedAt: string | null; rows: number; error: string | null }
interface Status {
  killed: boolean; flags: Flag[]; jobs: Job[]; runs: Run[]; places: number;
  providers: { id: string; name: string; kind: "actual" | "estimate"; configured: boolean; reason?: string }[];
  gscHistory: { rows: number; days: number; oldest: string | null; newest: string | null; clicks: number; impressions: number; account: string | null };
}

async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Something went wrong.");
  return body as T;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "—");

export default function GrowthEnginePanel({ isRtl }: { isRtl: boolean }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try { setData(await api<Status>("/api/admin/seo-engine")); setError(""); } catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // a job that was just started finishes in the background: look again shortly
  useEffect(() => {
    if (!data?.jobs.some(j => j.running)) return;
    const id = setTimeout(load, 4000);
    return () => clearTimeout(id);
  }, [data, load]);

  const toggle = async (name: string, on: boolean) => {
    setBusy(name); setError("");
    try { setData(await api<Status>("/api/admin/seo-engine/flags", { method: "POST", body: JSON.stringify({ name, on }) })); } catch (e: any) { setError(e.message); } finally { setBusy(""); }
  };
  const run = async (name: string) => {
    setBusy(`run:${name}`); setError("");
    try { setData((await api<{ status: Status }>(`/api/admin/seo-engine/jobs/${name}/run`, { method: "POST", body: "{}" })).status); } catch (e: any) { setError(e.message); } finally { setBusy(""); }
  };

  const card = "bg-surface border border-border rounded-xl";
  if (!data) return <section className={`${card} p-4 text-xs`}>{error ? <p role="alert" className="text-danger">{error}</p> : <p className="text-ink-muted">{t("Loading the growth engine…", "جارٍ تحميل محرك النمو…")}</p>}</section>;

  const g = data.gscHistory;
  const statusText = (s: string | null) => ({ ok: t("OK", "نجح"), failed: t("Failed", "فشل"), skipped: t("Skipped", "تخطّى"), skipped_locked: t("Already running", "قيد التشغيل"), running: t("Running", "يعمل") } as Record<string, string>)[s || ""] || "—";

  return (
    <section className={`${card} p-4 space-y-4 text-xs`} data-testid="growth-engine">
      <div>
        <h4 className="font-bold text-ink flex items-center gap-2"><TrendingUp size={14} className="text-gold" />{t("Growth engine", "محرك النمو")}</h4>
        <p className="text-ink-muted mt-0.5 max-w-2xl">
          {t("Keeps real Google search results over time and notes where each inquiry came from. Everything is off until you switch it on. Figures from Google are labelled Actual; nothing here is estimated.",
            "يحفظ نتائج البحث الحقيقية من جوجل عبر الزمن ويسجّل مصدر كل استفسار. كل شيء مطفأ حتى تشغّله. أرقام جوجل مكتوب عليها «فعلي»؛ لا شيء هنا تقديري.")}
        </p>
      </div>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {data.killed && <p role="alert" className="text-danger flex items-center gap-1.5"><AlertTriangle size={13} />{t("The engine is forced off by the server setting SEO_ENGINE=off.", "المحرك مُطفأ بإعداد الخادم SEO_ENGINE=off.")}</p>}

      <div className="space-y-2">
        <p className="font-semibold text-ink">{t("Switches", "المفاتيح")}</p>
        <ul className="divide-y divide-surface-2 border border-border rounded-lg">
          {data.flags.map(f => (
            <li key={f.name} className={`p-3 flex items-start gap-3 ${f.available ? "" : "opacity-60"}`}>
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-gold" checked={f.on} disabled={!f.available || busy === f.name || data.killed}
                onChange={e => toggle(f.name, e.target.checked)} aria-label={isRtl ? f.ar : f.en} />
              <div className="min-w-0">
                <p className="font-semibold text-ink">{isRtl ? f.ar : f.en} {!f.available && <span className="font-normal text-ink-muted">({t("not built yet", "غير مبني بعد")})</span>}</p>
                <p className="text-ink-muted">{isRtl ? f.descAr : f.descEn}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        <div className="border border-border rounded-lg p-3">
          <p className="text-[11px] font-semibold text-ink-muted">{t("Stored Search Console days", "أيام Search Console المحفوظة")} · {t("Actual", "فعلي")}</p>
          <p className="mt-1 font-serif text-xl font-semibold text-ink">{g.days}</p>
          <p className="text-ink-muted">{g.oldest ? `${g.oldest} → ${g.newest}` : t("nothing stored yet", "لا شيء محفوظ بعد")}</p>
        </div>
        <div className="border border-border rounded-lg p-3">
          <p className="text-[11px] font-semibold text-ink-muted">{t("Clicks / views in storage", "نقرات / ظهور محفوظ")} · {t("Actual", "فعلي")}</p>
          <p className="mt-1 font-serif text-xl font-semibold text-ink">{g.clicks.toLocaleString()} / {g.impressions.toLocaleString()}</p>
          <p className="text-ink-muted">{g.rows.toLocaleString()} {t("rows (phrases Google hides are not included)", "صف (العبارات التي تخفيها جوجل غير مشمولة)")}</p>
        </div>
        <div className="border border-border rounded-lg p-3">
          <p className="text-[11px] font-semibold text-ink-muted">{t("Places in the list", "المناطق في القائمة")}</p>
          <p className="mt-1 font-serif text-xl font-semibold text-ink">{data.places}</p>
        </div>
      </div>

      <div className="space-y-2">
        <p className="font-semibold text-ink">{t("Background jobs", "المهام الخلفية")}</p>
        <div className="overflow-x-auto border border-border rounded-lg">
          <table className="w-full text-start">
            <thead className="bg-surface-2 text-ink-muted"><tr>
              <th className="p-2.5 text-start">{t("Job", "المهمة")}</th><th className="p-2.5 text-start">{t("Switch", "المفتاح")}</th><th className="p-2.5 text-start">{t("Last run", "آخر تشغيل")}</th><th className="p-2.5 text-start">{t("Result", "النتيجة")}</th><th className="p-2.5" />
            </tr></thead>
            <tbody className="divide-y divide-surface-2">
              {data.jobs.map(j => (
                <tr key={j.name}>
                  <td className="p-2.5 font-semibold text-ink">{isRtl ? j.ar : j.en} <span className="font-normal text-ink-muted">({j.schedule})</span></td>
                  <td className="p-2.5">{j.on ? <span className="text-success font-bold inline-flex items-center gap-1"><CheckCircle2 size={12} />{t("On", "يعمل")}</span> : <span className="text-ink-muted">{t("Off", "مطفأ")}</span>}</td>
                  <td className="p-2.5">{j.running ? t("Running now…", "يعمل الآن…") : when(j.lastAt)}</td>
                  <td className="p-2.5">{statusText(j.lastStatus)}{j.lastRows != null && j.lastStatus === "ok" ? ` · ${j.lastRows.toLocaleString()} ${t("rows", "صف")}` : ""}{j.lastError ? <span className="block text-danger">{j.lastError}</span> : null}</td>
                  <td className="p-2.5 text-end"><Button variant="secondary" size="sm" leftIcon={<Play size={12} />} disabled={busy === `run:${j.name}` || j.running || data.killed} onClick={() => run(j.name)}>{t("Run now", "شغّل الآن")}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-2">
        <p className="font-semibold text-ink">{t("Data sources", "مصادر البيانات")}</p>
        <ul className="space-y-1">
          {data.providers.map(p => (
            <li key={p.id} className="flex items-start gap-2">
              {p.configured ? <CheckCircle2 size={13} className="text-success mt-0.5" /> : <AlertTriangle size={13} className="text-ink-muted mt-0.5" />}
              <span><span className="font-semibold text-ink">{p.name}</span> · {p.kind === "actual" ? t("Actual", "فعلي") : t("Estimate", "تقديري")} · {p.configured ? t("connected", "متصل") : <span className="text-ink-muted">{p.reason}</span>}</span>
            </li>
          ))}
        </ul>
      </div>

      {data.runs.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold text-ink">{t("Run log (latest 20)", "سجل التشغيل (آخر 20)")}</summary>
          <ul className="mt-2 divide-y divide-surface-2 border border-border rounded-lg">
            {data.runs.map(r => (
              <li key={r.id} className="p-2.5 flex flex-wrap gap-x-3">
                <span className="font-semibold text-ink">{r.job}</span><span>{statusText(r.status)}</span><span>{when(r.startedAt)}</span>
                {r.status === "ok" && <span>{r.rows.toLocaleString()} {t("rows", "صف")}</span>}
                {r.error && <span className="text-danger">{r.error}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
