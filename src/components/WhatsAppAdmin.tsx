import { useCallback, useEffect, useState } from "react";
import { Loader2, MessageCircle } from "lucide-react";

// The platform's WhatsApp number that receives ads. The admin links it once by scanning a code with that phone (like WhatsApp Web).
interface Status { enabled: boolean; autoPublish: boolean; smart: boolean; smartAvailable: boolean; search: boolean; state: "off" | "connecting" | "qr" | "connected"; number: string | null; qr: string | null; lastError: string | null; linked: number; listings: number }

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}`, "Content-Type": "application/json" });

export default function WhatsAppAdmin({ isRtl }: { isRtl: boolean }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/whatsapp", { headers: auth() });
      const d = await res.json().catch(() => ({}));
      if (res.ok) { setStatus(d); setError(""); } else setError(d.error || "");
    } catch { setError(t("Could not reach the server.", "تعذّر الوصول إلى الخادم.")); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRtl]);
  useEffect(() => { void load(); }, [load]);
  // while the code is on screen it changes every few seconds, and we wait for the phone
  const waiting = status?.enabled && status.state !== "connected";
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => void load(), 3000);
    return () => clearInterval(id);
  }, [waiting, load]);

  const act = async (action: "connect" | "disconnect" | "settings", body?: object) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/whatsapp/${action}`, { method: "POST", headers: auth(), body: JSON.stringify(body || {}) });
      const d = await res.json().catch(() => ({}));
      if (res.ok) { setStatus(d); setError(""); } else setError(d.error || t("That did not work.", "لم تنجح العملية."));
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4 max-w-2xl text-sm text-ink">
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0"><MessageCircle size={22} /></span>
        <div>
          <h3 className="font-serif text-xl font-semibold leading-tight">{t("Listings by WhatsApp", "إدخال العقارات عبر واتساب")}</h3>
          <p className="text-[13px] text-ink-muted mt-0.5">{t("Agents and companies send their ads to your number; the ads go into their accounts.", "يرسل الوكلاء والشركات إعلاناتهم إلى رقمك، فتنزل في حساباتهم.")}</p>
        </div>
      </div>

      <p className="text-[12.5px] bg-warning-soft border border-warning/30 rounded-xl px-4 py-3">
        {t("This links the number like WhatsApp Web, using an open-source library, not an official Meta interface. WhatsApp can block a number used this way, so use a number kept only for this, never your personal one. The bot only answers people who write first.",
          "يربط الرقم مثل «واتساب ويب» بمكتبة مفتوحة المصدر، وليس بواجهة رسمية من Meta. قد يحظر واتساب رقماً يُستعمل هكذا، فاستعمل رقماً مخصصاً لهذا فقط، لا رقمك الشخصي. ولا يرد البوت إلا على من يراسله أولاً.")}
      </p>

      {error && <p className="text-danger">{error}</p>}
      {!status && !error && <Loader2 className="animate-spin text-gold" size={22} />}

      {status && (
        <div className="bg-surface border border-border rounded-xl p-5 space-y-4">
          <p className="font-semibold">
            {status.state === "connected" ? <>🟢 {t("Connected", "متصل")} <bdi dir="ltr">+{status.number}</bdi></>
              : status.state === "qr" ? `🟡 ${t("Waiting for you to scan the code", "بانتظار مسح الرمز")}`
              : status.enabled ? `🟡 ${t("Connecting…", "جارٍ الاتصال…")}` : `⚪ ${t("Not connected", "غير متصل")}`}
          </p>
          {status.lastError && <p className="text-[13px] text-ink-muted" dir="ltr">{status.lastError}</p>}
          {status.state === "qr" && status.qr && (
            <div className="space-y-2">
              <img src={status.qr} alt={t("Code to scan", "الرمز للمسح")} className="w-64 h-64 border border-border rounded-xl bg-white" />
              <p className="text-[13px] text-ink-muted">{t("On the phone with that number: WhatsApp → Settings → Linked devices → Link a device, then scan.", "في هاتف ذلك الرقم: واتساب ← الإعدادات ← الأجهزة المرتبطة ← ربط جهاز، ثم امسح الرمز.")}</p>
            </div>
          )}
          <div className="flex gap-2 flex-wrap">
            {status.state !== "connected" && (
              <button type="button" disabled={busy} onClick={() => void act("connect")} className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-60 cursor-pointer">
                {t("Connect a number", "اربط رقماً")}
              </button>
            )}
            {status.enabled && (
              <button type="button" disabled={busy} onClick={() => { if (window.confirm(t("Disconnect the number? A new scan will be needed.", "فصل الرقم؟ ستحتاج إلى مسح الرمز من جديد."))) void act("disconnect"); }} className="px-4 py-2.5 rounded-xl border border-border text-danger font-semibold disabled:opacity-60 cursor-pointer">
                {t("Disconnect", "فصل")}
              </button>
            )}
          </div>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" className="mt-1" checked={status.autoPublish} disabled={busy} onChange={e => void act("settings", { autoPublish: e.target.checked })} />
            <span>
              <span className="font-semibold">{t("Publish complete ads automatically", "انشر الإعلان المكتمل تلقائياً")}</span>
              <span className="block text-[12.5px] text-ink-muted">{t("Complete means: deal, kind, price, area, size, bedrooms and a photo. Otherwise the bot asks for what is missing. Off: every ad waits for the sender to reply “publish”.", "المكتمل: البيع أو الإيجار، النوع، السعر، المنطقة، المساحة، الغرف، وصورة. وإلا يسأل البوت عن الناقص. عند الإيقاف ينتظر كل إعلان رد المرسل بكلمة «نشر».")}</span>
            </span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" className="mt-1" checked={status.smart} disabled={busy || !status.smartAvailable} onChange={e => void act("settings", { smart: e.target.checked })} />
            <span>
              <span className="font-semibold">{t("Nerou Agent: voice notes and full descriptions in both languages", "نيرو إيجنت: رسائل صوتية ووصف كامل باللغتين")}</span>
              <span className="block text-[12.5px] text-ink-muted">
                {t("Nerou Agent reads the ad's text (without phone numbers, e-mails or links) or the voice note, never photos or names. On the free allowance, what is sent may be used to improve AI services.",
                  "يقرأ نيرو إيجنت نص الإعلان (بلا أرقام هواتف أو بريد أو روابط) أو الرسالة الصوتية، ولا تُرسل إليه الصور ولا الأسماء. وفي الحصة المجانية قد يُستعمل ما يُرسل في تحسين خدمات الذكاء الاصطناعي.")}
              </span>
              {!status.smartAvailable && <span className="block text-[12.5px] text-danger">{t("Nerou Agent is not set up on the server yet.", "نيرو إيجنت غير مهيأ في الخادم بعد.")}</span>}
            </span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" className="mt-1" checked={status.search} disabled={busy} onChange={e => void act("settings", { search: e.target.checked })} />
            <span>
              <span className="font-semibold">{t("Answer people looking for a home", "الرد على الباحثين عن عقار")}</span>
              <span className="block text-[12.5px] text-ink-muted">
                {t("Anyone who writes “looking for a 2 bedroom apartment in Lusail” gets the newest matching listings with their links. What they ask is not kept.",
                  "من يكتب «أبحث عن شقة غرفتين في لوسيل» يصله أحدث ما يطابق طلبه مع الروابط. ولا نحفظ ما طلبه.")}
              </span>
            </span>
          </label>
          <p className="text-[13px] text-ink-muted">{t("Listings received", "العقارات الواردة")}: {status.listings} · {t("numbers linked by code", "أرقام مربوطة برمز")}: {status.linked}</p>
        </div>
      )}
    </div>
  );
}
