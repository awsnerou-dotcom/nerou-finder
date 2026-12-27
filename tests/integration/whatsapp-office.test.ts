import { describe, it, expect, beforeAll } from "vitest";
import { app } from "../../server.js";
import { initDb, readDb, writeDb } from "../../server-db.js";
import { forwardLead, handleIncoming, intakeIdle, type Incoming, type IntakeDeps } from "../../server-whatsapp.js";
import { isSearch, office, officeCommand } from "../../src/lib/whatsappOffice.js";
import { uniqueEmail, uniqueIp, signupAndVerify } from "../helpers.js";

let dbReady = false;
beforeAll(async () => {
  try { await initDb(); dbReady = true; } catch (err) { console.warn("Skipping DB-backed integration tests - no reachable test database:", err); }
});

describe("reading what is asked in the chat", () => {
  it("knows the office commands, and only as the whole message", () => {
    expect(officeCommand("عقاراتي")).toEqual({ cmd: "list" });
    expect(officeCommand("تأجرت 2")).toEqual({ cmd: "closed", which: 2 });
    expect(officeCommand("انباعت")).toEqual({ cmd: "closed" });
    expect(officeCommand("متاح الكل")).toEqual({ cmd: "available", which: "all" });
    expect(officeCommand("سعر 2 7500")).toEqual({ cmd: "price", which: 2, price: 7500 });
    expect(officeCommand("price 1 3k")).toEqual({ cmd: "price", which: 1, price: 3000 });
    for (const other of ["السعر 7500", "شقة متاحة للإيجار", "تأجرت الكل", "سعر 2 5"]) expect(officeCommand(other)).toBeNull();
  });

  it("tells someone looking for a home from someone offering one", () => {
    for (const yes of ["أبحث عن شقة في لوسيل", "السلام عليكم ابغى فيلا للايجار", "محتاج استوديو", "Looking for a flat in Al Sadd"]) expect(isSearch(yes), yes).toBe(true);
    for (const no of ["شقة للإيجار في لوسيل", "ابغى أأجر شقتي", "أريد تأجير شقتي", "محتاج مستأجر، عندي شقة", "أريد بيع فيلتي", "I want to rent out my flat", "مطلوب 8000 للإيجار... ابيع"]) expect(isSearch(no), no).toBe(false);
  });

  it("passes an inquiry on without carrying links or other numbers", () => {
    const text = office.lead("ar", { title: "شقة", name: "Ali http://bad.example", phone: "55001122", message: "see www.spam.example or mail x@y.com", viewing: undefined });
    expect(text).toContain("https://wa.me/97455001122");
    expect(text).not.toMatch(/bad\.example|spam\.example|x@y/);
  });
});

