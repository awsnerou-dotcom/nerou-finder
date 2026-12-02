// Notifications on this device (the installed app, or the browser): ask permission, then give the server the device's push address.
// Permission must be asked from a press, so subscribeThisDevice is called from the form's submit.

export interface DevicePush { endpoint: string; keys: { p256dh: string; auth: string } }

export function pushSupported(win: { Notification?: unknown; PushManager?: unknown; navigator?: { serviceWorker?: unknown } } = (typeof window === "undefined" ? {} : window) as never): boolean {
  return !!win.navigator?.serviceWorker && !!win.PushManager && !!win.Notification;
}

/** The server's public key arrives as URL-safe base64; the browser wants the bytes. */
export function urlBase64ToBytes(b64: string): Uint8Array {
  const padded = (b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export type SubscribeResult = { ok: true; sub: DevicePush } | { ok: false; reason: "unsupported" | "denied" | "failed" };

export async function subscribeThisDevice(): Promise<SubscribeResult> {
  if (!pushSupported()) return { ok: false, reason: "unsupported" };
  try {
    if ((await Notification.requestPermission()) !== "granted") return { ok: false, reason: "denied" };
    const registration = await navigator.serviceWorker.ready;
    const { key } = await (await fetch("/api/push/public-key")).json();
    // a subscription made with another key (the server's pair changed) cannot be reused
    await (await registration.pushManager.getSubscription())?.unsubscribe();
    const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(key) as unknown as BufferSource });
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return { ok: false, reason: "failed" };
    return { ok: true, sub: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } } };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
