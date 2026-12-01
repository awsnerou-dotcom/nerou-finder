// Chrome and Edge tell a site, once, that it can be installed ("beforeinstallprompt"), and only if the site listens from the start.
// This listens as soon as the page loads (from main.tsx) and keeps the offer, so the install page can use it whenever it opens.

interface InstallOffer extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let offer: InstallOffer | null = null;
let installed = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach(l => l());

export function captureInstallPrompt(): void {
  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault(); // keep the browser's own small bar away: the install page has the button
    offer = e as InstallOffer;
    tell();
  });
  window.addEventListener("appinstalled", () => { offer = null; installed = true; tell(); });
}

export const canInstallNow = (): boolean => !!offer;
export const wasInstalled = (): boolean => installed;

export function onInstallChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Shows the browser's install question. "unavailable" when the browser has not offered one. */
export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (!offer) return "unavailable";
  const o = offer;
  offer = null; // an offer can be used once
  tell();
  try {
    await o.prompt();
    return (await o.userChoice).outcome;
  } catch {
    return "dismissed";
  }
}