const phone = () => `9745${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
let seq = 0;
function chat(number: string, over: Partial<IntakeDeps> = {}) {
  const got: string[] = [];
  const d: IntakeDeps = {
    savePhoto: async () => `/assets/uploads/wa-office-${Date.now()}-${seq++}.jpg`, publishBlock: () => null, logAudit: () => {},
    site: () => "https://example.test", autoPublish: async () => true, quietMs: 30, ...over
  };
  const send = async (...messages: Partial<Incoming>[]) => {
    got.length = 0;
    await Promise.all(messages.map(m => handleIncoming({ id: `o-${Date.now()}-${seq++}-${Math.random()}`, jid: `${number}@s.whatsapp.net`, phone: number, text: "", at: Date.now(), ...m }, async t => { got.push(t); }, d)));
    await intakeIdle();
    return got.slice();
  };
  return { send, say: (text: string) => send({ text }), jid: `${number}@s.whatsapp.net` };
}
async function agency(number: string) {
  const res = await signupAndVerify(app, uniqueIp(), { email: uniqueEmail("wao"), password: "correct-horse-battery-staple", fullName: "Office Sender", phone: `+${number}`, role: "AGENCY_ADMIN", orgName: `Office ${Date.now()} ${seq++}` });
  const db = readDb();
  db.users.find(x => x.id === res.body.user.id)!.applicationStatus = "ACTIVE" as never;
  writeDb(db);
  return res.body.user.id as string;
}
const mine = (userId: string) => readDb().properties.filter(p => p.agentId === userId);
const publishOne = async (c: ReturnType<typeof chat>, price: number) =>
  c.send({ text: `شقة للإيجار في لوسيل 3 غرف نوم 150 متر ${price} ريال` }, { image: async () => Buffer.from("x") });

describe("the office in the chat", () => {
  it("lists the listings, changes a price, closes one and puts it back", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const userId = await agency(n);
    const c = chat(n, { waiting: () => 3 });
    const published = await publishOne(c, 9100);
    expect(published[0]).toContain("3 أشخاص طلبوا");
    expect(published[0]).toContain("عقاراتي");

    const list = await c.say("عقاراتي");
    expect(list[0]).toContain("9,100");
    expect((await c.say("سعر 1 8700"))[0]).toContain("8,700");
    expect(mine(userId)[0].price).toBe(8700);
    expect((await c.say("تأجرت"))[0]).toContain("متاح 1");
    expect(mine(userId)[0].listingStatus).toBe("RENTED");
    expect((await c.say("متاح 1"))[0]).toContain("متاح");
    expect(mine(userId)[0].listingStatus).toBe("PUBLISHED");
  });

  it("acts only on a number from the list they were shown", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const userId = await agency(n);
    const c = chat(n);
    await publishOne(c, 9200);
    await publishOne(c, 9300);
    // no list yet: shown first, nothing changed
    expect((await c.say("تأجرت 1"))[0]).toContain("9,300");
    expect(mine(userId).map(p => p.listingStatus)).toEqual(["PUBLISHED", "PUBLISHED"]);
    expect((await c.say("تأجرت 9"))[0]).toContain("9,300");
    await c.say("تأجرت 2");
    expect(mine(userId).find(p => p.price === 9200)!.listingStatus).toBe("RENTED");
  });

  it("sends an inquiry to the advertiser's chat, only if they ever wrote", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    const userId = await agency(n);
    const lead = { title: "شقة", name: "Buyer", phone: "55667788", message: "متى المعاينة؟" };
    const sent: [string, string][] = [];
    const send = async (jid: string, text: string) => { sent.push([jid, text]); };
    expect(await forwardLead(userId, lead, send)).toBe(false);
    const c = chat(n);
    await c.say("مساعدة");
    expect(await forwardLead(userId, lead, send)).toBe(true);
    expect(sent[0][0]).toBe(c.jid);
    expect(sent[0][1]).toContain("wa.me/97455667788");
    expect(await forwardLead(userId, { ...lead, phone: "Not specified" }, send)).toBe(false);
  });

  it("answers a stranger looking for a home with matching links, only when switched on", async (ctx) => {
    if (!dbReady) return ctx.skip();
    const n = phone();
    await agency(n);
    const c = chat(n);
    await publishOne(c, 4321);
    const ask = "أبحث عن شقة 3 غرف للإيجار في لوسيل بـ 4400";
    const seeker = phone();
    expect(await chat(seeker).say(ask)).toEqual([]);
    const [found] = await chat(seeker, { search: async () => true }).say(ask);
    expect(found).toContain("4,321");
    expect(found).toMatch(/\/ar\/properties\/[^?]+\?sh=1/);
    expect((await chat(seeker, { search: async () => true }).say("أبحث عن شيء"))[0]).toContain("ماذا تبحث");
    const voice = chat(phone(), { search: async () => true, smart: async () => ({ transcript: ask, ads: [] }) });
    expect((await voice.send({ audio: async () => ({ data: Buffer.from("v"), mime: "audio/ogg" }) }))[0]).toContain("4,321");
  });
});
