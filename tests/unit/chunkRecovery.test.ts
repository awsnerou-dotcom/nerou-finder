// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { cacheControlFor } from "../../src/lib/staticHeaders.js";
import { installStaleBundleRecovery, isStaleBundleError, mayReloadNow, reloadForNewVersion } from "../../src/lib/chunkRecovery.js";

describe("which errors mean 'old script file after an update'", () => {
  it("recognises the browsers' messages", () => {
    expect(isStaleBundleError(new TypeError("Failed to fetch dynamically imported module: https://x/assets/Foo-abc123.js"))).toBe(true);
    expect(isStaleBundleError(new Error("error loading dynamically imported module"))).toBe(true);
    expect(isStaleBundleError(new Error("Importing a module script failed."))).toBe(true);
    expect(isStaleBundleError(new Error("Loading chunk 12 failed."))).toBe(true);
    expect(isStaleBundleError(new Error("Unable to preload CSS for /assets/x.css"))).toBe(true);
    expect(isStaleBundleError("Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of text/html")).toBe(true);
  });
  it("ignores ordinary bugs", () => {
    expect(isStaleBundleError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isStaleBundleError(null)).toBe(false);
    expect(isStaleBundleError(undefined)).toBe(false);
  });
});

describe("never reloads in a loop", () => {
  it("allows the first reload, then waits a minute", () => {
    expect(mayReloadNow(null, 1000)).toBe(true);
    expect(mayReloadNow(1000, 30_000)).toBe(false);
    expect(mayReloadNow(1000, 61_001)).toBe(true);
  });

  const makeWin = (stored?: string) => {
    const store: Record<string, string> = stored ? { nf_stale_bundle_reload_at: stored } : {};
    const reload = vi.fn();
    const listeners: Record<string, (e: any) => void> = {};
    return {
      store, reload, listeners,
      win: {
        addEventListener: (t: string, fn: (e: any) => void) => { listeners[t] = fn; },
        sessionStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } },
        location: { reload },
      },
    };
  };

  it("reloads once and remembers it", () => {
    const { win, reload, store } = makeWin();
    expect(reloadForNewVersion(win, 5000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(store.nf_stale_bundle_reload_at).toBe("5000");
    expect(reloadForNewVersion(win, 6000)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("asks the service worker for its newest copy first, and reloads even if that fails", async () => {
    const { win, reload } = makeWin();
    const update = vi.fn().mockRejectedValue(new Error("offline"));
    (win as any).navigator = { serviceWorker: { getRegistration: () => Promise.resolve({ update }) } };
    expect(reloadForNewVersion(win, 9000)).toBe(true);
    await new Promise(r => setTimeout(r, 0));
    expect(update).toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("the listeners reload only for the stale-file errors", () => {
    const { win, reload, listeners } = makeWin();
    installStaleBundleRecovery(win);
    listeners["unhandledrejection"]({ reason: new Error("Cannot read properties of undefined") });
    expect(reload).not.toHaveBeenCalled();
    const e = { preventDefault: vi.fn() };
    listeners["vite:preloadError"](e);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(e.preventDefault).toHaveBeenCalled();
  });
});

describe("what the browser may keep", () => {
  it("keeps hashed build files for a year", () => {
    expect(cacheControlFor("/app/dist/assets/index-Bx12_ab9.js")).toMatch(/immutable/);
    expect(cacheControlFor("C:\\app\\dist\\assets\\Style-AbCdEf12.css")).toMatch(/max-age=31536000/);
  });
  it("always re-checks the files that keep their name", () => {
    expect(cacheControlFor("/app/dist/sw.js")).toBe("no-cache");
    expect(cacheControlFor("/app/dist/manifest.json")).toBe("no-cache");
    expect(cacheControlFor("/app/dist/index.html")).toMatch(/no-cache/);
  });
  it("leaves anything else to the folder default", () => {
    expect(cacheControlFor("/app/dist/assets/plain.js")).toBeNull();
  });
});
