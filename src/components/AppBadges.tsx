// "Android" and "iPhone" badges that put the site on the phone as an app, free. On Android one press installs it (the browser's own
// question appears, nothing else to do). An iPhone does not let any website install itself, so its badge opens a two-line guide
// with an arrow to Safari's Share button: the shortest way Apple allows. Also the slim bar that offers the same on a phone.
import React, { useEffect, useState } from "react";
import { ArrowDown, Plus, Share, X } from "lucide-react";
import { detectPlatform, isInAppBrowser, isIosSafari, isStandalone } from "../lib/installApp.js";
import type { Platform } from "../lib/installApp.js";
import { canInstallNow, onInstallChange, promptInstall } from "../lib/installPrompt.js";
import { Modal } from "./ui/Modal.js";

const ua = () => (typeof navigator === "undefined" ? "" : navigator.userAgent);
export const currentPlatform = (): Platform => (typeof navigator === "undefined" ? "desktop" : detectPlatform(ua(), navigator.maxTouchPoints));
const running = () => typeof window !== "undefined" && isStandalone(window as never);

function store(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function remember(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* private mode: it just will not be remembered */ } }

const AndroidMark = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
    <path d="M6 9.5h12v7.2c0 .7-.5 1.3-1.2 1.3H7.2c-.7 0-1.2-.6-1.2-1.3V9.5z" />
    <path d="M6.2 8.6a5.9 5.9 0 0 1 11.6 0H6.2z" />
    <rect x="3" y="9.5" width="2" height="6" rx="1" />
    <rect x="19" y="9.5" width="2" height="6" rx="1" />
    <rect x="8.5" y="17" width="2" height="4" rx="1" />
    <rect x="13.5" y="17" width="2" height="4" rx="1" />
    <path d="M8 3.2l1.3 1.9M16 3.2l-1.3 1.9" stroke="currentColor" strokeWidth="1" strokeLinecap="round" fill="none" />
    <circle cx="9.5" cy="6.3" r=".8" fill="#dcc48e" /><circle cx="14.5" cy="6.3" r=".8" fill="#dcc48e" />
  </svg>
);
const AppleMark = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
    <path d="M16.6 12.7c0-2.2 1.8-3.2 1.9-3.3-1-1.5-2.6-1.7-3.2-1.7-1.4-.1-2.6.8-3.3.8s-1.7-.8-2.8-.8c-1.4 0-2.8.9-3.6 2.2-1.5 2.7-.4 6.600 1.1 8.800.7 1.100 1.600 2.300 2.700 2.200 1.100 0 1.500-.7 2.800-.7s1.700.7 2.800.7c1.200 0 1.900-1.100 2.600-2.100.8-1.200 1.200-2.400 1.200-2.500-.1 0-2.200-.9-2.200-3.500z" />
    <path d="M14.500 6.100c.6-.7 1-1.700.9-2.700-.9 0-2 .6-2.600 1.300-.6.600-1.100 1.600-.9 2.600 1 .1 2-.5 2.600-1.200z" />
  </svg>
);

