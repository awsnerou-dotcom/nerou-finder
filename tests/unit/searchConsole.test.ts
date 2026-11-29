import { describe, it, expect } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { fetchSearchRows, parseServiceAccount, summarise } from "../../src/lib/searchConsole.js";
import type { SearchRow } from "../../src/lib/searchConsole.js";

// a throw-away key made for this test run
const keys = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const file = JSON.stringify({ type: "service_account", client_email: "reader@example-project.iam.gserviceaccount.com", private_key: keys.privateKey });

describe("the key the owner pastes", () => {
  it("is read as it is, as base64, or with its line breaks written as \\n", () => {
    expect(parseServiceAccount(file)!.email).toContain("reader@");
    expect(parseServiceAccount(Buffer.from(file).toString("base64"))!.privateKey).toContain("PRIVATE KEY");
    const flattened = JSON.stringify({ client_email: "a@b.c", private_key: keys.privateKey.replace(/\n/g, "\\n") });
    expect(parseServiceAccount(flattened)!.privateKey).toBe(keys.privateKey);
  });
  it("is refused when it is something else", () => {
    for (const bad of [undefined, "", "hello", "{}", JSON.stringify({ client_email: "a@b.c" }), JSON.stringify({ client_email: "a@b.c", private_key: "nope" })]) expect(parseServiceAccount(bad)).toBeNull();
  });
});

function fakeGoogle(sites: { siteUrl: string; permissionLevel: string }[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const send = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.includes("oauth2")) return reply({ access_token: "pass-1" });
    if (url.endsWith("/sites")) return reply({ siteEntry: sites });
    const dims = (JSON.parse(String(init!.body)) as { dimensions: string[] }).dimensions;
    if (dims.length === 0) return reply({ rows: [{ clicks: 50, impressions: 223, position: 6 }] });
    if (dims.length === 1) return reply({ rows: [{ keys: ["https://www.neroufinder.com/average-rent-in-al-waab"], clicks: 4, impressions: 60, position: 12 }] });
    return reply({ rows: [{ keys: ["https://www.neroufinder.com/average-rent-in-al-waab", "rent al waab"], clicks: 1, impressions: 20, position: 11.4 }] });
  }) as unknown as typeof fetch;
  return { send, calls };
}

describe("asking Google", () => {
  const account = parseServiceAccount(file)!;
  it("signs in for reading only and reads the last 28 days of the owner's property", async () => {
    const g = fakeGoogle([{ siteUrl: "https://other.com/", permissionLevel: "siteOwner" }, { siteUrl: "sc-domain:neroufinder.com", permissionLevel: "siteRestrictedUser" }]);
    const got = await fetchSearchRows(account, "www.neroufinder.com", { send: g.send, now: Date.parse("2026-11-29T10:00:00Z") });
    expect(got).toMatchObject({ site: "sc-domain:neroufinder.com", from: "2026-10-30", to: "2026-11-26" });
    expect(got.rows[0]).toMatchObject({ query: "rent al waab", position: 11.4 });
    // totals and pages come without phrases, so what Google hides by phrase is still counted
    expect(got.totals).toEqual({ clicks: 50, impressions: 223 });
    expect(got.pages[0]).toMatchObject({ impressions: 60, position: 12 });
    expect(summarise(got.rows, got.pages, got.totals)).toMatchObject({ clicks: 50, impressions: 223, pages: 1, nearFirstPage: [{ impressions: 60, query: "rent al waab" }] });
    const assertion = new URLSearchParams(String(g.calls[0].init!.body)).get("assertion")!;
    const claims = jwt.verify(assertion, keys.publicKey, { algorithms: ["RS256"], clockTimestamp: Date.parse("2026-11-29T10:00:00Z") / 1000 }) as { scope: string; iss: string };
    expect(claims.scope).toBe("https://www.googleapis.com/auth/webmasters.readonly");
    expect(claims.iss).toBe(account.email);
    expect(g.calls[2].url).toContain(encodeURIComponent("sc-domain:neroufinder.com"));
    expect((g.calls[2].init!.headers as Record<string, string>).Authorization).toBe("Bearer pass-1");
  });
  it("says plainly when the account was not added to the property", async () => {
    const g = fakeGoogle([{ siteUrl: "https://other.com/", permissionLevel: "siteOwner" }]);
    await expect(fetchSearchRows(account, "neroufinder.com", { send: g.send })).rejects.toThrow(/Users and permissions/);
  });
});

describe("what is worth doing", () => {
  const row = (path: string, query: string, impressions: number, position: number, clicks = 0): SearchRow => ({ page: `https://www.neroufinder.com${path}`, query, impressions, position, clicks });
  const s = summarise([
    row("/a", "one", 30, 9), row("/a", "two", 10, 17),        // together: place 11
    row("/b", "three", 4, 12),                                // seen too little
    row("/c", "four", 200, 4, 1),                             // on page one, hardly pressed
    row("/d", "five", 100, 3, 12),                            // doing well
    row("/e", "six", 40, 35),                                 // far away
    row("/ar/properties/p1", "seven", 8, 8)
  ]);
  it("adds a page's phrases together, weighted by how often each was seen", () => {
    expect(s.nearFirstPage[0]).toMatchObject({ path: "/a", impressions: 40, position: 11, query: "one" });
  });
  it("keeps a page whose phrases Google hid", () => {
    const only = summarise([], [{ page: "https://www.neroufinder.com/hidden", clicks: 0, impressions: 9, position: 10 }], { clicks: 0, impressions: 9 });
    expect(only.nearFirstPage).toEqual([{ path: "/hidden", clicks: 0, impressions: 9, position: 10, query: "" }]);
  });
  it("picks the pages near page one and the ones rarely pressed", () => {
    expect(s.nearFirstPage.map(p => p.path)).toEqual(["/a", "/ar/properties/p1"]);
    expect(s.rarelyPressed.map(p => p.path)).toEqual(["/c"]);
    expect(s).toMatchObject({ impressions: 392, clicks: 13, pages: 6 });
    expect(s.topQueries[0].query).toBe("four");
  });
});
