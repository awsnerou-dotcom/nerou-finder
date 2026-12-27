import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import sharp from "sharp";
import fs from "fs";
import path from "path";
import { app, saveWhatsAppPhoto } from "../../server.js";
import { initDb, readDb, writeDb, prisma } from "../../server-db.js";
import { handleIncoming, intakeIdle, type Incoming, type IntakeDeps } from "../../server-whatsapp.js";
import { uniqueEmail, uniqueIp, signupAndVerify } from "../helpers.js";

let dbReady = false;
beforeAll(async () => {
  try { await initDb(); dbReady = true; } catch (err) { console.warn("Skipping DB-backed integration tests - no reachable test database:", err); }
});

let photos = 0;
const deps = (over: Partial<IntakeDeps> = {}): IntakeDeps => ({
  savePhoto: async () => `/assets/uploads/wa-test-${Date.now()}-${photos++}.jpg`,
  publishBlock: () => null, logAudit: () => {}, site: () => "https://example.test", autoPublish: async () => false, quietMs: 30, ...over
});

const phone = () => `9745${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
let seq = 0;
/** A chat with the bot: what the sender writes, and what comes back. */
function chat(number: string, over: Partial<IntakeDeps> = {}) {
  const got: string[] = [];
  const d = deps(over);
  const base = (extra: Partial<Incoming>): Incoming => ({ id: `m-${Date.now()}-${seq++}-${Math.random()}`, jid: `${number}@s.whatsapp.net`, phone: number, text: "", at: Date.now(), ...extra });
  const reply = async (t: string) => { got.push(t); };
  const send = async (...messages: Partial<Incoming>[]) => {
    got.length = 0;
    await Promise.all(messages.map(m => handleIncoming(base(m), reply, d)));
    await intakeIdle();
    return got.slice();
  };
  return { send, say: (text: string) => send({ text }), photo: (text = "") => ({ text, image: async () => Buffer.from("x") }), jid: `${number}@s.whatsapp.net` };
}

async function account(role: "AGENT" | "AGENCY_ADMIN", number: string, status = "ACTIVE") {
  const res = await signupAndVerify(app, uniqueIp(), {
    email: uniqueEmail("wa"), password: "correct-horse-battery-staple", fullName: "Wa Sender", phone: `+${number}`, role,
    ...(role === "AGENCY_ADMIN" ? { orgName: `Wa Agency ${seq++}` } : {})
  });
  const db = readDb();
  const u = db.users.find(x => x.id === res.body.user.id)!;
  u.applicationStatus = status as never;
  writeDb(db);
  return { id: u.id, orgId: u.orgId, token: res.body.token as string };
}
const listingsOf = (userId: string) => readDb().properties.filter(p => p.agentId === userId);
const AD = "شقة للإيجار في لوسيل 2 غرف نوم 120 متر مفروشة 8000 ريال\nللتواصل 55001122";

describe("an ad sent to the platform's WhatsApp number", () => {
  it("becomes a draft in the sender's account, takes its photos, and goes live when they say publish", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENCY_ADMIN", n);
    const c = chat(n);

    const first = await c.send({ text: AD }, c.photo(), c.photo());
    expect(first).toHaveLength(1); // one answer for the ad and its photos
    expect(first[0]).toContain("جاهز للنشر");
    const [draft] = listingsOf(agent.id);
    expect(draft).toMatchObject({ listingStatus: "DRAFT", transactionType: expect.stringContaining("RENT"), propertyType: "APARTMENT", price: 8000, area: 120, bedrooms: 2, orgId: agent.orgId });
    expect(draft.district).toBeTruthy();
    expect(draft.images).toHaveLength(2);
    expect(draft.images.every(u => u.startsWith("/assets/uploads/"))).toBe(true);
    expect(draft.descriptionAr).not.toContain("55001122"); // phone numbers are taken out
    expect(draft.titleAr).toContain("للإيجار");
    expect(draft.title).toContain("for rent");
    expect(draft.description).toContain("QAR 8,000");

    const live = await c.say("نشر");
    expect(live[0]).toContain(`/properties/${draft.id}`);
    expect(listingsOf(agent.id)[0]).toMatchObject({ listingStatus: "PUBLISHED", verificationStatus: "APPROVED" });
  });

  it("asks for what is missing and takes it from the next message; photos may come before the text", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENT", n);
    const c = chat(n);
    expect((await c.send(c.photo()))[0]).toContain("نص إعلانها");
    const made = await c.say("Villa for sale in Lusail, 4 bedrooms, QAR 3,500,000");
    expect(made[0]).toContain("size");
    expect(listingsOf(agent.id)[0].images[0]).toContain("/assets/uploads/");
    expect((await c.say("publish"))[0]).toContain("Cannot publish");
    await c.say("450 sqm");
    expect(listingsOf(agent.id)).toHaveLength(1);
    expect(listingsOf(agent.id)[0].area).toBe(450);
    expect((await c.say("publish"))[0]).toContain("live");
  });

  it("publishes by itself only when an admin turned that on and nothing is missing", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENCY_ADMIN", n);
    const c = chat(n, { autoPublish: async () => true });
    await c.send(c.photo(AD));
    expect(listingsOf(agent.id)[0].listingStatus).toBe("PUBLISHED");
  });

  it("keeps the draft when the account may not publish yet, and deletes it when asked", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENT", n);
    const c = chat(n, { publishBlock: () => "no letter yet" });
    await c.send({ text: AD }, c.photo());
    expect((await c.say("نشر"))[0]).toContain("تفويض");
    expect(listingsOf(agent.id)[0].listingStatus).toBe("DRAFT");
    await c.say("حذف");
    expect(listingsOf(agent.id)).toHaveLength(0);
  });

  it("asks for the price instead of guessing one", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENT", n);
    expect((await chat(n).say("شقة للإيجار في لوسيل غرفتين مفروشة قريبة من المترو والخدمات"))[0]).toContain("السعر");
    expect(listingsOf(agent.id)).toHaveLength(0);
  });

  it("answers a stranger once, links them with a code from their account, and reads a repeated message once", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const agent = await account("AGENT", phone());
    const other = phone();
    const c = chat(other);
    expect((await c.say(AD))[0]).toContain("غير مرتبط");
    expect(await c.say(AD)).toEqual([]);
    expect(await c.say("مرحبا")).toEqual([]);
    expect((await c.say("NEROU 000000"))[0]).toContain("الرمز");
    const code = String(Math.floor(100000 + Math.random() * 899999));
    await prisma.waCode.create({ data: { code, userId: agent.id, expiresAt: new Date(Date.now() + 60_000) } });
    expect((await c.say(`NEROU ${code}`))[0]).toContain("تم ربط");
    const id = `dup-${Date.now()}`;
    await c.send({ text: AD, id });
    await c.send({ text: AD, id });
    expect(listingsOf(agent.id)).toHaveLength(1);
  });

  it("tells an account under review to wait, and ignores old messages", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENT", n, "PENDING_APPROVAL");
    expect((await chat(n).say(AD))[0]).toContain("قيد المراجعة");
    const db = readDb();
    db.users.find(u => u.id === agent.id)!.applicationStatus = "ACTIVE" as never;
    writeDb(db);
    expect(await chat(n).send({ text: AD, at: Date.now() - 3 * 24 * 3600_000 })).toEqual([]);
    expect(listingsOf(agent.id)).toHaveLength(0);
  });
});

describe("people who send a lot and type little", () => {
  const VILLA = "Villa for sale in Lusail, 4 bedrooms, 450 sqm, QAR 3,500,000";

  it("makes a listing for each ad in one message, and answers once", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENCY_ADMIN", n);
    const got = await chat(n).say(`السلام عليكم\n\n${AD}\n\n${VILLA}`);
    expect(got).toHaveLength(1);
    expect(got[0]).toContain("1)");
    expect(got[0]).toContain("2)");
    expect(listingsOf(agent.id).map(p => p.price).sort((a, b) => a - b)).toEqual([8000, 3500000]);
  });

  it("gives each ad sent after the other its own photos, publishes both, and takes one down when asked", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENCY_ADMIN", n);
    const c = chat(n, { autoPublish: async () => true });
    const got = await c.send({ text: AD }, c.photo(), c.photo(), c.photo(VILLA), c.photo());
    expect(got).toHaveLength(3); // one answer for everything, then a post to forward for each
    expect(got.filter(m => m.includes("?sh=1"))).toHaveLength(2);
    const byPrice = () => listingsOf(agent.id).sort((a, b) => a.price - b.price);
    expect(byPrice().map(p => [p.price, p.images.length, p.listingStatus])).toEqual([[8000, 2, "PUBLISHED"], [3500000, 2, "PUBLISHED"]]);

    expect((await c.say("إلغاء 1"))[0]).toContain("أوقفت");
    expect(byPrice().map(p => p.listingStatus)).toEqual(["DRAFT", "PUBLISHED"]);
    // taken down stays down: another message must not publish it again by itself
    await c.say("2: 500 متر");
    expect(byPrice().map(p => p.listingStatus)).toEqual(["DRAFT", "PUBLISHED"]);
    expect(byPrice()[1].area).toBe(500);
    // a wrong price on a live listing is fixed by sending the right one
    await c.say("2: السعر 3,400,000 ريال");
    expect(byPrice()[1]).toMatchObject({ price: 3400000, listingStatus: "PUBLISHED" });
    await c.say("حذف 1");
    expect(listingsOf(agent.id)).toHaveLength(1);
  });

  it("asks one short question at a time and takes a word or a number for an answer", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENCY_ADMIN", n);
    const c = chat(n, { autoPublish: async () => true });
    await c.send(c.photo());
    const asked = await c.say("شقة لوسيل غرفتين");
    expect(asked[0]).toContain("للإيجار أم للبيع");
    expect((await c.say("ايجار"))[0]).toContain("السعر");
    const made = await c.say("7500");
    expect(made[0]).toContain("المساحة");
    // a feature said later lands on the listing
    await c.say("فيها مسبح وموقف");
    expect(listingsOf(agent.id)[0]).toMatchObject({ amenities: ["Pool", "Parking"], parking: true });
    expect(listingsOf(agent.id)).toHaveLength(1);
    expect(listingsOf(agent.id)[0]).toMatchObject({ price: 7500, bedrooms: 2, listingStatus: "DRAFT" });
    expect((await c.say("90"))[0]).toContain("منشور");
    expect(listingsOf(agent.id)[0]).toMatchObject({ area: 90, listingStatus: "PUBLISHED" });
  });
});

describe("with the smart reading on", () => {
  const AR = "شقة أنيقة من غرفتي نوم في لوسيل بمساحة 120 متراً، مع مسبح ونادي رياضي.";
  const EN = "An elegant two bedroom apartment in Lusail of 120 square metres, with a pool and a gym.";
  const understood = (source: string) => ({
    source, transaction: "FOR_RENT" as const, propertyType: "APARTMENT", price: 8000, areaSqm: 120, bedrooms: 2, place: "Lusail",
    amenities: ["Pool", "Gym"], words: { en: EN, ar: AR }
  });

  it("turns a voice note into a live listing written in both languages, with a post to forward", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENCY_ADMIN", n);
    const said = "عندي شقه في لوسيل غرفتين للايجار 8000 ريال مساحتها 120";
    const c = chat(n, { autoPublish: async () => true, smart: async input => (input.audio ? { transcript: said, ads: [understood(said)] } : null) });

    const got = await c.send(c.photo(), { audio: async () => ({ data: Buffer.from("v"), mime: "audio/ogg" }) });
    expect(got[0]).toContain("سمعت");
    const [made] = listingsOf(agent.id);
    expect(made).toMatchObject({ listingStatus: "PUBLISHED", price: 8000, area: 120, bedrooms: 2, amenities: ["Pool", "Gym"], description: EN, descriptionAr: AR });
    const post = got.at(-1)!;
    expect(post).toContain(`/ar/properties/${made.id}?sh=1`);
    expect(post).toContain("QAR 8,000 / month");
    expect(post).toContain("مسبح • نادي رياضي");

    // a new price keeps the written description; a different size cannot, since it is mentioned in it
    await c.say("السعر 7500");
    expect(listingsOf(agent.id)[0]).toMatchObject({ price: 7500, descriptionAr: AR });
    await c.say("المساحة 150 متر");
    expect(listingsOf(agent.id)[0].descriptionAr).not.toBe(AR);
  });

  it("carries what it understood through the question it has to ask", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENCY_ADMIN", n);
    // the plain rules cannot read "8 آلاف"
    const c = chat(n, { smart: async input => ({ ads: [{ ...understood(input.text!), transaction: undefined }] }) });
    expect((await c.say("عندي شقه في لوسيل غرفتين بـ 8 آلاف ومساحتها 120"))[0]).toContain("للإيجار أم للبيع");
    await c.say("ايجار");
    expect(listingsOf(agent.id)[0]).toMatchObject({ price: 8000, transactionType: expect.stringContaining("RENT") });
  });

  it("asks for typing when a voice note cannot be heard, and a heard 'delete' takes nothing down", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    await account("AGENCY_ADMIN", n);
    const voice = { audio: async () => ({ data: Buffer.from("v"), mime: "audio/ogg" }) };
    expect((await chat(n).send(voice))[0]).toContain("اكتب الإعلان");
    const heard = await chat(n, { smart: async () => ({ transcript: "حذف", ads: [] }) }).send(voice);
    expect(heard[1]).toContain("كتابةً");
  });
});

describe("the screens behind it", () => {
  it("an account holder sees how to link, and only a platform admin reaches the connection", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const agent = await account("AGENT", n);
    const auth = { Authorization: `Bearer ${agent.token}` };
    const me = await request(app).get("/api/me/whatsapp").set(auth);
    expect(me.status).toBe(200);
    expect(me.body.recognisedPhone).toBe(`+${n}`);
    expect((await request(app).post("/api/me/whatsapp/code").set(auth)).status).toBe(me.body.botNumber ? 200 : 409);
    expect((await request(app).get("/api/admin/whatsapp").set(auth)).status).toBe(403);
    expect((await request(app).post("/api/admin/whatsapp/connect").set(auth)).status).toBe(403);
    expect((await request(app).get("/api/me/whatsapp")).status).toBe(401);
  });

  it("stores a real photo like an upload and refuses anything else", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const jpg = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#888" } }).jpeg().toBuffer();
    const url = (await saveWhatsAppPhoto(jpg))!;
    expect(url).toMatch(/^\/assets\/uploads\/wa-.*\.jpg$/);
    const name = path.basename(url);
    for (const f of [name, `original-${name}`, `thumb-${name}`]) {
      const file = path.join(process.cwd(), "assets", "uploads", f);
      expect(fs.existsSync(file)).toBe(true);
      fs.unlinkSync(file);
    }
    expect(await saveWhatsAppPhoto(Buffer.from("<html>not a photo</html>"))).toBeNull();
  });
});
