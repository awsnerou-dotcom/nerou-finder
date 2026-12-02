// Admin: "Growth Intelligence". What Google really shows for the site (labelled Actual), the keywords and groups of searches built from it, the
// homes that answer them, the pages and their gates (with a review queue), problems the daily check found, where inquiries came from, and
// competitors. Everything here is stored data read from the growth engine; nothing is estimated (a market volume says "n/a" until a
// paid data provider is set up).
import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, LineChart } from "lucide-react";
import { Button } from "./ui/Button.js";

async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Something went wrong.");
  return body as T;
}

/** A CSV the server builds, saved through the browser (the request needs the admin's sign-in, so a plain link will not do). */
async function download(path: string, name: string) {
  const token = localStorage.getItem("token");
  const res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error("Could not export.");
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

const TABS = ["overview", "keywords", "clusters", "pages", "demand", "alerts", "inquiries", "competitors", "settings"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, [string, string]> = {
  overview: ["Overview", "نظرة عامة"], keywords: ["Keywords", "الكلمات"], clusters: ["Groups", "المجموعات"], pages: ["Pages", "الصفحات"], demand: ["Homes to find", "عقارات مطلوبة"],
  alerts: ["Alerts", "التنبيهات"], inquiries: ["Inquiries", "الاستفسارات"], competitors: ["Competitors", "المنافسون"], settings: ["Settings", "الإعدادات"]
};

const card = "bg-surface border border-border rounded-xl";
const th = "p-2.5 text-start font-semibold";
const td = "p-2.5 align-top";
const input = "border border-border rounded-lg bg-surface px-2.5 py-1.5 text-xs text-ink";

export default function GrowthDashboard({ isRtl }: { isRtl: boolean }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState("");
  const fail = (e: any) => setError(e?.message || "Something went wrong.");

  return (
    <section className={`${card} p-4 space-y-4 text-xs`} data-testid="growth-dashboard">
      <div>
        <h4 className="font-bold text-ink flex items-center gap-2"><LineChart size={14} className="text-gold" />{t("Growth Intelligence", "ذكاء النمو")}</h4>
        <p className="text-ink-muted mt-0.5 max-w-2xl">
          {t("Real Google figures are labelled Actual. Market volume and competitor figures need a paid data provider and show n/a until one is set up: nothing here is estimated or invented.",
            "أرقام جوجل الحقيقية مكتوب عليها «فعلي». حجم السوق وأرقام المنافسين تحتاج مزوّد بيانات مدفوعاً وتظهر «غير متاح» حتى يُعدّ: لا شيء هنا مقدَّر أو مختلق.")}
        </p>
      </div>
      <div className="flex gap-1.5 flex-wrap" role="tablist">
        {TABS.map(k => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setError(""); }}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${tab === k ? "bg-gold text-white border-gold" : "border-border text-ink-muted hover:text-ink"}`}>{t(...TAB_LABEL[k])}</button>
        ))}
      </div>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {tab === "overview" && <Overview t={t} fail={fail} />}
      {tab === "keywords" && <Keywords t={t} fail={fail} />}
      {tab === "clusters" && <Clusters t={t} fail={fail} />}
      {tab === "pages" && <Pages t={t} fail={fail} />}
      {tab === "demand" && <Demand t={t} fail={fail} />}
      {tab === "alerts" && <Alerts t={t} fail={fail} />}
      {tab === "inquiries" && <Inquiries t={t} fail={fail} />}
      {tab === "competitors" && <Competitors t={t} fail={fail} />}
      {tab === "settings" && <Settings t={t} fail={fail} />}
    </section>
  );
}

type P = { t: (en: string, ar: string) => string; fail: (e: any) => void };
const num = (n: number | null | undefined, d = 0) => (n === null || n === undefined ? "n/a" : n.toLocaleString("en-US", { maximumFractionDigits: d }));
const pct = (n: number | null | undefined) => (n === null || n === undefined ? "n/a" : `${(n * 100).toFixed(1)}%`);

function useData<T>(path: string, fail: (e: any) => void): [T | null, () => void] {
  const [data, setData] = useState<T | null>(null);
  const load = useCallback(() => { api<T>(path).then(setData).catch(fail); }, [path, fail]);
  useEffect(() => { load(); }, [load]);
  return [data, load];
}

function Kpi({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className={`${card} p-3 ${warn ? "border-danger/40" : ""}`}>
      <p className={`text-[11px] font-semibold ${warn ? "text-danger" : "text-ink-muted"}`}>{label}</p>
      <p className="mt-1 font-serif text-xl font-semibold text-ink">{value}</p>
      {sub && <p className="text-ink-muted">{sub}</p>}
    </div>
  );
}

function Overview({ t, fail }: P) {
  const [o] = useData<any>("/api/admin/seo-engine/overview", fail);
  if (!o) return <p className="text-ink-muted">{t("Loading…", "جارٍ التحميل…")}</p>;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label={t("Keywords", "الكلمات")} value={num(o.keywords.total)} sub={`${t("Arabic", "عربي")} ${num(o.keywords.ar)} · ${t("English", "إنجليزي")} ${num(o.keywords.en)}`} />
        <Kpi label={t("New keywords", "كلمات جديدة")} value={num(o.keywords.newToday)} sub={`${t("this week", "هذا الأسبوع")}: ${num(o.keywords.newThisWeek)}`} />
        <Kpi label={t("Opportunities", "فرص")} value={num(o.keywords.opportunities)} sub={t("score 50+ with real Google views", "درجة 50+ مع ظهور فعلي في جوجل")} />
        <Kpi label={t("Open alerts", "تنبيهات مفتوحة")} value={num(o.alerts.open)} warn={o.alerts.open > 0} />
      </div>
      <p className="font-semibold text-ink">{t("Actual — Google Search Console", "فعلي — Google Search Console")} <span className="font-normal text-ink-muted">({o.gsc.from ? `${o.gsc.from} → ${o.gsc.to}` : t("nothing stored yet", "لا شيء محفوظ بعد")})</span></p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label={t("Clicks", "النقرات")} value={num(o.gsc.clicks)} />
        <Kpi label={t("Views (impressions)", "مرات الظهور")} value={num(o.gsc.impressions)} />
        <Kpi label="CTR" value={pct(o.gsc.ctr)} />
        <Kpi label={t("Average position", "متوسط الترتيب")} value={num(o.gsc.position, 1)} />
      </div>
      <p className="font-semibold text-ink">{t("Estimated — market volume", "تقديري — حجم السوق")}</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label={t("Market search volume", "حجم البحث في السوق")} value="n/a" sub={t("needs a paid data provider", "يحتاج مزوّد بيانات مدفوعاً")} />
        <Kpi label={t("Competitor gaps", "فجوات المنافسين")} value={o.competitors.tracked ? num(o.competitors.gaps) : "n/a"} sub={`${t("tracked", "متابَع")}: ${o.competitors.tracked}`} />
      </div>
      <p className="font-semibold text-ink">{t("Pages, homes and inquiries", "الصفحات والعقارات والاستفسارات")}</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label={t("Active pages", "صفحات فعّالة")} value={num(o.pages.active)} />
        <Kpi label={t("Verified in Google's index", "مؤكدة في فهرس جوجل")} value={num(o.pages.verifiedIndexed)} sub={t("only what Google confirmed", "فقط ما أكدته جوجل")} />
        <Kpi label={t("Searches with homes", "عمليات بحث لها عقارات")} value={pct(o.matching.rate)} sub={`${num(o.matching.withMatch)} / ${num(o.matching.clusters)}`} />
        <Kpi label={t("Searches without enough homes", "عمليات بحث بلا عقارات كافية")} value={num(o.matching.unmatchedDemand)} warn={o.matching.unmatchedDemand > 0} />
        <Kpi label={t("Inquiries (30 days)", "استفسارات (30 يوماً)")} value={num(o.inquiries.last30)} sub={`${t("with a known source", "بمصدر معروف")}: ${num(o.inquiries.withSource)}`} />
        <Kpi label={t("From Google search", "من بحث جوجل")} value={num(o.inquiries.organic)} />
      </div>
    </div>
  );
}

function Keywords({ t, fail }: P) {
  const [f, setF] = useState({ q: "", lang: "", status: "", source: "", minScore: "" });
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), page: String(page), size: "30" }).toString();
  const [d] = useData<any>(`/api/admin/seo-engine/keywords?${qs}`, fail);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center">
        <input className={input} placeholder={t("Search a keyword", "ابحث عن كلمة")} value={f.q} onChange={e => { setPage(1); setF({ ...f, q: e.target.value }); }} />
        <select className={input} value={f.lang} onChange={e => { setPage(1); setF({ ...f, lang: e.target.value }); }}><option value="">{t("Any language", "كل اللغات")}</option><option value="ar">العربية</option><option value="en">English</option></select>
        <select className={input} value={f.status} onChange={e => { setPage(1); setF({ ...f, status: e.target.value }); }}>
          <option value="">{t("Any status", "كل الحالات")}</option><option value="opportunity">{t("Opportunity", "فرصة")}</option><option value="validated">{t("Validated", "مؤكدة")}</option><option value="candidate">{t("Idea only", "فكرة فقط")}</option>
        </select>
        <select className={input} value={f.source} onChange={e => { setPage(1); setF({ ...f, source: e.target.value }); }}><option value="">{t("Any source", "كل المصادر")}</option><option value="gsc">{t("Seen on Google", "ظهرت في جوجل")}</option><option value="ideas">{t("Our ideas", "أفكارنا")}</option></select>
        <input className={`${input} w-24`} type="number" min={0} max={100} placeholder={t("Min score", "أدنى درجة")} value={f.minScore} onChange={e => { setPage(1); setF({ ...f, minScore: e.target.value }); }} />
        <Button variant="secondary" size="sm" leftIcon={<Download size={12} />} onClick={() => download("/api/admin/seo-engine/export/keywords.csv", "keywords.csv").catch(fail)}>CSV</Button>
      </div>
      {!d ? <p className="text-ink-muted">{t("Loading…", "جارٍ التحميل…")}</p> : (
        <>
          <div className="overflow-x-auto border border-border rounded-lg">
            <table className="w-full"><thead className="bg-surface-2 text-ink-muted"><tr>
              <th className={th}>{t("Keyword", "الكلمة")}</th><th className={th}>{t("Intent / type / place", "النية / النوع / المنطقة")}</th><th className={th}>{t("Google views (actual)", "ظهور جوجل (فعلي)")}</th><th className={th}>{t("Position (actual)", "الترتيب (فعلي)")}</th><th className={th}>{t("Score", "الدرجة")}</th><th className={th}>{t("Status", "الحالة")}</th>
            </tr></thead><tbody className="divide-y divide-surface-2">
              {d.items.map((k: any) => (
                <React.Fragment key={k.id}>
                  <tr>
                    <td className={td}><span dir="auto" className="font-semibold text-ink">{k.keyword}</span><span className="block text-ink-muted">{k.language === "ar" ? "AR" : "EN"} · {k.sources.join(", ")}</span></td>
                    <td className={td}>{[k.transactionIntent, k.propertyType, k.locationId, k.bedrooms != null ? `${k.bedrooms} bd` : null].filter(Boolean).join(" · ") || "—"}</td>
                    <td className={td}>{k.gscImpressions != null ? num(k.gscImpressions) : "n/a"}</td>
                    <td className={td}>{k.gscPosition != null ? num(k.gscPosition, 1) : "n/a"}</td>
                    <td className={td}>{k.opportunityScore != null ? <button className="underline text-gold-active" onClick={() => setOpen(open === k.id ? null : k.id)}>{num(k.opportunityScore, 0)} · {t("why?", "لماذا؟")}</button> : "n/a"}</td>
                    <td className={td}>{k.status}</td>
                  </tr>
                  {open === k.id && k.scoreBreakdown && (
                    <tr><td colSpan={6} className="bg-surface-2 p-3">
                      <ul className="space-y-0.5">
                        {Object.entries(k.scoreBreakdown.components as Record<string, { value: number | null; weight: number; note: string }>).map(([name, c]) => (
                          <li key={name}><strong className="text-ink">{name}</strong> (×{c.weight}): {c.value === null ? "n/a" : c.value.toFixed(2)} — {c.note}</li>
                        ))}
                      </ul>
                      <p className="mt-1 text-ink-muted">{t("Confidence", "الثقة")}: {Math.round(k.scoreBreakdown.confidence * 100)}%{k.scoreBreakdown.cap ? ` · ${k.scoreBreakdown.cap}` : ""}</p>
                    </td></tr>
                  )}
                </React.Fragment>
              ))}
              {d.items.length === 0 && <tr><td className={td} colSpan={6}>{t("Nothing yet. Keywords appear after the first Search Console history is stored.", "لا شيء بعد. تظهر الكلمات بعد حفظ أول سجل من Search Console.")}</td></tr>}
            </tbody></table>
          </div>
          <Pager d={d} page={page} setPage={setPage} t={t} />
        </>
      )}
    </div>
  );
}

function Pager({ d, page, setPage, t }: { d: { total: number; size: number }; page: number; setPage: (n: number) => void; t: P["t"] }) {
  const pages = Math.max(1, Math.ceil(d.total / d.size));
  return (
    <div className="flex items-center gap-2 text-ink-muted">
      <span>{d.total.toLocaleString()} {t("results", "نتيجة")}</span>
      <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</Button>
      <span>{page} / {pages}</span>
      <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>›</Button>
    </div>
  );
}

function Clusters({ t, fail }: P) {
  const [page, setPage] = useState(1);
  const [d] = useData<any>(`/api/admin/seo-engine/clusters?page=${page}&size=30`, fail);
  if (!d) return <p className="text-ink-muted">{t("Loading…", "جارٍ التحميل…")}</p>;
  return (
    <div className="space-y-3">
      <p className="text-ink-muted">{t("One group = one deal, one kind of home, one place, one size, one language.", "المجموعة = صفقة واحدة، نوع عقار واحد، منطقة واحدة، حجم واحد، لغة واحدة.")}</p>
      <div className="overflow-x-auto border border-border rounded-lg"><table className="w-full"><thead className="bg-surface-2 text-ink-muted"><tr>
        <th className={th}>{t("Group", "المجموعة")}</th><th className={th}>{t("Main keyword", "الكلمة الرئيسية")}</th><th className={th}>{t("Keywords", "كلمات")}</th><th className={th}>{t("Google views (actual)", "ظهور جوجل (فعلي)")}</th><th className={th}>{t("Homes", "عقارات")}</th><th className={th}>{t("Page", "الصفحة")}</th>
      </tr></thead><tbody className="divide-y divide-surface-2">
        {d.items.map((c: any) => (
          <tr key={c.id}><td className={td}><span dir="ltr">{c.key}</span></td><td className={td} dir="auto">{c.primaryKeyword || "—"}</td><td className={td}>{c.keywordCount}</td><td className={td}>{num(c.demandImpressions)}</td><td className={td}>{c.matchCount}</td>
            <td className={td}>{c.targetPath ? <a className="text-gold-active underline" href={c.targetPath} target="_blank" rel="noopener noreferrer"><span dir="ltr">{c.targetPath}</span></a> : "—"}</td></tr>
        ))}
        {d.items.length === 0 && <tr><td className={td} colSpan={6}>{t("No groups yet.", "لا مجموعات بعد.")}</td></tr>}
      </tbody></table></div>
      <Pager d={d} page={page} setPage={setPage} t={t} />
    </div>
  );
}

function Pages({ t, fail }: P) {
  const [queue, setQueue] = useState(true);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const qs = `${queue ? "queue=1&" : ""}${status ? `status=${status}&` : ""}page=${page}&size=30`;
  const [d, reload] = useData<any>(`/api/admin/seo-engine/pages?${qs}`, fail);
  const [act, setAct] = useState<{ id: number; action: string } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!act) return;
    setBusy(true);
    try { await api(`/api/admin/seo-engine/pages/${act.id}/review`, { method: "POST", body: JSON.stringify({ action: act.action, reason }) }); setAct(null); setReason(""); reload(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const statusText: Record<string, string> = { published: t("Published", "منشورة"), draft: t("Waiting", "بالانتظار"), review: t("Needs review", "تحتاج مراجعة"), noindex: t("Hidden from Google", "مخفية عن جوجل"), retired: t("Closed (no homes)", "مغلقة (بلا عقارات)") };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={queue} onChange={e => { setQueue(e.target.checked); setPage(1); }} />{t("Review queue only (waiting, in review, hidden)", "قائمة المراجعة فقط (بالانتظار، تحتاج مراجعة، مخفية)")}</label>
        {!queue && <select className={input} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">{t("Any status", "كل الحالات")}</option>{Object.keys(statusText).map(s => <option key={s} value={s}>{statusText[s]}</option>)}</select>}
        <Button variant="secondary" size="sm" leftIcon={<Download size={12} />} onClick={() => download("/api/admin/seo-engine/export/pages.csv", "pages.csv").catch(fail)}>CSV</Button>
      </div>
      {d?.byStatus && <p className="text-ink-muted">{d.byStatus.map((s: any) => `${statusText[s.status] || s.status}: ${s.count}`).join(" · ")}</p>}
      {act && (
        <div className={`${card} p-3 space-y-2`}>
          <p className="font-semibold text-ink">{act.action === "approve" ? t("Publish this page anyway", "انشر هذه الصفحة رغم ذلك") : act.action === "reject" ? t("Keep this page out of Google", "أبقِ هذه الصفحة خارج جوجل") : t("Give it back to the rules", "أعدها إلى القواعد")}</p>
          <input className={`${input} w-full`} placeholder={t("Reason (kept with the decision)", "السبب (يُحفظ مع القرار)")} value={reason} onChange={e => setReason(e.target.value)} />
          <div className="flex gap-2"><Button size="sm" disabled={busy || reason.trim().length < 3} onClick={submit}>{t("Confirm", "تأكيد")}</Button><Button variant="secondary" size="sm" onClick={() => { setAct(null); setReason(""); }}>{t("Cancel", "إلغاء")}</Button></div>
        </div>
      )}
      {!d ? <p className="text-ink-muted">{t("Loading…", "جارٍ التحميل…")}</p> : (
        <>
          <div className="overflow-x-auto border border-border rounded-lg"><table className="w-full"><thead className="bg-surface-2 text-ink-muted"><tr>
            <th className={th}>{t("Address", "العنوان")}</th><th className={th}>{t("Status", "الحالة")}</th><th className={th}>{t("Homes", "عقارات")}</th><th className={th}>{t("Quality", "الجودة")}</th><th className={th}>{t("Google (actual, 28 days)", "جوجل (فعلي، 28 يوماً)")}</th><th className={th}>{t("In Google's index", "في فهرس جوجل")}</th><th className={th} />
          </tr></thead><tbody className="divide-y divide-surface-2">
            {d.items.map((p: any) => (
              <tr key={p.id}>
                <td className={td}><a className="text-gold-active underline" href={p.slug} target="_blank" rel="noopener noreferrer"><span dir="ltr">{p.slug}</span></a><span className="block text-ink-muted">{p.origin === "legacy" ? t("existing page", "صفحة قائمة") : p.origin === "report" ? t("price report", "تقرير أسعار") : t("new page", "صفحة جديدة")}</span></td>
                <td className={td}>{statusText[p.status] || p.status}<span className="block text-ink-muted">{p.statusReason}</span></td>
                <td className={td}>{p.propertyCount}</td><td className={td}>{p.qualityScore != null ? Math.round(p.qualityScore) : "—"}</td>
                <td className={td}>{p.gsc ? `${num(p.gsc.clicks)} ${t("clicks", "نقرة")} · ${num(p.gsc.impressions)} ${t("views", "ظهور")} · ${t("pos", "ترتيب")} ${num(p.gsc.position, 1)}` : "n/a"}</td>
                <td className={td}>{p.indexedStatus === "indexed" ? <span className="text-success font-bold inline-flex items-center gap-1"><CheckCircle2 size={12} />{t("Verified", "مؤكدة")}</span> : p.indexedStatus === "not_indexed" ? <span>{t("Not indexed", "غير مفهرسة")}<span className="block text-ink-muted">{p.indexedDetail}</span></span> : <span className="text-ink-muted">{t("not checked yet", "لم تُفحص بعد")}</span>}</td>
                <td className={`${td} space-x-1 rtl:space-x-reverse whitespace-nowrap`}>
                  {p.status !== "retired" && p.status !== "published" && <Button size="sm" variant="secondary" onClick={() => setAct({ id: p.id, action: "approve" })}>{t("Publish", "انشر")}</Button>}
                  {p.status !== "retired" && p.status !== "noindex" && <Button size="sm" variant="secondary" onClick={() => setAct({ id: p.id, action: "reject" })}>{t("Hide", "أخفِ")}</Button>}
                  {p.reviewedBy && <Button size="sm" variant="secondary" onClick={() => setAct({ id: p.id, action: "restore" })}>{t("Undo", "تراجع")}</Button>}
                </td>
              </tr>
            ))}
            {d.items.length === 0 && <tr><td className={td} colSpan={7}>{queue ? t("Nothing waiting. Every page is either published or closed.", "لا شيء بالانتظار. كل صفحة إما منشورة أو مغلقة.") : t("No pages.", "لا صفحات.")}</td></tr>}
          </tbody></table></div>
          <Pager d={d} page={page} setPage={setPage} t={t} />
        </>
      )}
    </div>
  );
}

function Demand({ t, fail }: P) {
  const [d] = useData<any>("/api/admin/seo-engine/unmatched", fail);
  if (!d) return <p className="text-ink-muted">{t("Loading…", "جارٍ التحميل…")}</p>;
  return (
    <div className="space-y-3">
      <p className="text-ink-muted max-w-2xl">{t("People search for these on Google but we have too few homes for them. Ask agents to list them: this list is also emailed to the admins every week.", "يبحث الناس عن هذه على جوجل لكن عقاراتنا لا تكفيها. اطلب من الوكلاء إضافتها: هذه القائمة تصل المشرفين بالإيميل كل أسبوع.")}</p>
      <Button variant="secondary" size="sm" leftIcon={<Download size={12} />} onClick={() => download("/api/admin/seo-engine/export/unmatched.csv", "homes-to-find.csv").catch(fail)}>CSV</Button>
      <div className="overflow-x-auto border border-border rounded-lg"><table className="w-full"><thead className="bg-surface-2 text-ink-muted"><tr>
        <th className={th}>{t("Search", "البحث")}</th><th className={th}>{t("Google views (actual)", "ظهور جوجل (فعلي)")}</th><th className={th}>{t("Our homes", "عقاراتنا")}</th><th className={th}>{t("Needed", "المطلوب")}</th>
      </tr></thead><tbody className="divide-y divide-surface-2">
        {d.items.map((u: any) => <tr key={u.clusterId}><td className={td} dir="auto">{u.keyword}</td><td className={td}>{num(u.demandImpressions)}</td><td className={td}>{u.matchingListings}</td><td className={td}>{u.neededListings}</td></tr>)}
        {d.items.length === 0 && <tr><td className={td} colSpan={4}>{t("None: every search people make has enough homes.", "لا شيء: كل عمليات البحث لها عقارات كافية.")}</td></tr>}
      </tbody></table></div>
    </div>
  );
}

function Alerts({ t, fail }: P) {
  const [open, setOpen] = useState(true);
  const [d, reload] = useData<any>(`/api/admin/seo-engine/alerts${open ? "?open=1" : ""}`, fail);
  const resolve = async (id: number) => { try { await api(`/api/admin/seo-engine/alerts/${id}/resolve`, { method: "POST", body: "{}" }); reload(); } catch (e) { fail(e); } };
  if (!d) return <p className="text-ink-muted">{t("Loading…", "جارٍ التحميل…")}</p>;
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={open} onChange={e => setOpen(e.target.checked)} />{t("Open only", "المفتوحة فقط")}</label>
      <p className="text-ink-muted">{t("The daily check looks for a drop in Google views, pages that error or are slow, a shrinking sitemap and pages Google dropped. Each problem is reported once and closes by itself when fixed.", "الفحص اليومي يبحث عن انخفاض الظهور في جوجل، والصفحات المعطلة أو البطيئة، وانكماش خريطة الموقع، والصفحات التي أسقطتها جوجل. تُبلَّغ كل مشكلة مرة وتُغلق وحدها عند إصلاحها.")}</p>
      <ul className="divide-y divide-surface-2 border border-border rounded-lg">
        {d.items.map((a: any) => (
          <li key={a.id} className="p-3 flex items-start gap-3">
            <AlertTriangle size={14} className={a.severity === "critical" ? "text-danger mt-0.5" : "text-gold mt-0.5"} />
            <div className="min-w-0 flex-1"><p className="font-semibold text-ink">{a.title}</p><p className="text-ink-muted">{a.detail}</p><p className="text-ink-muted">{new Date(a.createdAt).toLocaleString("en-GB")}{a.resolvedAt ? ` · ${t("closed", "أُغلق")}` : ""}</p></div>
            {!a.resolvedAt && <Button size="sm" variant="secondary" onClick={() => resolve(a.id)}>{t("Close", "أغلق")}</Button>}
          </li>
        ))}
        {d.items.length === 0 && <li className="p-4 text-success flex items-center gap-1.5"><CheckCircle2 size={14} />{t("No problems found.", "لا مشاكل.")}</li>}
      </ul>
    </div>
  );
}

function Inquiries({ t, fail }: P) {
  const [d] = useData<any>("/api/admin/seo-engine/inquiries?days=30", fail);
  if (!d) return <p className="text-ink-muted">{t("Loading…", "جارٍ التحميل…")}</p>;
  return (
    <div className="space-y-3">
      <p className="text-ink-muted">{t(`Last ${d.days} days: ${d.total} inquiries, ${d.withTouch} with a known first page. Older inquiries and those from before this was switched on have no source.`, `آخر ${d.days} يوماً: ${d.total} استفساراً، منها ${d.withTouch} بصفحة دخول معروفة. الاستفسارات الأقدم أو التي سبقت تشغيل الميزة بلا مصدر.`)}</p>
      <Button variant="secondary" size="sm" leftIcon={<Download size={12} />} onClick={() => download("/api/admin/seo-engine/export/inquiries.csv", "inquiries-by-page.csv").catch(fail)}>CSV</Button>
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="overflow-x-auto border border-border rounded-lg"><table className="w-full"><thead className="bg-surface-2 text-ink-muted"><tr><th className={th}>{t("Channel", "القناة")}</th><th className={th}>{t("Inquiries", "استفسارات")}</th></tr></thead><tbody className="divide-y divide-surface-2">
          {d.byChannel.map((c: any) => <tr key={c.channel}><td className={td}>{c.channel}</td><td className={td}>{c.inquiries}</td></tr>)}
          {d.byChannel.length === 0 && <tr><td className={td} colSpan={2}>{t("None with a source yet.", "لا شيء بمصدر بعد.")}</td></tr>}
        </tbody></table></div>
        <div className="overflow-x-auto border border-border rounded-lg"><table className="w-full"><thead className="bg-surface-2 text-ink-muted"><tr><th className={th}>{t("First page of the visit", "أول صفحة في الزيارة")}</th><th className={th}>{t("Inquiries", "استفسارات")}</th><th className={th}>{t("From Google", "من جوجل")}</th></tr></thead><tbody className="divide-y divide-surface-2">
          {d.byPage.map((p: any) => <tr key={p.page}><td className={td}><span dir="ltr">{p.page}</span></td><td className={td}>{p.inquiries}</td><td className={td}>{p.organic}</td></tr>)}
          {d.byPage.length === 0 && <tr><td className={td} colSpan={3}>{t("None yet.", "لا شيء بعد.")}</td></tr>}
        </tbody></table></div>
      </div>
    </div>
  );
}

function Competitors({ t, fail }: P) {
  const [d, reload] = useData<any>("/api/admin/seo-engine/competitors", fail);
  const [domain, setDomain] = useState("");
  const [csv, setCsv] = useState<{ id: number; text: string } | null>(null);
  const [note, setNote] = useState("");
  const add = async () => { try { await api("/api/admin/seo-engine/competitors", { method: "POST", body: JSON.stringify({ domain }) }); setDomain(""); reload(); } catch (e) { fail(e); } };
  const remove = async (id: number) => { try { await api(`/api/admin/seo-engine/competitors/${id}`, { method: "DELETE" }); reload(); } catch (e) { fail(e); } };
  const send = async () => { if (!csv) return; try { const r = await api(`/api/admin/seo-engine/competitors/${csv.id}/keywords`, { method: "POST", body: JSON.stringify({ csv: csv.text }) }); setNote(t(`Imported ${r.imported} rankings.`, `تم استيراد ${r.imported} ترتيباً.`)); setCsv(null); reload(); } catch (e) { fail(e); } };
  if (!d) return <p className="text-ink-muted">{t("Loading…", "جارٍ التحميل…")}</p>;
  return (
    <div className="space-y-3">
      <p className="text-ink-muted max-w-2xl"><AlertTriangle size={12} className="inline me-1" />{t("No competitor data provider is set up (it needs a paid one), so nothing is fetched. Add a competitor and paste its rankings (lines like: keyword,position) from any tool you use; the gaps below are worked out from those.", "لا يوجد مزوّد بيانات للمنافسين (يحتاج مدفوعاً)، لذلك لا يُجلب شيء. أضف منافساً والصق ترتيباته (أسطر مثل: الكلمة،الترتيب) من أي أداة تستعملها؛ والفجوات أدناه تُحسب منها.")}</p>
      <div className="flex gap-2"><input className={`${input} flex-1`} placeholder="example.com" value={domain} onChange={e => setDomain(e.target.value)} /><Button size="sm" disabled={!domain.trim()} onClick={add}>{t("Add", "أضف")}</Button></div>
      {note && <p className="text-success">{note}</p>}
      <ul className="divide-y divide-surface-2 border border-border rounded-lg">
        {d.items.map((c: any) => (
          <li key={c.id} className="p-3 space-y-2">
            <div className="flex items-center gap-3"><span className="font-semibold text-ink" dir="ltr">{c.domain}</span><span className="text-ink-muted">{c.keywords} {t("rankings stored", "ترتيب محفوظ")}</span>
              <span className="ms-auto space-x-1 rtl:space-x-reverse"><Button size="sm" variant="secondary" onClick={() => setCsv({ id: c.id, text: "" })}>{t("Paste rankings", "الصق ترتيبات")}</Button><Button size="sm" variant="secondary" onClick={() => remove(c.id)}>{t("Remove", "احذف")}</Button></span></div>
            {csv?.id === c.id && <div className="space-y-2"><textarea className={`${input} w-full h-28`} dir="ltr" placeholder={"villas for rent in lusail,3\napartments for sale west bay,5,https://example.com/page"} value={csv.text} onChange={e => setCsv({ id: c.id, text: e.target.value })} /><Button size="sm" onClick={send}>{t("Import", "استيراد")}</Button></div>}
          </li>
        ))}
        {d.items.length === 0 && <li className="p-4 text-ink-muted">{t("No competitors yet.", "لا منافسين بعد.")}</li>}
      </ul>
      <div className="flex items-center gap-2"><p className="font-semibold text-ink">{t("Gaps: they rank in the top 20, we do not or are far behind", "الفجوات: يظهرون في أفضل 20 ولا نظهر أو نحن بعيدون")}</p><Button variant="secondary" size="sm" leftIcon={<Download size={12} />} onClick={() => download("/api/admin/seo-engine/export/gaps.csv", "competitor-gaps.csv").catch(fail)}>CSV</Button></div>
      <div className="overflow-x-auto border border-border rounded-lg"><table className="w-full"><thead className="bg-surface-2 text-ink-muted"><tr><th className={th}>{t("Search", "البحث")}</th><th className={th}>{t("Gap", "الفجوة")}</th><th className={th}>{t("Best competitor", "أفضل منافس")}</th><th className={th}>{t("Us", "نحن")}</th></tr></thead><tbody className="divide-y divide-surface-2">
        {d.gaps.map((g: any) => <tr key={g.key}><td className={td} dir="auto">{g.keyword}</td><td className={td}>{g.kind === "missing" ? t("we are absent", "غائبون") : t("we are behind", "متأخرون")}</td><td className={td}><span dir="ltr">{g.best.competitor}</span> #{g.best.position}</td><td className={td}>{g.ourPosition != null ? `#${num(g.ourPosition, 1)}` : "—"}</td></tr>)}
        {d.gaps.length === 0 && <tr><td className={td} colSpan={4}>{t("n/a — no rankings imported yet.", "غير متاح — لم تُستورد ترتيبات بعد.")}</td></tr>}
      </tbody></table></div>
    </div>
  );
}

function Settings({ t, fail }: P) {
  const [s, setS] = useState<any>(null);
  const [saved, setSaved] = useState("");
  useEffect(() => { api("/api/admin/seo-engine/settings").then(setS).catch(fail); }, [fail]);
  if (!s) return <p className="text-ink-muted">{t("Loading…", "جارٍ التحميل…")}</p>;
  const save = async () => {
    try { await api("/api/admin/seo-engine/settings", { method: "POST", body: JSON.stringify({ weights: s.weights, dailyPageCap: s.dailyPageCap, minListings: s.gates.minListings }) }); setSaved(t("Saved. The next scoring run uses it.", "تم الحفظ. تستعمله أول جولة تقييم قادمة.")); } catch (e) { fail(e); }
  };
  return (
    <div className="space-y-3 max-w-xl">
      <p className="font-semibold text-ink">{t("How much each part counts in a keyword's score", "وزن كل عنصر في درجة الكلمة")}</p>
      <div className="grid grid-cols-2 gap-2">
        {Object.keys(s.weights).map(k => (
          <label key={k} className="flex items-center justify-between gap-2"><span>{k}</span><input type="number" min={0} max={100} className={`${input} w-20`} value={s.weights[k]} onChange={e => setS({ ...s, weights: { ...s.weights, [k]: Number(e.target.value) } })} /></label>
        ))}
      </div>
      <p className="font-semibold text-ink">{t("New pages", "الصفحات الجديدة")}</p>
      <label className="flex items-center justify-between gap-2"><span>{t("Homes a new page needs before it is published", "عقارات لازمة قبل نشر صفحة جديدة")}</span><input type="number" min={1} max={50} className={`${input} w-20`} value={s.gates.minListings} onChange={e => setS({ ...s, gates: { ...s.gates, minListings: Number(e.target.value) } })} /></label>
      <label className="flex items-center justify-between gap-2"><span>{t("New pages published per day at most", "أقصى صفحات جديدة تُنشر يومياً")}</span><input type="number" min={0} max={100} className={`${input} w-20`} value={s.dailyPageCap} onChange={e => setS({ ...s, dailyPageCap: Number(e.target.value) })} /></label>
      <p className="text-ink-muted">{t("Pages that already existed are never affected by these.", "الصفحات الموجودة سابقاً لا تتأثر بهذه الإعدادات.")}</p>
      <Button size="sm" onClick={save}>{t("Save", "حفظ")}</Button>
      {saved && <p className="text-success">{saved}</p>}
    </div>
  );
}
