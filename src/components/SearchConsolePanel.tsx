// Admin: Google Search Console inside the SEO centre. Until it is connected, the steps to connect it; afterwards, what people
// searched, the pages close to the first page (which the site now links to more), and a switch to stop that.
import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { Button } from "./ui/Button.js";
import type { SearchSummary, PageResult } from "../lib/searchConsole.js";
import type { Demand } from "../lib/queryGaps.js";

interface View {
  configured: boolean; accountEmail: string | null; keyUnreadable: boolean; fetchedAt?: string; site?: string; from?: string; to?: string; error?: string; boostOff?: boolean;
  summary?: SearchSummary; boosted: { path: string; label: string }[];
  demand?: Demand[]; autoPagesOff?: boolean;
}

const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token") || ""}` });

export default function SearchConsolePanel({ isRtl }: { isRtl: boolean }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const call = useCallback(async (url: string, init?: RequestInit) => {
    setBusy(true); setError("");
    try {
      const res = await fetch(url, { ...init, headers: auth() });
      if (!res.ok) throw new Error();
      setView(await res.json());
    } catch { setError(isRtl ? "تعذّر الاتصال بالخادم." : "Could not reach the server."); } finally { setBusy(false); }
  }, [isRtl]);
  useEffect(() => { call("/api/admin/search-console"); }, [call]);

  if (!view) return error ? <p role="alert" className="text-danger">{error}</p> : null;
  const s = view.summary;
  const pageList = (title: string, list: PageResult[]) => list.length > 0 && (
    <div className="space-y-1">
      <h5 className="font-bold text-ink">{title}</h5>
      <ul className="divide-y divide-surface-2 max-h-56 overflow-y-auto">
        {list.map(p => (
          <li key={p.path} className="py-1.5 flex items-center justify-between gap-3">
            <a href={p.path} target="_blank" rel="noopener noreferrer" className="text-ink hover:underline truncate"><bdi>{p.query || t("(phrase hidden by Google)", "(العبارة مخفية من Google)")}</bdi><span className="block text-[10px] text-ink-muted truncate" dir="ltr">{p.path}</span></a>
            <span className="text-ink-muted whitespace-nowrap">{t("place", "الترتيب")} {p.position} · {t("seen", "ظهور")} {p.impressions} · {t("pressed", "ضغط")} {p.clicks}</span>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <section className="bg-surface border border-border rounded-xl p-4 space-y-3" data-testid="search-console-panel">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h4 className="font-bold text-ink flex items-center gap-2"><Search size={14} className="text-gold" />{t("Google search results", "نتائج بحث Google")}</h4>
        {view.configured && <Button size="sm" variant="outline" leftIcon={<RefreshCw size={13} />} loading={busy} onClick={() => call("/api/admin/search-console/refresh", { method: "POST" })}>{t("Read from Google now", "اقرأ من Google الآن")}</Button>}
      </div>
      {error && <p role="alert" className="text-danger">{error}</p>}

      {!view.configured ? (
        <div className="space-y-2 text-ink">
          {view.keyUnreadable && <p role="alert" className="p-2 rounded-lg bg-danger-soft text-danger">{t("A key was added but it could not be read. Paste the whole content of the downloaded file.", "أُضيف مفتاح لكن تعذّرت قراءته. الصق محتوى الملف الذي نزّلته كاملاً.")}</p>}
          <p className="font-semibold">{t("Connect it once (about 10 minutes):", "اربطه مرة واحدة (نحو 10 دقائق):")}</p>
          <ol className="list-decimal ps-5 space-y-1">
            <li>{t("Open console.cloud.google.com and create a project.", "افتح console.cloud.google.com وأنشئ مشروعاً (Create project).")}</li>
            <li>{t("Search for “Google Search Console API” and press Enable.", "ابحث عن «Google Search Console API» واضغط Enable.")}</li>
            <li>{t("IAM & Admin, Service Accounts, Create service account. Give it a name; no roles needed.", "من IAM & Admin ثم Service Accounts اضغط Create service account. سمّه فقط ولا تعطه أي صلاحيات.")}</li>
            <li>{t("Open it, Keys, Add key, Create new key, JSON. A file downloads. Keep it private.", "افتحه ثم Keys ثم Add key ثم Create new key ثم JSON. ينزل ملف، احتفظ به سرياً.")}</li>
            <li>{t("In Search Console: Settings, Users and permissions, Add user. Paste the account's email (client_email in the file), permission “Restricted”.", "في Search Console: Settings ثم Users and permissions ثم Add user. الصق إيميل الحساب (client_email داخل الملف) بصلاحية «Restricted».")}</li>
            <li>{t("In Render: your service, Environment, add GSC_SERVICE_ACCOUNT_JSON and paste the whole file as its value. Save.", "في Render: الخدمة ثم Environment، أضف متغيراً اسمه GSC_SERVICE_ACCOUNT_JSON والصق محتوى الملف كله قيمةً له، ثم احفظ.")}</li>
            <li>{t("When the site has restarted, come back here and press “Read from Google now”.", "بعد أن يعيد الموقع التشغيل، ارجع هنا واضغط «اقرأ من Google الآن».")}</li>
          </ol>
        </div>
      ) : (
        <>
          <p className="text-ink-muted">{t("Connected as", "مربوط بالحساب")} <bdi dir="ltr">{view.accountEmail}</bdi></p>
          {view.error && <p role="alert" className="p-2 rounded-lg bg-danger-soft text-danger" dir="auto">{view.error}</p>}
          {!s ? <p className="text-ink">{t("Nothing read yet. Press “Read from Google now”.", "لم تُقرأ أي بيانات بعد. اضغط «اقرأ من Google الآن».")}</p> : (
            <>
              <p className="text-ink"><span dir="ltr">{view.from} → {view.to}</span> · {t("seen", "ظهور")} <strong>{s.impressions}</strong> · {t("pressed", "ضغط")} <strong>{s.clicks}</strong> · {t("pages", "صفحات")} <strong>{s.pages}</strong></p>
              {pageList(t("Close to the first page (places 8 to 20)", "قريبة من الصفحة الأولى (الترتيب 8 إلى 20)"), s.nearFirstPage)}
              {pageList(t("Seen often, rarely pressed: improve the headline or photos", "تظهر كثيراً ويندر ضغطها: حسّن العنوان أو الصور"), s.rarelyPressed)}
              {s.topQueries.length > 0 && (
                <div><h5 className="font-bold text-ink">{t("What people searched", "ما بحث عنه الناس")}</h5>
                  <ul className="flex flex-wrap gap-1.5 mt-1">{s.topQueries.map(q => <li key={q.query} className="px-2 py-1 rounded-full bg-surface-2 text-ink"><bdi>{q.query}</bdi> <span className="text-ink-muted">({q.impressions})</span></li>)}</ul>
                </div>
              )}
              {s.impressions === 0 && <p className="text-ink-muted">{t("Google has no results for these days yet.", "لا توجد لدى Google نتائج لهذه الأيام بعد.")}</p>}
            </>
          )}
          {view.demand && view.demand.length > 0 && (() => {
            const rows = view.demand!;
            const none = rows.filter(d => d.status === "no-supply");
            const made = rows.filter(d => d.status === "publish");
            return (
              <div className="space-y-3" data-testid="demand-gaps">
                {none.length > 0 && (
                  <div className="space-y-1">
                    <h5 className="font-bold text-ink">{t("People search for these and we have no homes: find some", "يبحث الناس عنها وليس عندنا عقارات لها: ابحث عنها")}</h5>
                    <ul className="divide-y divide-surface-2 max-h-56 overflow-y-auto">
                      {none.map(d => (
                        <li key={d.path} className="py-1.5 flex items-center justify-between gap-3">
                          <bdi className="text-ink truncate">{d.query}</bdi>
                          <span className="text-ink-muted whitespace-nowrap">{t("seen", "ظهور")} {d.impressions}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {made.length > 0 && (
                  <div className="space-y-1">
                    <h5 className="font-bold text-ink">{t("Pages switched on by real searches", "صفحات فُعّلت تلقائياً بسبب عمليات بحث حقيقية")}</h5>
                    <ul className="divide-y divide-surface-2">
                      {made.map(d => (
                        <li key={d.path} className="py-1.5 flex items-center justify-between gap-3">
                          <a href={d.path} target="_blank" rel="noopener noreferrer" className="text-ink hover:underline truncate"><bdi>{d.query}</bdi><span className="block text-[10px] text-ink-muted truncate" dir="ltr">{d.path}</span></a>
                          <span className="text-ink-muted whitespace-nowrap">{t("seen", "ظهور")} {d.impressions}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })()}
          <label className="flex items-start gap-2 text-ink cursor-pointer">
            <input type="checkbox" checked={!view.autoPagesOff} disabled={busy} onChange={e => call("/api/admin/search-console/auto-pages", { method: "POST", body: JSON.stringify({ on: e.target.checked }) })} className="mt-0.5 accent-gold" />
            <span>{t("Automatically switch on small pages that people really search for (only where we have the homes)", "فعّل تلقائياً الصفحات الصغيرة التي يبحث عنها الناس فعلاً (فقط حيث توجد عقارات)")}
              <span className="block text-ink-muted">{view.autoPagesOff ? t("Off.", "متوقف.") : t("On. A page is never made without homes on it.", "يعمل. لا تُنشأ صفحة بدون عقارات عليها.")}</span></span>
          </label>
          <label className="flex items-start gap-2 text-ink cursor-pointer">
            <input type="checkbox" checked={!view.boostOff} disabled={busy} onChange={e => call("/api/admin/search-console/boost", { method: "POST", body: JSON.stringify({ on: e.target.checked }) })} className="mt-0.5 accent-gold" />
            <span>{t("Automatically add links to the pages close to the first page", "أضف روابط تلقائياً للصفحات القريبة من الصفحة الأولى")}
              <span className="block text-ink-muted">{view.boostOff ? t("Off.", "متوقف.") : t(`Now supporting ${view.boosted.length} page(s).`, `يدعم الآن ${view.boosted.length} صفحة.`)}</span></span>
          </label>
        </>
      )}
    </section>
  );
}
