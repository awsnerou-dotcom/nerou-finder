// Admin: the last seven days beside the seven before, and the listings whose figures need fixing. The same report arrives by email
// every Sunday morning; the button sends it to the signed-in admin now.
import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BarChart3, CheckCircle2, Mail } from "lucide-react";
import { Button } from "./ui/Button.js";

interface Compared { now: number; before: number }
interface Report {
  from: string; to: string; liveListings: number;
  newListings: Compared; views: Compared; calls: Compared; whatsapp: Compared; inquiries: Compared; signups: Compared; activeAgents: Compared;
  issues: { propertyId: string; title: string; price: number; code: string; severity: "price" | "check"; text: { en: string; ar: string } }[];
}

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("token") || ""}` });

export default function WeeklyPanel({ isRtl }: { isRtl: boolean }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/data-guard", { headers: auth() });
      if (!res.ok) throw new Error();
      setData(await res.json());
    } catch { setError(isRtl ? "تعذّر تحميل تقرير الأسبوع." : "Could not load the weekly report."); }
  }, [isRtl]);
  useEffect(() => { load(); }, [load]);

  const send = async () => {
    setBusy(true); setNote("");
    try {
      const res = await fetch("/api/admin/weekly-report/send", { method: "POST", headers: auth() });
      const d = await res.json().catch(() => ({}));
      setNote(res.ok ? t(`Sent to ${d.sentTo}.`, `أُرسل إلى ${d.sentTo}.`) : d.error || t("Could not send it.", "تعذّر الإرسال."));
    } catch { setNote(t("Could not send it.", "تعذّر الإرسال.")); } finally { setBusy(false); }
  };

  if (!data) return error ? <p role="alert" className="text-danger">{error}</p> : null;
  const rows: [string, Compared][] = [
    [t("New listings", "عقارات جديدة"), data.newListings], [t("Listing views", "مشاهدات العقارات"), data.views], [t("Call presses", "ضغطات اتصال"), data.calls],
    [t("WhatsApp presses", "ضغطات واتساب"), data.whatsapp], [t("Inquiries", "استفسارات"), data.inquiries], [t("New sign-ups", "تسجيلات جديدة"), data.signups], [t("Active publishers", "ناشرون نشطون"), data.activeAgents]
  ];

  return (
    <section className="bg-surface border border-border rounded-xl p-4 space-y-3" data-testid="weekly-panel">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h4 className="font-bold text-ink flex items-center gap-2"><BarChart3 size={14} className="text-gold" />{t("Last 7 days", "آخر 7 أيام")} <span className="font-normal text-ink-muted" dir="ltr">{data.from} → {data.to}</span></h4>
        <Button size="sm" variant="outline" leftIcon={<Mail size={13} />} loading={busy} onClick={send}>{t("Email it to me now", "أرسله إلى بريدي الآن")}</Button>
      </div>
      {note && <p role="status" className="p-2 rounded-lg bg-surface-2 text-ink">{note}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {rows.map(([label, c]) => (
          <div key={label} className="rounded-lg border border-border bg-canvas p-2.5">
            <p className="text-[11px] text-ink-muted">{label}</p>
            <p className="font-serif text-lg font-semibold text-ink">{c.now} <span className={`text-[11px] font-sans ${c.now > c.before ? "text-success" : c.now < c.before ? "text-danger" : "text-ink-muted"}`}>{t("was", "كان")} {c.before}</span></p>
          </div>
        ))}
      </div>
      <h5 className="font-bold text-ink flex items-center gap-2 pt-1"><AlertTriangle size={14} className="text-gold" />{t("Data guard: listings to fix", "حارس البيانات: عقارات تحتاج تصحيحاً")} ({data.issues.length})</h5>
      {data.issues.length === 0 ? (
        <p className="text-success flex items-center gap-1.5"><CheckCircle2 size={14} />{t("Nothing to fix.", "لا شيء يحتاج تصحيحاً.")}</p>
      ) : (
        <ul className="divide-y divide-surface-2 max-h-72 overflow-y-auto">
          {data.issues.map(i => (
            <li key={`${i.propertyId}-${i.code}`} className="py-2">
              <a href={`/properties/${i.propertyId}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink hover:underline">{i.title}</a>
              <p className={i.severity === "price" ? "text-danger" : "text-ink-muted"}>{isRtl ? i.text.ar : i.text.en}{i.severity === "price" ? ` (${i.price.toLocaleString("en-US")} ${t("QAR", "ر.ق")}) - ${t("left out of price averages", "مستبعد من متوسطات الأسعار")}` : ""}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
