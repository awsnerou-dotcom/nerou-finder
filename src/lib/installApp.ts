// Putting the site on a phone's home screen as an app, with no store and no fee (a "web app"). On Android the browser offers a real
// install button once the site asks for it; on an iPhone there is no button, only the Share menu, so the steps are written out.
// This file holds what needs no browser: which phone it is, whether the site is already running as an app, and the words.

export type Platform = "ios" | "android" | "desktop";

/** iPads report themselves as Macs, but a Mac has no touch screen. */
export function detectPlatform(userAgent: string, maxTouchPoints = 0): Platform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return "ios";
  if (/Android/i.test(userAgent)) return "android";
  return "desktop";
}

/** The browser built into another app (WhatsApp, Instagram, Facebook...): on an iPhone it cannot add to the home screen. */
export const isInAppBrowser = (userAgent: string): boolean => /FBAN|FBAV|Instagram|Line\/|Snapchat|TikTok|Twitter|WhatsApp|; wv\)/i.test(userAgent);

/** On an iPhone only Safari itself can add a site to the home screen. */
export const isIosSafari = (userAgent: string): boolean => /Safari/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//i.test(userAgent) && !isInAppBrowser(userAgent);

export interface Step { en: string; ar: string }

export const ANDROID_STEPS: Step[] = [
  { en: "Open this page in Chrome.", ar: "افتح هذه الصفحة في متصفح Chrome." },
  { en: "Press “Install now” on this page. If it does not appear, press the three dots at the top right of Chrome.", ar: "اضغط «ثبّت التطبيق الآن» في هذه الصفحة. وإن لم يظهر الزر فاضغط النقاط الثلاث أعلى متصفح Chrome." },
  { en: "Choose “Install app” (or “Add to Home screen”), then confirm.", ar: "اختر «تثبيت التطبيق» (أو «إضافة إلى الشاشة الرئيسية») ثم أكّد." },
  { en: "The Nerou Finder icon appears with your other apps.", ar: "تظهر أيقونة نيرو فايندر بين تطبيقاتك." }
];

export const IOS_STEPS: Step[] = [
  { en: "Open this page in Safari (not inside WhatsApp or Instagram).", ar: "افتح هذه الصفحة في متصفح Safari (وليس داخل واتساب أو إنستغرام)." },
  { en: "Press the Share button, the square with an arrow, at the bottom of the screen.", ar: "اضغط زر المشاركة، المربع الذي فيه سهم، أسفل الشاشة." },
  { en: "Scroll down and choose “Add to Home Screen”.", ar: "مرّر للأسفل واختر «إضافة إلى الشاشة الرئيسية»." },
  { en: "Press “Add”. The icon appears on your home screen.", ar: "اضغط «إضافة». تظهر الأيقونة على شاشتك الرئيسية." }
];

/** Whether the site is already running as an installed app. */
export function isStandalone(win: { matchMedia?: (q: string) => { matches: boolean }; navigator?: { standalone?: boolean } }): boolean {
  return !!win.navigator?.standalone || !!win.matchMedia?.("(display-mode: standalone)")?.matches;
}