export default function AppBadges({ isRtl, large = false, stack = false, onOpenPage }: { isRtl: boolean; large?: boolean; /** one under the other, from the start edge (the footer) */ stack?: boolean; onOpenPage?: () => void }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const platform = currentPlatform();
  const [offered, setOffered] = useState(canInstallNow());
  const [sheet, setSheet] = useState(false);
  const [tip, setTip] = useState("");
  useEffect(() => onInstallChange(() => setOffered(canInstallNow())), []);

  const go = () => { if (onOpenPage) onOpenPage(); else if (typeof window !== "undefined") window.location.assign(isRtl ? "/ar/app" : "/app"); };

  const android = async () => {
    setTip("");
    if (running()) { setTip(t("The app is already installed on this phone.", "التطبيق مثبّت على هذا الهاتف.")); return; }
    if (platform === "desktop") { go(); return; }
    if (offered) { await promptInstall(); return; }
    setTip(t("Open your browser's menu (the three dots) and choose “Install app”.", "افتح قائمة المتصفح (النقاط الثلاث) واختر «تثبيت التطبيق»."));
  };
  const iphone = () => {
    setTip("");
    if (running()) { setTip(t("The app is already installed on this phone.", "التطبيق مثبّت على هذا الهاتف.")); return; }
    if (platform === "ios") setSheet(true); else go();
  };

  const size = large ? "px-6 py-3.5 min-w-[188px]" : stack ? "px-4 py-2.5 w-full max-w-[210px]" : "px-4 py-2.5 min-w-[150px]";
  // dark navy with a gold edge, a soft light across the top and a gold glow when pointed at: the site's own colours
  const badge = (key: string, mark: React.ReactNode, caption: string, name: string, onClick: () => void) => (
    <button key={key} type="button" onClick={onClick} data-testid={`badge-${key}`}
      className={`group relative overflow-hidden inline-flex items-center gap-3.5 rounded-2xl text-white cursor-pointer
        bg-gradient-to-b from-[#1d2a45] to-[#0a101c] border border-[#bf9b30]/60
        shadow-[0_8px_22px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.16)]
        transition duration-200 hover:-translate-y-0.5 hover:border-[#dcc48e] hover:shadow-[0_12px_28px_rgba(191,155,48,0.32),inset_0_1px_0_rgba(255,255,255,0.22)] ${size}`}>
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/[0.10] via-transparent to-transparent" />
      <span aria-hidden="true" className="pointer-events-none absolute -top-8 -end-8 w-20 h-20 rounded-full bg-[#bf9b30]/15 blur-xl group-hover:bg-[#bf9b30]/30 transition-colors" />
      <span className="relative w-11 h-11 rounded-xl bg-gradient-to-br from-[#dcc48e] to-[#bf9b30] text-[#0e1b2e] flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.5)]">{mark}</span>
      <span className="relative text-start leading-tight">
        <span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-[#dcc48e]">{caption}</span>
        <span className={`block font-serif font-semibold tracking-wide ${large ? "text-[22px]" : "text-[18px]"}`}>{name}</span>
      </span>
    </button>
  );

  // a phone shows the badge for its own system first; a computer shows both
  const order: [string, React.ReactNode, string, () => void][] = [
    ["android", <AndroidMark />, "Android", android],
    ["iphone", <AppleMark />, "iPhone", iphone]
  ];
  if (platform === "ios") order.reverse();
  const caption = t("Free app for", "تطبيق مجاني لـ");

  return (
    <div className="space-y-2">
      <div className={stack ? "flex flex-col items-start gap-3" : "flex flex-wrap items-center justify-center gap-3.5"}>{order.map(([key, mark, name, fn]) => badge(key, mark, caption, name, fn))}</div>
      {tip && <p role="status" className={`text-[13px] text-white/85 bg-white/10 rounded-lg px-3 py-2 ${stack ? "" : "text-center"}`}>{tip}</p>}
      {sheet && <IosSheet isRtl={isRtl} onClose={() => setSheet(false)} />}
    </div>
  );
}

/** Two lines and an arrow: Safari's Share button is at the bottom of an iPhone screen. */
export function IosSheet({ isRtl, onClose }: { isRtl: boolean; onClose: () => void }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const agent = ua();
  const wrong = !isIosSafari(agent);
  return (
    <Modal open onClose={onClose} isRtl={isRtl} size="sm" title={t("Add to your iPhone", "أضفه إلى آيفونك")}>
      <div className="space-y-4" data-testid="ios-sheet">
        {wrong && (
          <p role="note" className="text-[13px] bg-warning-soft border border-warning/30 text-ink rounded-xl px-3.5 py-2.5">
            {isInAppBrowser(agent)
              ? t("You are inside another app. Open this page in Safari first (menu, then “Open in Safari”).", "أنت داخل تطبيق آخر. افتح هذه الصفحة في Safari أولاً (القائمة ثم «فتح في Safari»).")
              : t("On an iPhone this works only in Safari. Open this page in Safari first.", "على الآيفون يعمل هذا في Safari فقط. افتح هذه الصفحة في Safari أولاً.")}
          </p>
        )}
        <ol className="space-y-3">
          <li className="flex items-center gap-3"><span className="w-11 h-11 rounded-xl bg-surface-2 text-ink flex items-center justify-center shrink-0"><Share size={22} /></span><span className="text-[15px] font-semibold text-ink">{t("1. Tap Share", "1. اضغط مشاركة")}</span></li>
          <li className="flex items-center gap-3"><span className="w-11 h-11 rounded-xl bg-surface-2 text-ink flex items-center justify-center shrink-0"><Plus size={22} /></span><span className="text-[15px] font-semibold text-ink">{t("2. Add to Home Screen", "2. إضافة إلى الشاشة الرئيسية")}</span></li>
        </ol>
        <div className="flex flex-col items-center text-gold-active" aria-hidden="true"><ArrowDown size={30} className="animate-bounce" /><span className="text-[11px] text-ink-muted">{t("Share is at the bottom of Safari", "زر المشاركة أسفل Safari")}</span></div>
      </div>
    </Modal>
  );
}

const BAR_KEY = "install_bar_closed_at";
const BAR_PAUSE_MS = 14 * 24 * 3600_000;

/** A slim bar on a phone: one press to install on Android, a two-line guide on an iPhone. Never over the cookie question, never once closed. */
export function InstallBar({ isRtl }: { isRtl: boolean }) {
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const platform = currentPlatform();
  const [offered, setOffered] = useState(canInstallNow());
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(() => Date.now() - Number(store(BAR_KEY) || 0) < BAR_PAUSE_MS);
  const [sheet, setSheet] = useState(false);
  useEffect(() => onInstallChange(() => setOffered(canInstallNow())), []);

  // wait a few seconds, and until the cookie question is out of the way
  useEffect(() => {
    if (platform === "desktop" || closed || running()) return;
    let tries = 0;
    const id = window.setInterval(() => {
      tries++;
      if (!document.getElementById("cookie-consent-banner") && tries >= 4) { setReady(true); window.clearInterval(id); }
      if (tries > 60) window.clearInterval(id);
    }, 2500);
    return () => window.clearInterval(id);
  }, [platform, closed]);

  const onAppPage = typeof window !== "undefined" && /^\/(ar\/)?app\/?$/.test(window.location.pathname);
  const iosOk = platform === "ios" && isIosSafari(ua());
  const show = ready && !closed && !onAppPage && !running() && ((platform === "android" && offered) || iosOk);
  if (!show) return null;

  const close = () => { remember(BAR_KEY, String(Date.now())); setClosed(true); };
  const press = async () => {
    if (platform === "android") { await promptInstall(); close(); } else setSheet(true);
  };
  return (
    <>
      <div role="region" aria-label={t("Install the app", "ثبّت التطبيق")} data-testid="install-bar" dir={isRtl ? "rtl" : "ltr"}
        className="fixed bottom-0 inset-x-0 z-40 bg-chrome text-white border-t border-white/15 px-3 py-2.5 flex items-center gap-3 shadow-[0_-8px_24px_rgba(0,0,0,0.3)]">
        <img src="/assets/icons/icon-192.png" alt="" width={36} height={36} className="rounded-lg bg-white p-0.5 shrink-0" />
        <span className="flex-1 min-w-0 text-[13px] leading-snug"><strong className="block">{t("Nerou Finder app", "تطبيق نيرو فايندر")}</strong><span className="text-white/70">{t("Free, one tap, no store", "مجاني، بضغطة واحدة، دون متجر")}</span></span>
        <button type="button" onClick={press} className="px-4 py-2 rounded-lg bg-gold text-gold-ink text-[13px] font-bold cursor-pointer shrink-0">{platform === "android" ? t("Install", "ثبّت") : t("Add", "أضف")}</button>
        <button type="button" onClick={close} aria-label={t("Not now", "ليس الآن")} className="p-1.5 text-white/70 hover:text-white cursor-pointer shrink-0"><X size={18} /></button>
      </div>
      {sheet && <IosSheet isRtl={isRtl} onClose={() => { setSheet(false); close(); }} />}
    </>
  );
}
