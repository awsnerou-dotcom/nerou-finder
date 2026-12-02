// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  MAX_ALERTS_PER_EMAIL, addAlert, cleanPushSubscription, wantedPushPayload, cleanCriteria, confirmAlert, describeCriteria, matchesWanted, removeAlert, sweepStore, tidyStore,
  validEmail, wantedConfirmEmail, wantedMatchEmail
} from "../../src/lib/wantedAlerts.js";
import type { WantedStore } from "../../src/lib/wantedAlerts.js";
import type { Property } from "../../src/types.js";

const DAY = 864e5;
let n = 0;
const home = (o: Record<string, unknown> = {}) => ({
  id: `h${++n}`, title: "Nice home", propertyType: "APARTMENT", transactionType: "FOR_RENT", price: 5000, bedrooms: 2, district: "Al Sadd", listingStatus: "PUBLISHED", ...o
}) as unknown as Property;
const fresh = (): WantedStore => ({ alerts: [], seen: [] });
let t = 0;
const tok = () => `token${++t}`.padEnd(36, "x");

describe("what an alert may ask for", () => {
  it("accepts only what the search page can ask for, and not 'everything'", () => {
    expect(cleanCriteria({ transactionType: "FOR_RENT", propertyType: "VILLA", districts: ["Lusail"], bedrooms: 4, minPrice: 1000, maxPrice: "9000", evil: "x" }))
      .toEqual({ transactionType: "FOR_RENT", propertyType: "VILLA", districts: ["Lusail"], bedrooms: 4, minPrice: 1000, maxPrice: 9000 });
    expect(cleanCriteria({ transactionType: "NOT_A_DEAL" })).toBeNull();
    expect(cleanCriteria({ minPrice: 1000 })).toBeNull(); // a price alone matches nearly everything
    expect(cleanCriteria({})).toBeNull();
    expect(cleanCriteria(null)).toBeNull();
    expect(cleanCriteria({ transactionType: "FOR_SALE", bedrooms: -1, minPrice: "abc" })).toEqual({ transactionType: "FOR_SALE" });
  });
  it("checks email addresses", () => {
    expect(validEmail(" Buyer@Example.COM ")).toBe("buyer@example.com");
    for (const bad of ["", "no-at", "a@b", "a b@c.com", "<x>@y.com", "a@b.c", 42, null]) expect(validEmail(bad), String(bad)).toBeNull();
  });
});

describe("which homes match", () => {
  it("applies the same rules as the public search", () => {
    const c = cleanCriteria({ transactionType: "FOR_RENT", propertyType: "APARTMENT", districts: ["Al Sadd"], minBedrooms: 2, maxPrice: 6000 })!;
    expect(matchesWanted(home(), c)).toBe(true);
    expect(matchesWanted(home({ district: "AL SADD" }), c)).toBe(true);
    expect(matchesWanted(home({ district: "Al Waab" }), c)).toBe(false);
    expect(matchesWanted(home({ price: 6001 }), c)).toBe(false);
    expect(matchesWanted(home({ bedrooms: 1 }), c)).toBe(false);
    expect(matchesWanted(home({ propertyType: "VILLA" }), c)).toBe(false);
    expect(matchesWanted(home({ transactionType: "FOR_SALE" }), c)).toBe(false);
    expect(matchesWanted(home({ listingStatus: "DRAFT" }), c)).toBe(false);
  });
  it("treats another spelling of the same area as that area", () => {
    const c = cleanCriteria({ districts: ["Al Waab"] })!;
    expect(matchesWanted(home({ district: "Alwaab" }), c)).toBe(true);
  });
  it("describes the search in words, both languages", () => {
    const c = cleanCriteria({ transactionType: "FOR_RENT", propertyType: "APARTMENT", districts: ["Al Sadd"], bedrooms: 2, maxPrice: 6000 })!;
    expect(describeCriteria(c, "en")).toBe("apartment for rent in Al Sadd, 2 bedrooms, up to QAR 6,000");
    expect(describeCriteria(c, "ar")).toContain("شقة للإيجار في Al Sadd");
  });
});

