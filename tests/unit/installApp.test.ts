// @vitest-environment node
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToString } from "react-dom/server";
import { ANDROID_STEPS, IOS_STEPS, detectPlatform, isInAppBrowser, isIosSafari, isStandalone } from "../../src/lib/installApp.js";
import { SPA_PATHS, STATIC_TAB_PATHS, staticTabForPath } from "../../src/routes.js";
import InstallAppView from "../../src/components/InstallAppView.js";
import AppBadges, { InstallBar } from "../../src/components/AppBadges.js";

const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0 Mobile/15E148 Safari/604.1";
const IPHONE_INSTAGRAM = `${IPHONE_SAFARI} Instagram 330.0`;
const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Mobile Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";

describe("which phone is this", () => {
  it("tells an iPhone, an iPad posing as a Mac, an Android phone and a computer apart", () => {
    expect(detectPlatform(IPHONE_SAFARI)).toBe("ios");
    expect(detectPlatform(MAC, 5)).toBe("ios"); // an iPad
    expect(detectPlatform(MAC, 0)).toBe("desktop");
    expect(detectPlatform(ANDROID_CHROME)).toBe("android");
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/123.0")).toBe("desktop");
  });
  it("knows when an iPhone browser cannot add to the home screen", () => {
    expect(isIosSafari(IPHONE_SAFARI)).toBe(true);
    expect(isIosSafari(IPHONE_CHROME)).toBe(false);
    expect(isIosSafari(IPHONE_INSTAGRAM)).toBe(false);
    expect(isInAppBrowser(IPHONE_INSTAGRAM)).toBe(true);
    expect(isInAppBrowser(IPHONE_SAFARI)).toBe(false);
  });
  it("knows when the site is already running as an app", () => {
    expect(isStandalone({ navigator: { standalone: true } })).toBe(true);
    expect(isStandalone({ matchMedia: q => ({ matches: q.includes("standalone") }) })).toBe(true);
    expect(isStandalone({ matchMedia: () => ({ matches: false }), navigator: { standalone: false } })).toBe(false);
    expect(isStandalone({})).toBe(false);
  });
});

describe("the page", () => {
  it("has its own address the server answers for", () => {
    expect(STATIC_TAB_PATHS.APP_INSTALL).toBe("/app");
    expect(staticTabForPath("/app")).toBe("APP_INSTALL");
    expect(staticTabForPath("/app/")).toBe("APP_INSTALL");
    expect(SPA_PATHS.has("/app")).toBe(true);
  });
  it("gives the steps in both languages", () => {
    for (const s of [...ANDROID_STEPS, ...IOS_STEPS]) {
      expect(/[؀-ۿ]/.test(s.ar)).toBe(true);
      expect(/[؀-ۿ]/.test(s.en)).toBe(false);
    }
    expect(IOS_STEPS.some(s => /Add to Home Screen/.test(s.en))).toBe(true);
  });
  for (const isRtl of [false, true]) {
    it(`draws with the steps for both phones (${isRtl ? "Arabic" : "English"})`, () => {
      const html = renderToString(React.createElement(InstallAppView, { isRtl }));
      expect(html).toContain(isRtl ? "حمّل تطبيق نيرو فايندر" : "Get the Nerou Finder app");
      expect(html).toContain(isRtl ? "آيفون" : "iPhone");
      expect(html).toContain(isRtl ? "أندرويد" : "Android");
      expect(html).toContain(isRtl ? IOS_STEPS[2].ar : IOS_STEPS[2].en);
      expect(html).toContain('dir="' + (isRtl ? "rtl" : "ltr") + '"');
    });
  }
});

describe("the Android and iPhone badges", () => {
  for (const isRtl of [false, true]) {
    it(`show one badge for each phone, in the visitor's language (${isRtl ? "Arabic" : "English"})`, () => {
      const html = renderToString(React.createElement(AppBadges, { isRtl }));
      expect(html).toContain('data-testid="badge-android"');
      expect(html).toContain('data-testid="badge-iphone"');
      expect(html).toContain(isRtl ? "تطبيق مجاني لـ" : "Free app for");
      expect(html).toContain(">Android<");
      expect(html).toContain(">iPhone<");
    });
  }
  it("shows the install bar to no one before it has waited, and never on a computer", () => {
    expect(renderToString(React.createElement(InstallBar, { isRtl: false }))).toBe("");
  });
});

describe("the web app files", () => {
  const root = process.cwd();
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "public", "manifest.json"), "utf-8"));
  it("has what a browser needs before it offers to install", () => {
    expect(manifest).toMatchObject({ display: "standalone", scope: "/", prefer_related_applications: false });
    expect(manifest.name.length).toBeGreaterThan(2);
    expect(manifest.start_url.startsWith("/")).toBe(true);
    const sizes = manifest.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toEqual(expect.arrayContaining(["192x192:any", "512x512:any", "512x512:maskable"]));
    for (const icon of manifest.icons) expect(fs.existsSync(path.join(root, icon.src.replace(/^\//, ""))), icon.src).toBe(true);
  });
  it("only points its shortcuts at addresses the site answers for", () => {
    for (const s of manifest.shortcuts) {
      const p = new URL(s.url, "https://x.test").pathname;
      const landing = /^\/(properties|apartments|villas)-for-(rent|sale)-in-qatar$/.test(p);
      expect(landing || SPA_PATHS.has(p), s.url).toBe(true);
    }
  });
  it("is linked from the page, with a service worker that answers requests and an icon for iPhones", () => {
    const index = fs.readFileSync(path.join(root, "index.html"), "utf-8");
    expect(index).toContain('rel="manifest" href="/manifest.json"');
    expect(index).toContain('rel="apple-touch-icon"');
    expect(index).toContain('name="apple-mobile-web-app-capable"');
    expect(fs.readFileSync(path.join(root, "public", "sw.js"), "utf-8")).toContain('addEventListener("fetch"');
  });
});
