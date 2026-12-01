// A new version of the site replaces the old script files. A page opened before that (or an installed app left running) still asks for
// the old file names the first time someone presses something that loads a new screen (Browse, a listing, the map...), and the site
// answers with an error instead of the file. The fix is simply to load the page again, which fetches the new version: do it once,
// quietly, instead of showing a crash.

/** The browsers' messages for "the script file this page asked for is no longer there". */
export const isStaleBundleError = (error: unknown): boolean =>
  /dynamically imported module|importing a module script failed|loading chunk|loading css chunk|unable to preload|expected a javascript.*mime|failed to load module script|error loading dynamically/i
    .test(String((error as { message?: unknown } | null)?.message ?? error ?? ""));

/** One reload per minute at most, so a file that really is missing can never make the page reload forever. */
export const mayReloadNow = (lastReloadAt: number | null, now: number, gapMs = 60_000): boolean => lastReloadAt === null || !(now - lastReloadAt < gapMs);

const KEY = "nf_stale_bundle_reload_at";

interface Win {
  addEventListener: (type: string, fn: (e: any) => void) => void;
  sessionStorage?: { getItem(k: string): string | null; setItem(k: string, v: string): void };
  location: { reload: () => void };
  navigator?: { serviceWorker?: { getRegistration: () => Promise<{ update: () => Promise<unknown> } | undefined> } };
}

/** Reloads the page, once a minute at most. Returns false when it is too soon (the caller should then show its own message). */
export function reloadForNewVersion(win: Win = window as unknown as Win, now: number = Date.now()): boolean {
  let last: number | null = null;
  try { const v = win.sessionStorage?.getItem(KEY); last = v ? Number(v) : null; } catch { /* no storage: allow one reload */ }
  if (!mayReloadNow(last, now)) return false;
  try { win.sessionStorage?.setItem(KEY, String(now)); } catch { /* nothing to remember it in */ }
  // ask the service worker for its newest copy too, then load the page again
  const sw = win.navigator?.serviceWorker;
  const go = () => win.location.reload();
  if (sw) sw.getRegistration().then(r => (r ? r.update() : undefined)).catch(() => {}).then(go, go);
  else go();
  return true;
}

/** Listens for the failure from the start (Vite announces it as "vite:preloadError") and recovers by itself. */
export function installStaleBundleRecovery(win: Win = window as unknown as Win): void {
  win.addEventListener("vite:preloadError", (e: Event) => { if (reloadForNewVersion(win)) e.preventDefault?.(); });
  win.addEventListener("unhandledrejection", (e: { reason?: unknown }) => { if (isStaleBundleError(e.reason)) reloadForNewVersion(win); });
  win.addEventListener("error", (e: { message?: unknown; error?: unknown }) => { if (isStaleBundleError(e.error ?? e.message)) reloadForNewVersion(win); });
}
