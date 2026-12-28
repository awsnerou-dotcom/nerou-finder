import { useCallback, useEffect, useState } from "react";
import { Loader2, MessageCircle } from "lucide-react";

// "Send your ad on WhatsApp": what an agent or company sees. Their registered number is recognised on its own; a button opens the
// platform's chat. Someone writing from another number links it with a one-time code. Nothing shows until a number is connected.
interface Info { botNumber: string | null; autoPublish: boolean; voice?: boolean; linkedPhone: string | null; recognisedPhone: string | null }

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });

export default function WhatsAppLinkCard({ isRtl }: { isRtl: boolean }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [info, setInfo] = useState<Info | null>(null);
  const [code, setCode] = useState<{ code: string; link: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/me/whatsapp", { headers: auth() });
      if (res.ok) setInfo(await res.json());
    } catch { /* the card is an extra: stay hidden */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!info?.botNumber) return null;

  const makeCode = async () => {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/me/whatsapp/code", { method: "POST", headers: auth() });
      const d = await res.json().catch(() => ({}));
      if (res.ok) setCode(d); else setError(d.error || t("That did not work. Try again.", "لم تنجح العملية. حاول مرة أخرى."));
    } finally { setBusy(false); }
  };
  const unlink = async () => {
    setBusy(true);
    try { await fetch("/api/me/whatsapp", { method: "DELETE", headers: auth() }); setCode(null); await load(); } finally { setBusy(false); }
  };
  const recognised = info.linkedPhone !== null || info.recognisedPhone !== null;

  return (
    <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-3" aria-label={t("Add listings by WhatsApp", "أضف عقاراتك عبر واتساب")}>
      <div className="flex items-start gap-3 flex-wrap">
        <span className="w-12 h-12 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0"><MessageCircle size={24} strokeWidth={2.25} /></span>
        <div className="flex-1 min-w-[12rem]">
          <h4 className="text-[15px] font-semibold text-ink leading-snug">{t("Nerou Finder Agent: just send your ad on WhatsApp", "نيرو فايندر إيجنت: أرسل إعلانك على واتساب فقط")}</h4>
          <p className="text-[12.5px] text-ink-muted mt-0.5 leading-snug">
            {t("Then send “my listings” to see views and inquiries, or “rented 1” to take one down. New inquiries reach you there too. ", "ثم أرسل «عقاراتي» لترى المشاهدات والطلبات، أو «تأجرت 1» لإيقاف عقار. وتصلك الطلبات الجديدة هناك أيضاً. ")}{info.voice ? t("Say the ad in a voice note, or send it with its photos, to", "قل إعلانك في رسالة صوتية، أو أرسله مع صوره، إلى") : t("Send or forward the ad and its photos to", "أرسل الإعلان وصوره، أو أعد توجيهها، إلى")} <bdi dir="ltr" className="font-bold text-ink">+{info.botNumber}</bdi>.{" "}
            {info.autoPublish
              ? t("A complete ad goes live by itself; several ads are fine.", "الإعلان المكتمل ينشر وحده، ويمكنك إرسال عدة إعلانات.")
              : t("It is saved in your account; reply “publish” to put it live.", "يُحفظ في حسابك، وترد بكلمة «نشر» لينزل.")}
          </p>
          <p className="text-[12px] text-ink mt-1">
            {info.linkedPhone !== null
              ? <>{t("Your WhatsApp is linked", "واتسابك مربوط")}{info.linkedPhone && <> (<bdi dir="ltr">+{info.linkedPhone}</bdi>)</>}. <button type="button" onClick={unlink} disabled={busy} className="underline text-danger cursor-pointer">{t("Unlink", "فك الربط")}</button></>
              : info.recognisedPhone
                ? <>{t("Send from your registered number", "أرسل من رقمك المسجّل")} <bdi dir="ltr" className="font-semibold">{info.recognisedPhone}</bdi>.</>
                : t("Link your WhatsApp once, then send.", "اربط واتسابك مرة واحدة ثم أرسل.")}
          </p>
        </div>
        <a href={`https://wa.me/${info.botNumber}`} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-white text-sm font-semibold transition-colors ${recognised ? "bg-emerald-600 hover:bg-emerald-700" : "bg-chrome hover:bg-chrome-hover"}`}>
          {t("Open the chat", "افتح المحادثة")}
        </a>
      </div>
      {info.linkedPhone === null && (
        <div className="text-[12px] text-ink-muted">
          {code ? (
            <p className="flex items-center gap-2 flex-wrap">
              <span>{t("Send this once from the WhatsApp you will use (valid 30 minutes):", "أرسل هذا مرة واحدة من الواتساب الذي ستستعمله (صالح 30 دقيقة):")}</span>
              <bdi dir="ltr" className="font-bold text-ink">NEROU {code.code}</bdi>
              <a href={code.link} target="_blank" rel="noreferrer" className="underline font-semibold text-emerald-700">{t("Send it now", "أرسله الآن")}</a>
              <button type="button" onClick={() => void load()} className="underline cursor-pointer">{t("I sent it", "أرسلته")}</button>
            </p>
          ) : (
            <button type="button" onClick={makeCode} disabled={busy} className="inline-flex items-center gap-1.5 underline cursor-pointer">
              {busy && <Loader2 size={12} className="animate-spin" />}{recognised ? t("Sending from another number? Link it", "ترسل من رقم آخر؟ اربطه") : t("Link my WhatsApp", "اربط واتسابي")}
            </button>
          )}
          {error && <p className="text-danger mt-1">{error}</p>}
        </div>
      )}
    </section>
  );
}