describe("the list of alerts", () => {
  const c = cleanCriteria({ transactionType: "FOR_RENT", districts: ["Lusail"] })!;
  const ask = (store: WantedStore, email = "a@x.com", crit = c) => addAlert(store, { email, lang: "en", criteria: crit }, Date.now(), tok());

  it("adds, de-duplicates, and limits per address", () => {
    const s = fresh();
    expect(ask(s).status).toBe("created");
    expect(ask(s).status).toBe("exists");
    expect(s.alerts).toHaveLength(1);
    for (let i = 1; i < MAX_ALERTS_PER_EMAIL; i++) expect(ask(s, "a@x.com", cleanCriteria({ transactionType: "FOR_SALE", districts: [`P${i}`] })!).status).toBe("created");
    expect(ask(s, "a@x.com", cleanCriteria({ propertyType: "VILLA" })!).status).toBe("limit");
    expect(ask(s, "b@x.com").status).toBe("created"); // another address is its own
  });
  it("confirms from the token, and removes from the token", () => {
    const s = fresh();
    const r = ask(s) as { alert: { token: string } };
    expect(confirmAlert(s, "wrong", Date.now())).toBeNull();
    expect(confirmAlert(s, r.alert.token, Date.now())?.confirmedAt).toBeTruthy();
    expect(removeAlert(s, "wrong")).toBe(false);
    expect(removeAlert(s, r.alert.token)).toBe(true);
    expect(s.alerts).toEqual([]);
  });
  it("forgets addresses that never confirmed, and finished alerts", () => {
    const s = fresh();
    const now = Date.now();
    const a = (ask(s, "old@x.com") as any).alert; a.createdAt = new Date(now - 8 * DAY).toISOString();
    ask(s, "new@x.com");
    const c2 = (ask(s, "done@x.com") as any).alert; c2.confirmedAt = a.createdAt; c2.notifiedAt = new Date(now - 31 * DAY).toISOString();
    const d = (ask(s, "wait@x.com") as any).alert; d.confirmedAt = new Date(now - 60 * DAY).toISOString(); d.createdAt = d.confirmedAt; // confirmed and still waiting: kept
    tidyStore(s, now);
    expect(s.alerts.map(x => x.email).sort()).toEqual(["new@x.com", "wait@x.com"]);
  });
});

describe("who is emailed, and when", () => {
  it("never emails about homes that were already there, only new matching ones, once", () => {
    const s = fresh();
    const old = home({ district: "Lusail" });
    const c = cleanCriteria({ transactionType: "FOR_RENT", districts: ["Lusail"] })!;
    const mine = (addAlert(s, { email: "a@x.com", lang: "en", criteria: c }, 0, tok()) as any).alert;
    const unconfirmed = (addAlert(s, { email: "u@x.com", lang: "en", criteria: c }, 0, tok()) as any).alert;
    confirmAlert(s, mine.token, 1);

    expect(sweepStore(s, [old], 10)).toEqual([]); // the first look only learns what exists
    expect(sweepStore(s, [old], 20)).toEqual([]); // nothing new

    const match = home({ district: "Lusail" });
    const other = home({ district: "Al Sadd" });
    const out = sweepStore(s, [old, match, other], 30);
    expect(out).toHaveLength(1); // not for the unconfirmed address, not for the other area
    expect(out[0].alert.email).toBe("a@x.com");
    expect(out[0].homes.map(h => h.id)).toEqual([match.id]);
    expect(unconfirmed.notifiedAt).toBeUndefined();

    expect(sweepStore(s, [old, match, other, home({ district: "Lusail" })], 40)).toEqual([]); // the alert is finished
  });
  it("sends at most five homes in one email", () => {
    const s = fresh();
    const c = cleanCriteria({ propertyType: "VILLA" })!;
    const a = (addAlert(s, { email: "a@x.com", lang: "ar", criteria: c }, 0, tok()) as any).alert;
    confirmAlert(s, a.token, 1);
    sweepStore(s, [], 2);
    const batch = Array.from({ length: 8 }, () => home({ propertyType: "VILLA" }));
    expect(sweepStore(s, batch, 3)[0].homes).toHaveLength(5);
  });
});

describe("the emails", () => {
  const c = cleanCriteria({ transactionType: "FOR_RENT", districts: ["Lusail"] })!;
  it("confirm email has both languages, the confirm link and a stop link, and escapes what it shows", () => {
    const e = wantedConfirmEmail({ criteria: cleanCriteria({ districts: ["<img src=x onerror=alert(1)>"] })!, confirmUrl: "https://x/c?token=1", stopUrl: "https://x/s?token=1" });
    expect(e.body).toContain("https://x/c?token=1");
    expect(e.body).toContain("https://x/s?token=1");
    expect(e.body).toContain('dir="rtl"');
    expect(e.body).not.toContain("<img");
  });
  it("match email lists the homes with links, escaped, and says the alert is finished", () => {
    const e = wantedMatchEmail({ criteria: c, searchUrl: "https://x", stopUrl: "https://x/stop", homes: [{ title: "<b>Villa</b>", price: 12345, district: "Lusail", url: "https://x/properties/1" }] });
    expect(e.body).toContain("https://x/properties/1");
    expect(e.body).toContain("QAR 12,345");
    expect(e.body).toContain("&lt;b&gt;Villa");
    expect(e.body).toContain("will not email you again");
    expect(e.subject).toContain("عقار");
  });
});

