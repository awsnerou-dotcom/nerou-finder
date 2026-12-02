// Shown when a search finds nothing: "email me when one is listed". No account needed; the address is confirmed from a link in the first email.
import React, { useState } from "react";
import { BellRing } from "lucide-react";
import { Button } from "./ui/Button.js";
import type { WantedCriteria } from "../lib/wantedAlerts.js";

export default function WantedAlertBox({ criteria, isRtl, defaultEmail = "" }: { criteria: WantedCriteria; isRtl: boolean; defaultEmail?: string }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [email, setEmail] = useState(defaultEmail);
  const [agree, setAgree] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setState("sending");
    try {
      const res = await fetch("/api/wanted-alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, criteria, consent: agree, lang: isRtl ? "ar" : "en" })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || t("Something went wrong. Please try again.", "حدث خطأ. حاول مرة أخرى.")); setState("idle"); return; }
      setState("sent");
    } catch {
      setError(t("Could not reach the server. Please try again.", "تعذّر الاتصال بالخادم. حاول مرة أخرى."));
      setState("idle");
    }
  };

  if (state === "sent") {
    return (
      <div role="status" className="mt-5 max-w-md mx-auto rounded-xl border border-gold/40 bg-[#faf6ea] p-4 text-sm text-ink" data-testid="wanted-sent">
        {t("Almost done: we sent you an email. Press the button inside it to switch the alert on (check your spam folder if you do not see it).", "اقتربنا: أرسلنا لك رسالة. اضغط الزر داخلها لتفعيل التنبيه (راجع البريد غير الهام إن لم تجدها).")}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="mt-5 max-w-md mx-auto text-start rounded-xl border border-gold/40 bg-[#faf6ea] p-4 space-y-3" data-testid="wanted-form">
      <p className="font-semibold text-ink flex items-center gap-2 text-sm"><BellRing size={16} className="text-gold" />{t("Email me when one is listed", "راسلني عند توفر عقار مطابق")}</p>
      <input
        type="email" required dir="ltr" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)}
        placeholder={t("Your email", "بريدك الإلكتروني")} aria-label={t("Your email", "بريدك الإلكتروني")}
        className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink"
      />
      <label className="flex items-start gap-2 text-xs text-ink-muted cursor-pointer">
        <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="mt-0.5 accent-gold" />
        <span>{t("I agree to receive one email when a matching property is listed. I can cancel with one click.", "أوافق على استلام رسالة واحدة عند إدراج عقار مطابق، ويمكنني الإلغاء بنقرة واحدة.")}</span>
      </label>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <Button type="submit" size="sm" loading={state === "sending"} disabled={!agree || !email}>{t("Alert me", "نبّهني")}</Button>
    </form>
  );
}
