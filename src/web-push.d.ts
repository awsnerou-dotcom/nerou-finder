// The part of the web-push package this site uses (the package ships no type definitions).
declare module "web-push" {
  export interface PushSubscription { endpoint: string; keys: { p256dh: string; auth: string } }
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
  export function sendNotification(
    subscription: PushSubscription,
    payload?: string,
    options?: { TTL?: number; urgency?: string; topic?: string; vapidDetails?: { subject: string; publicKey: string; privateKey: string } }
  ): Promise<unknown>;
}
