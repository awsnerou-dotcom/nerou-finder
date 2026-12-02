// Shown when a search finds nothing: "tell me when one is listed", by email, by a notification on this device, or both.
// No account needed; an email address is confirmed from a link in the first email.
import React, { useState } from "react";
import { BellRing } from "lucide-react";
import { Button } from "./ui/Button.js";
import type { WantedCriteria } from "../lib/wantedAlerts.js";
import { pushSupported, subscribeThisDevice } from "../lib/devicePush.js";
import type { DevicePush } from "../lib/devicePush.js";
import { detectPlatform, isStandalone } from "../lib/installApp.js";

export default function WantedAlertBox({ criteria, isRtl, defaultEmail = "" }: { criteria: WantedCriteria; isRtl: boolean; defaultEmail?: string }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [email, setEmail] = useState(defaultEmail);
  const [agree, setAgree] = useState(false);
  const [device, setDevice] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [done, setDone] = useState<{ email: boolean; device: boolean }>({ email: false, device: false });
  const [error, setError] = useState("");
  const canPush = pushSupported();
  // an iPhone shows notifications only for an app that was added to the Home Screen
  const needsInstall = typeof window !== "undefined" && !canPush && detectPlatform(navigator.userAgent, navigator.maxTouchPoints) === "ios" && !isStandalone(window as never);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setState("sending");
    let push: DevicePush | undefined;
    if (device) {
      const got = await subscribeThisDevice();
      if (got.ok === true) push = got.sub;
      else if (!email.trim()) {
        setError(got.reason === "denied"
          ? t("Notifications are blocked for this site. Allow them in your browser settings, or enter an email instead.", "الإشعارات محظورة لهذا الموقع. اسمح بها من إعدادات المتصفح، أو اكتب بريدك الإلكتروني.")
          : t("This device could not be set up for notifications. Enter an email instead.", "تعذّر تجهيز هذا الجهاز للإشعارات. اكتب بريدك الإلكتروني بدلاً من ذلك."));
        setState("idle");
        return;
      }
    }
    try {
      const res = await fetch("/api/wanted-alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() || undefined, push, criteria, consent: agree, lang: isRtl ? "ar" : "en" })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || t("Something went wrong. Please try again.", "حدث خطأ. حاول مرة أخرى.")); setState("idle"); return; }
      setDone({ email: !!email.trim(), device: !!push });
      setState("sent");
    } catch {
      setError(t("Could not reach the server. Please try again.", "تعذّر الاتصال بالخادم. حاول مرة أخرى."));
      setState("idle");
    }
  };

  if (state === "sent") {
    return (
      <div role="status" className="mt-5 max-w-md mx-auto rounded-xl border border-gold/40 bg-[#faf6ea] p-4 text-sm text-ink space-y-1" data-testid="wanted-sent">
        {done.device && <p>{t("Done: this device will show a notification when a matching property is listed.", "تم: سيعرض هذا الجهاز إشعاراً عند إدراج عقار مطابق.")}</p>}
        {done.email && <p>{t("We also sent you an email: press the button inside it to switch the email alert on (check your spam folder if you do not see it).", "أرسلنا لك أيضاً رسالة: اضغط الزر داخلها لتفعيل التنبيه بالبريد (راجع البريد غير الهام إن لم تجدها).")}</p>}
      </div>
    );
  }

  const ready = agree && (device || email.trim() !== "");
  return (
    <form onSubmit={submit} className="mt-5 max-w-md mx-auto text-start rounded-xl border border-gold/40 bg-[#faf6ea] p-4 space-y-3" data-testid="wanted-form">
      <p className="font-semibold text-ink flex items-center gap-2 text-sm"><BellRing size={16} className="text-gold" />{t("Tell me when one is listed", "أخبرني عند توفر عقار مطابق")}</p>
      <input
        type="email" dir="ltr" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required={!device}
        placeholder={t("Your email", "بريدك الإلكتروني")} aria-label={t("Your email", "بريدك الإلكتروني")}
        className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink"
      />
      {canPush && (
        <label className="flex items-start gap-2 text-xs text-ink cursor-pointer">
          <input type="checkbox" checked={device} onChange={e => setDevice(e.target.checked)} className="mt-0.5 accent-gold" />
          <span>{t("Also show a notification on this device (the app, if you installed it)", "أظهر أيضاً إشعاراً على هذا الجهاز (في التطبيق إن ثبّتّه)")}</span>
        </label>
      )}
      {needsInstall && (
        <p className="text-xs text-ink-muted">{t("On iPhone, notifications work once the app is on your Home Screen: ", "على الآيفون تعمل الإشعارات بعد إضافة التطبيق إلى الشاشة الرئيسية: ")}<a href="/app" className="underline text-gold-active">{t("get the app", "حمّل التطبيق")}</a></p>
      )}
      <label className="flex items-start gap-2 text-xs text-ink-muted cursor-pointer">
        <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="mt-0.5 accent-gold" />
        <span>{t("I agree to receive one message when a matching property is listed. I can cancel any time.", "أوافق على استلام رسالة واحدة عند إدراج عقار مطابق، ويمكنني الإلغاء في أي وقت.")}</span>
      </label>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <Button type="submit" size="sm" loading={state === "sending"} disabled={!ready}>{t("Alert me", "نبّهني")}</Button>
    </form>
  );
}
