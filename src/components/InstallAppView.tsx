// "Get the app": the site installed on the home screen of an Android phone or an iPhone, free and without a store. The page shows
// the install button where the browser allows it, and the steps for each phone.
import React, { useEffect, useState } from "react";
import { CheckCircle2, Download, Rocket, Share2, ShieldCheck, Smartphone, Zap } from "lucide-react";
import { ANDROID_STEPS, IOS_STEPS, detectPlatform, isInAppBrowser, isIosSafari, isStandalone } from "../lib/installApp.js";
import type { Step } from "../lib/installApp.js";
import { canInstallNow, onInstallChange, promptInstall, wasInstalled } from "../lib/installPrompt.js";

function Steps({ title, steps, isRtl, note }: { title: string; steps: Step[]; isRtl: boolean; note?: string }) {
  return (
    <section className="bg-surface rounded-2xl border border-border shadow-card p-5 sm:p-6 space-y-3">
      <h2 className="font-serif text-xl font-semibold text-ink">{title}</h2>
      {note && <p role="note" className="text-[13px] bg-warning-soft border border-warning/30 text-ink rounded-xl px-3.5 py-2.5">{note}</p>}
      <ol className="space-y-2.5">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-3 items-start">
            <span className="w-7 h-7 rounded-full bg-chrome text-white text-[13px] font-bold flex items-center justify-center shrink-0">{i + 1}</span>
            <span className="text-[14px] text-ink leading-relaxed pt-0.5">{isRtl ? s.ar : s.en}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function InstallAppView({ isRtl }: { isRtl: boolean }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const platform = typeof navigator === "undefined" ? "desktop" : detectPlatform(ua, navigator.maxTouchPoints);
  const [offerReady, setOfferReady] = useState(canInstallNow());
  const [done, setDone] = useState(wasInstalled());
  const [declined, setDeclined] = useState(false);
  const standalone = typeof window !== "undefined" && isStandalone(window as never);

  useEffect(() => onInstallChange(() => { setOfferReady(canInstallNow()); setDone(wasInstalled()); }), []);

  const install = async () => {
    const r = await promptInstall();
    if (r === "accepted") setDone(true);
    if (r === "dismissed") setDeclined(true);
  };

  const iosNote = platform === "ios" && !isIosSafari(ua)
    ? (isInAppBrowser(ua)
      ? t("You are inside another app's browser. Press the menu there and choose “Open in Safari”, then follow the steps.", "أنت داخل متصفح تطبيق آخر. اضغط القائمة فيه واختر «فتح في Safari» ثم اتبع الخطوات.")
      : t("On an iPhone this works only in Safari. Open this page in Safari, then follow the steps.", "على الآيفون يعمل هذا في Safari فقط. افتح الصفحة في Safari ثم اتبع الخطوات."))
    : undefined;

  const benefits: [React.ReactNode, string, string][] = [
    [<Zap size={20} />, "Opens in one tap", "يفتح بضغطة واحدة"],
    [<Smartphone size={20} />, "Full screen, like any app", "ملء الشاشة كأي تطبيق"],
    [<Rocket size={20} />, "Always the latest version, no updates to download", "دائماً آخر نسخة، بلا تحديثات تنزّلها"],
    [<ShieldCheck size={20} />, "Free, with almost no storage used", "مجاني ولا يأخذ مساحة تُذكر"]
  ];

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-10" dir={isRtl ? "rtl" : "ltr"} data-testid="install-app">
      <header className="rounded-3xl bg-gradient-to-br from-chrome via-chrome to-[#1d2f50] text-white px-6 py-9 sm:px-10 shadow-popover text-center space-y-4">
        <img src="/assets/icons/icon-192.png" alt="Nerou Finder" width={84} height={84} className="mx-auto rounded-2xl bg-white p-1" />
        <h1 className="font-serif text-3xl sm:text-4xl font-medium leading-tight">{t("Get the Nerou Finder app", "حمّل تطبيق نيرو فايندر")}</h1>
        <p className="text-[15px] text-gray-300 max-w-xl mx-auto">{t("Qatar's verified properties on your home screen. Free, no store, no sign-up needed.", "عقارات قطر الموثّقة على شاشتك الرئيسية. مجاناً، دون متجر ودون تسجيل.")}</p>

        {standalone || done ? (
          <p role="status" className="inline-flex items-center gap-2 bg-white/15 rounded-xl px-4 py-2.5 font-semibold"><CheckCircle2 size={18} />{standalone ? t("You are already using the app.", "أنت تستخدم التطبيق الآن.") : t("Installed. Look for the icon on your phone.", "تم التثبيت. ابحث عن الأيقونة في هاتفك.")}</p>
        ) : offerReady ? (
          <button type="button" onClick={install} className="inline-flex items-center gap-2 px-7 py-3.5 rounded-xl bg-gold text-gold-ink text-[15px] font-bold hover:brightness-110 cursor-pointer transition"><Download size={19} />{t("Install now", "ثبّت التطبيق الآن")}</button>
        ) : (
          <p className="inline-flex items-center gap-2 bg-white/10 rounded-xl px-4 py-2.5 text-[14px]"><Share2 size={16} />{platform === "ios" ? t("Follow the steps below.", "اتبع الخطوات أدناه.") : t("Follow the steps below for your phone.", "اتبع الخطوات أدناه لهاتفك.")}</p>
        )}
        {declined && <p className="text-[13px] text-gray-300">{t("No problem. You can install it any time from here.", "لا بأس. تستطيع تثبيته في أي وقت من هنا.")}</p>}
      </header>

      <section className="grid sm:grid-cols-2 gap-3" aria-label={t("Why install it", "لماذا تثبّته")}>
        {benefits.map(([icon, en, ar]) => (
          <div key={en} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-card">
            <span className="w-10 h-10 rounded-xl bg-gold-soft text-gold-active flex items-center justify-center shrink-0">{icon}</span>
            <span className="text-[14px] font-semibold text-ink">{t(en, ar)}</span>
          </div>
        ))}
      </section>

      {/* the phone the visitor holds comes first */}
      {platform === "ios" ? (
        <>
          <Steps title={t("iPhone", "آيفون")} steps={IOS_STEPS} isRtl={isRtl} note={iosNote} />
          <Steps title={t("Android", "أندرويد")} steps={ANDROID_STEPS} isRtl={isRtl} />
        </>
      ) : (
        <>
          <Steps title={t("Android", "أندرويد")} steps={ANDROID_STEPS} isRtl={isRtl} />
          <Steps title={t("iPhone", "آيفون")} steps={IOS_STEPS} isRtl={isRtl} />
        </>
      )}

      <p className="text-[12px] text-ink-faint text-center">{t("Share this page with friends: ", "شارك هذه الصفحة مع أصدقائك: ")}<bdi dir="ltr">neroufinder.com/app</bdi></p>
    </div>
  );
}