describe("the box on an empty search", () => {
  it("renders the form in both languages, with the agreement unticked and the button disabled", async () => {
    const React = (await import("react")).default;
    const { renderToString } = await import("react-dom/server");
    const Box = (await import("../../src/components/WantedAlertBox.js")).default;
    const c = { transactionType: "FOR_RENT" };
    const en = renderToString(React.createElement(Box, { criteria: c, isRtl: false }));
    expect(en).toContain("Tell me when one is listed");
    expect(en).toContain('type="email"');
    expect(en).toMatch(/<button[^>]*disabled/);
    expect(en).not.toMatch(/type="checkbox"[^>]*checked/);
    const ar = renderToString(React.createElement(Box, { criteria: c, isRtl: true, defaultEmail: "a@b.com" }));
    expect(ar).toContain("أخبرني عند توفر عقار مطابق");
    expect(ar).toContain('value="a@b.com"');
  });
});

describe("notifications on a device", () => {
  const good = { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } };
  it("accepts a real push address and refuses anything else, so the server never posts to a stranger's address", () => {
    expect(cleanPushSubscription(good)).toEqual(good);
    expect(cleanPushSubscription({ ...good, endpoint: "https://updates.push.services.mozilla.com/wpush/v2/xyz" })).toBeTruthy();
    expect(cleanPushSubscription({ ...good, endpoint: "https://web.push.apple.com/QGx" })).toBeTruthy();
    for (const endpoint of ["http://fcm.googleapis.com/x", "https://evil.example.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x", "https://localhost/x", "https://169.254.169.254/latest", "https://user:pw@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "not a url"]) {
      expect(cleanPushSubscription({ ...good, endpoint }), endpoint).toBeNull();
    }
    expect(cleanPushSubscription({ endpoint: good.endpoint, keys: { p256dh: "x", auth: "y" } })).toBeNull();
    expect(cleanPushSubscription({ endpoint: good.endpoint })).toBeNull();
    expect(cleanPushSubscription(null)).toBeNull();
  });
  it("a device-only alert is active at once; an alert with an address waits for its email to be confirmed", () => {
    const s = fresh();
    const c = cleanCriteria({ transactionType: "FOR_RENT" })!;
    const a = (addAlert(s, { push: good, lang: "en", criteria: c }, 5, tok()) as any).alert;
    expect(a.confirmedAt).toBeTruthy();
    expect(a.email).toBeUndefined();
    const b = (addAlert(s, { email: "a@x.com", push: { ...good, endpoint: "https://fcm.googleapis.com/fcm/send/other" }, lang: "en", criteria: c }, 5, tok()) as any).alert;
    expect(b.confirmedAt).toBeUndefined();
    expect(addAlert(s, { push: good, lang: "en", criteria: c }, 6, tok()).status).toBe("exists");
  });
  it("words the notification in the visitor's language and opens the home, or the site when there are several", () => {
    const one = wantedPushPayload({ lang: "en", origin: "https://x", homes: [{ id: "p1", title: "Villa in Lusail", price: 21000 }] });
    expect(one).toEqual({ title: "A property you wanted was listed", body: "Villa in Lusail — QAR 21,000", url: "https://x/properties/p1" });
    const many = wantedPushPayload({ lang: "ar", origin: "https://x", homes: [{ id: "a", title: "A", price: 1 }, { id: "b", title: "B", price: 2 }] });
    expect(many.body).toContain("2 عقارات");
    expect(many.url).toBe("https://x");
  });
});

describe("the device helper", () => {
  it("turns the server's URL-safe key into the bytes the browser wants", async () => {
    const { urlBase64ToBytes, pushSupported } = await import("../../src/lib/devicePush.js");
    expect(Array.from(urlBase64ToBytes("AQID"))).toEqual([1, 2, 3]);
    expect(Array.from(urlBase64ToBytes("-_8"))).toEqual([251, 255]);
    expect(pushSupported({})).toBe(false);
    expect(pushSupported({ Notification: {}, PushManager: {}, navigator: { serviceWorker: {} } })).toBe(true);
  });
});
