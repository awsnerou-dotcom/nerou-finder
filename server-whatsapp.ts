// Listings sent to the platform's WhatsApp number. This file is what happens to a message once it has arrived, whatever brought it
// (the connection is server-whatsapp-socket.ts): who sent it, what it asks, the listings it makes or completes, their photos,
// publishing. Built for people who do not want to type: ads are read as they are forwarded, several at a time, the bot asks only for
// what it cannot do without (one short question, answered with a word or a number) and answers once for everything just sent.
// The sender is recognised by the number their account is registered with, or by a code from their account, and the bot never writes
// to anyone who did not write first.
import crypto from "crypto";
import type express from "express";
import { prisma, readDb, writeDb, type DatabaseState } from "./server-db.js";
import { ListingStatus, PropertyType, TransactionType, VerificationStatus, UserRole } from "./src/types.js";
import type { Property, User } from "./src/types.js";
import { PLACEHOLDER_PIN } from "./src/lib/mapPin.js";
import { isStockPhoto } from "./src/lib/stockPhotos.js";
import { listingShareUrl } from "./src/lib/profiles.js";
import { normalizePhoneDigits } from "./src/lib/phone.js";
import { parseListingText, type ParsedListing, type PlaceRef } from "./src/lib/listingFromText.js";
import { mergeSmart, type ReadAd, type SmartAd, type SmartReading } from "./src/lib/smartAd.js";
import type { SmartInput } from "./server-whatsapp-ai.js";
import {
  LISTING_ROLES, aboutWhich, accountForPhone, addsDetail, adsIn, bareNumber, commandOf, factsSummary, isActiveAccount, isNewAd, langOf,
  linkCodeIn, missingFor, replies, titlesFor, type AskFor, type DraftFacts, type Lang, type Missing, type SummaryItem
} from "./src/lib/whatsappListing.js";
import { findHomes, isSearch, office, officeCommand, officeListings, wantedFrom, type LeadNote, type OfficeCommand } from "./src/lib/whatsappOffice.js";

export interface Incoming {
  id: string;
  /** the sender's WhatsApp id: stable for a sender, not always a phone number */
  jid: string;
  /** their phone number in digits, when WhatsApp tells us ("" when it does not) */
  phone: string;
  text: string;
  image?: () => Promise<Buffer | null>;
  /** a voice note */
  audio?: () => Promise<{ data: Buffer; mime: string } | null>;
  /** when it was sent, ms */
  at: number;
}
export type Reply = (text: string) => Promise<void>;

export interface IntakeDeps {
  /** stores one photo the way an upload is stored (watermark, thumbnail) and returns its address, or null if it is not a photo */
  savePhoto(data: Buffer): Promise<string | null>;
  /** why this account may not publish yet, or null */
  publishBlock(db: DatabaseState, user: User): string | null;
  logAudit(actorId: string, actorName: string, role: string, action: string, targetId: string, targetType: string, metadata?: unknown): void;
  site(): string;
  /** whether a listing with nothing missing goes live on its own */
  autoPublish(): Promise<boolean>;
  /** how long the chat must be quiet (no more ads or photos arriving) before the one answer is sent */
  quietMs: number;
  /** the smart reading of a text or a voice note; absent or null when it is off or fails */
  smart?(input: SmartInput, senderId: string): Promise<SmartReading | null>;
  /** whether people looking for a home are answered with listings */
  search?(): Promise<boolean>;
  /** how many visitors asked to be told about a home like this one */
  waiting?(p: Property): number;
}

const ID_PREFIX = "prop-wa-";
const DAILY_LIMIT = 30;
const MAX_PHOTOS = 14;
/** how long photos without an ad, or an ad waiting for an answer, are kept */
const PENDING_MS = 30 * 60_000;
/** how long after the last message more photos still belong to the listing before them */
const SAME_AD_MS = 90_000;
const DRAFT_OPEN_MS = 24 * 3600_000;
const PHOTO_PLACEHOLDER = "https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=80";

/** One listing of this conversation. `told`: reported as live; `held`: taken down by the sender, so never republished on its own. */
interface Item { id: string; missing: Missing[]; told?: boolean; held?: boolean; /** both descriptions were written by the smart reading */ written?: boolean }
interface ThreadState { lang: Lang; items: Item[]; /** an ad still waiting for the price, the deal or the kind of home */ ask?: string; askSmart?: SmartAd; /** the ids last shown by "my listings", which its numbers refer to */ listed?: string[] }

const realPhotos = (p: Property) => (p.images || []).filter(u => u && !isStockPhoto(u));
const own = (db: DatabaseState, userId: string, id: string) => db.properties.find(p => p.id === id && p.agentId === userId);
const places = (db: DatabaseState) => ((db as unknown as { locations?: PlaceRef[] }).locations || []) as PlaceRef[];
const placeArOf = (db: DatabaseState, district: string, city: string) => places(db).find(p => p.name === (district || city))?.nameAr || district || city;
const titleIn = (p: Property, lang: Lang) => (lang === "ar" ? p.titleAr || p.title : p.title);

const factsOf = (p: Property, missing: Missing[]): DraftFacts => ({
  propertyType: p.propertyType, transaction: p.transactionType === TransactionType.FOR_RENT ? "FOR_RENT" : "FOR_SALE", price: p.price,
  area: p.area, bedrooms: missing.includes("bedrooms") ? undefined : p.bedrooms, bathrooms: p.bathrooms || undefined,
  district: p.district, city: p.city, furnishing: p.furnishingStatus as DraftFacts["furnishing"], amenities: p.amenities
});

/** Titles in both languages, the agent's own words in the language they wrote, and a line of the given facts in the other. */
function writeWords(db: DatabaseState, p: Property, missing: Missing[], lang: Lang, words: string): void {
  const facts = factsOf(p, missing);
  const placeAr = placeArOf(db, p.district, p.city);
  const t = titlesFor(facts, placeAr);
  p.title = t.en;
  p.titleAr = t.ar;
  p.description = lang === "en" ? words : factsSummary(facts, placeAr, "en");
  p.descriptionAr = lang === "ar" ? words : factsSummary(facts, placeAr, "ar");
}

const placeOf = (db: DatabaseState, parsed: ParsedListing) => {
  const city = places(db).find(p => p.id === parsed.municipalityId)?.name;
  const district = parsed.placeName && parsed.placeType !== "MUNICIPALITY" ? parsed.placeName : undefined;
  return { city, district };
};
const furnishedFlag = (f: ParsedListing["furnishing"]) => (f === "FULLY_FURNISHED" ? "YES" : f === "SEMI_FURNISHED" ? "PARTLY" : "NO");

function newListing(db: DatabaseState, user: User, parsed: ReadAd, lang: Lang, photos: string[]): { property: Property; missing: Missing[] } {
  const now = new Date().toISOString();
  const { city, district } = placeOf(db, parsed);
  const price = (parsed.monthlyRent ?? parsed.price)!;
  const rent = parsed.transaction === "FOR_RENT";
  const property = {
    id: `${ID_PREFIX}${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    listingId: `N-${crypto.randomInt(10000, 99999)}`,
    propertyType: parsed.propertyType as PropertyType,
    transactionType: rent ? TransactionType.FOR_RENT : TransactionType.FOR_SALE,
    price, currency: "QAR", ...(rent ? { rentalPeriod: "MONTHLY" as const } : {}),
    area: parsed.areaSqm ?? 0, sizeUnit: "SQM",
    city: city || "Doha", district: district || "",
    ...PLACEHOLDER_PIN, exactLocation: false,
    bedrooms: parsed.bedrooms ?? 0, bathrooms: parsed.bathrooms ?? 0,
    furnished: furnishedFlag(parsed.furnishing), furnishingStatus: parsed.furnishing,
    parking: parsed.amenities.includes("Parking"), amenities: parsed.amenities,
    images: photos.length ? photos : [PHOTO_PLACEHOLDER],
    agentId: user.id, orgId: user.orgId || undefined,
    verificationStatus: VerificationStatus.PENDING, listingStatus: ListingStatus.DRAFT, statusChangedDate: now,
    qualityScore: 70 + (parsed.description.length > 100 ? 10 : 0) + (photos.length >= 3 ? 10 : 0),
    createdDate: now, updatedDate: now, lastConfirmedAvailableDate: now,
    priceHistory: [{ price, date: now.split("T")[0] }]
  } as unknown as Property;
  const missing = missingFor({ ...factsOf(property, []), bedrooms: parsed.bedrooms }, photos.length);
  writeWords(db, property, missing, lang, parsed.description);
  if (parsed.words) { property.description = parsed.words.en; property.descriptionAr = parsed.words.ar; }
  property.importIncomplete = missing.length > 0 || undefined;
  return { property, missing };
}

/** What a follow-up message adds to a draft already open. */
function addDetails(db: DatabaseState, p: Property, parsed: Partial<ParsedListing>, item: Item, lang: Lang): void {
  const { city, district } = placeOf(db, parsed as ParsedListing);
  const words = (lang === "ar" ? p.descriptionAr : p.description) || "";
  // a written description stays unless a fact it may mention is being changed (it never mentions the price)
  const differs = (now: unknown, was: unknown) => now !== undefined && !!was && now !== was;
  const keep = item.written && !differs(parsed.areaSqm, p.area) && !differs(parsed.bedrooms, p.bedrooms) && !differs(parsed.bathrooms, p.bathrooms)
    && !differs(parsed.furnishing, p.furnishingStatus) && !differs(district, p.district);
  const written = { en: p.description, ar: p.descriptionAr };
  if (parsed.price !== undefined) {
    const price = parsed.monthlyRent ?? parsed.price;
    if (price !== p.price) p.priceHistory = [...(p.priceHistory || []), { price, date: new Date().toISOString().split("T")[0] }];
    p.price = price;
  }
  if (parsed.areaSqm !== undefined) p.area = parsed.areaSqm;
  if (parsed.bedrooms !== undefined) p.bedrooms = parsed.bedrooms;
  if (parsed.bathrooms !== undefined) p.bathrooms = parsed.bathrooms;
  if (parsed.furnishing) { p.furnishingStatus = parsed.furnishing; p.furnished = furnishedFlag(parsed.furnishing) as Property["furnished"]; }
  if (city) p.city = city;
  if (district) p.district = district;
  if (parsed.amenities?.length) p.amenities = [...new Set([...(p.amenities || []), ...parsed.amenities])];
  if (parsed.amenities?.includes("Parking")) p.parking = true;
  item.missing = item.missing.filter(m => !(
    (m === "area" && p.area > 0) || (m === "place" && !!p.district) || (m === "bedrooms" && parsed.bedrooms !== undefined)
  ));
  writeWords(db, p, item.missing, lang, words);
  if (keep) { p.description = written.en; p.descriptionAr = written.ar; }
  else if (item.written) {
    // it mentioned what has just changed: plain facts in both languages until it is written again
    const facts = factsOf(p, item.missing);
    const placeAr = placeArOf(db, p.district, p.city);
    p.description = factsSummary(facts, placeAr, "en");
    p.descriptionAr = factsSummary(facts, placeAr, "ar");
    item.written = false;
  }
  p.importIncomplete = item.missing.length > 0 || undefined;
  p.updatedDate = new Date().toISOString();
}

/** What still stands between this draft and the site, read from the listing as it is now (the agent may have completed it on the site). */
function stillMissing(p: Property, item: Item): Missing[] {
  // a draft saved through the site's form is no longer marked incomplete: whatever the chat thought was missing has been looked at
  const out = new Set<Missing>(p.importIncomplete ? item.missing.filter(m => m === "bedrooms") : []);
  if (!p.district) out.add("place");
  if (!(p.area > 0)) out.add("area");
  if (realPhotos(p).length === 0) out.add("photos");
  return [...out];
}

function publish(db: DatabaseState, user: User, p: Property, deps: IntakeDeps): void {
  const now = new Date().toISOString();
  p.listingStatus = ListingStatus.PUBLISHED;
  p.verificationStatus = VerificationStatus.APPROVED;
  p.statusChangedDate = now;
  p.updatedDate = now;
  p.lastConfirmedAvailableDate = now;
  p.importIncomplete = undefined;
  writeDb(db);
  deps.logAudit(user.id, user.fullName, user.role, "PUBLISH_WHATSAPP_LISTING", p.id, "Property", { price: p.price });
}

// ---------------------------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------------------------
const queues = new Map<string, Promise<void>>();
const waiting = new Map<string, number>();
const owed = new Map<string, () => Promise<void>>();
const timers = new Map<string, { timer: NodeJS.Timeout; quiet: number }>();
const quiets = new Map<string, number>();
const badCodes = new Map<string, number[]>();

const stopTimer = (jid: string) => { const t = timers.get(jid); if (t) clearTimeout(t.timer); timers.delete(jid); };

/**
 * One message at a time for each sender: an ad and its photos arrive together and must not overwrite each other. The answer owed to
 * them is sent only once nothing of theirs is waiting and the chat has been quiet for a moment.
 */
function inTurn(jid: string, job: () => Promise<void>): Promise<void> {
  stopTimer(jid);
  waiting.set(jid, (waiting.get(jid) || 0) + 1);
  const next = (queues.get(jid) || Promise.resolve()).then(job).catch(err => console.error("WhatsApp message failed:", err)).then(() => {
    const left = (waiting.get(jid) || 1) - 1;
    if (left > 0) { waiting.set(jid, left); return; }
    waiting.delete(jid);
    queues.delete(jid);
    const answerNow = owed.get(jid);
    if (!answerNow) return;
    stopTimer(jid);
    const quiet = quiets.get(jid) ?? 0;
    timers.set(jid, { quiet, timer: setTimeout(() => { timers.delete(jid); owed.delete(jid); void inTurn(jid, answerNow); }, quiet) });
  });
  queues.set(jid, next);
  return next;
}

const owe = (userId: string, jid: string, reply: Reply, deps: IntakeDeps) => {
  quiets.set(jid, deps.quietMs);
  owed.set(jid, () => answer(userId, jid, reply, deps));
};
const forget = (jid: string) => { owed.delete(jid); stopTimer(jid); };

/** Waits for every queued message and owed answer (tests). */
export async function intakeIdle(): Promise<void> {
  while (queues.size || timers.size) {
    await Promise.all(queues.values());
    await new Promise(r => setTimeout(r, 10));
  }
}

const readState = (raw: unknown): ThreadState => {
  const s = (raw || {}) as Partial<ThreadState>;
  return { lang: s.lang === "en" ? "en" : "ar", items: Array.isArray(s.items) ? s.items : [], ask: typeof s.ask === "string" ? s.ask : undefined, askSmart: s.askSmart, listed: Array.isArray(s.listed) ? s.listed : undefined };
};
const thread = (jid: string) => prisma.waThread.upsert({ where: { jid }, create: { jid }, update: {} });
const save = (jid: string, state: ThreadState, photos?: string[]) =>
  prisma.waThread.update({ where: { jid }, data: { missing: state as object, propertyId: state.items.at(-1)?.id ?? null, updatedAt: new Date(), ...(photos ? { photos } : {}) } });
const pendingOf = (t: { photos: unknown; updatedAt: Date }): string[] =>
  Array.isArray(t.photos) && Date.now() - t.updatedAt.getTime() < PENDING_MS ? (t.photos as string[]) : [];
/** The listings of the conversation that still exist in this account. */
const live = (db: DatabaseState, userId: string, state: ThreadState) => state.items.filter(i => !!own(db, userId, i.id));

/** At most one explanation a day to a sender who is not writing anything the bot can use. */
async function noticeOnce(jid: string, text: string, reply: Reply): Promise<void> {
  const t = await thread(jid);
  if (t.noticeAt && Date.now() - t.noticeAt.getTime() < DRAFT_OPEN_MS) return;
  await prisma.waThread.update({ where: { jid }, data: { noticeAt: new Date() } });
  await reply(text);
}

function summaryOf(db: DatabaseState, userId: string, state: ThreadState, deps: IntakeDeps): SummaryItem[] {
  return state.items.map(item => {
    const p = own(db, userId, item.id)!;
    const isLive = p.listingStatus === ListingStatus.PUBLISHED;
    return { title: titleIn(p, state.lang), price: p.price, photos: realPhotos(p).length, live: isLive, missing: isLive ? [] : stillMissing(p, item), link: `${deps.site()}/properties/${p.id}` };
  });
}

/** A post in both languages, ready to forward to a status or a group. The link counts the visits it brings. */
function sharePost(db: DatabaseState, p: Property, deps: IntakeDeps): string {
  const facts = factsOf(p, []);
  return replies.sharePost(facts, placeArOf(db, p.district, p.city), listingShareUrl(deps.site(), p.id, true), listingShareUrl(deps.site(), p.id, false));
}
const MAX_POSTS = 5;

/** The one answer after everything just sent: publishes what can go live, then reports each listing. */
async function answer(userId: string, jid: string, reply: Reply, deps: IntakeDeps): Promise<void> {
  const t = await thread(jid);
  const state = readState(t.missing);
  const db = readDb();
  const user = db.users.find(u => u.id === userId);
  if (!user) return;
  state.items = live(db, userId, state);
  const pending = pendingOf(t);
  // photos waiting for an ad we have just asked about need no second message
  if (pending.length > 0) return state.ask ? undefined : reply(replies.photosWaiting(state.lang, pending.length, state.items.length > 0));
  if (state.items.length === 0) return;
  if ((await deps.autoPublish()) && !deps.publishBlock(db, user)) {
    for (const item of state.items) {
      const p = own(db, userId, item.id)!;
      if (p.listingStatus === ListingStatus.DRAFT && !item.held && stillMissing(p, item).length === 0) publish(db, user, p, deps);
    }
  }
  const summary = summaryOf(db, userId, state, deps);
  const newlyLive = state.items.filter((item, i) => summary[i].live && !item.told).slice(0, MAX_POSTS);
  state.items.forEach((item, i) => { if (summary[i].live) item.told = true; });
  await prisma.waThread.update({ where: { jid }, data: { missing: state as object } });
  const wanting = newlyLive.reduce((n, item) => n + (deps.waiting?.(own(db, userId, item.id)!) || 0), 0);
  await reply(`${replies.summary(state.lang, summary, deps.site(), newlyLive.length > 0)}${wanting ? `\n${office.waiting(state.lang, wanting)}` : ""}`);
  for (const item of newlyLive) await reply(sharePost(db, own(db, userId, item.id)!, deps));
}

async function whoSent(msg: Incoming, reply: Reply, deps: IntakeDeps): Promise<User | null> {
  const db = readDb();
  const lang = langOf(msg.text);
  const code = linkCodeIn(msg.text);
  if (code) {
    const tries = (badCodes.get(msg.jid) || []).filter(at => Date.now() - at < 3600_000);
    if (tries.length >= 5) return null;
    const row = await prisma.waCode.findUnique({ where: { code } });
    // the code message is written by the link in the account, so its language says nothing: answer in both
    if (row && row.expiresAt.getTime() > Date.now() && db.users.some(u => u.id === row.userId)) {
      await prisma.$transaction([
        prisma.waLink.deleteMany({ where: { OR: [{ jid: msg.jid }, { userId: row.userId }] } }),
        prisma.waLink.create({ data: { userId: row.userId, jid: msg.jid, phone: msg.phone || null } }),
        prisma.waCode.deleteMany({ where: { userId: row.userId } })
      ]);
      await reply(`${replies.linked("ar")}\n${replies.linked("en")}`);
    } else {
      badCodes.set(msg.jid, [...tries, Date.now()]);
      await reply(`${replies.badCode("ar")}\n${replies.badCode("en")}`);
    }
    return null;
  }
  const link = await prisma.waLink.findUnique({ where: { jid: msg.jid } });
  const linked = link ? db.users.find(u => u.id === link.userId) : undefined;
  if (linked) return linked;
  const byPhone = accountForPhone(db.users, msg.phone);
  if (byPhone !== "none" && byPhone !== "many") return byPhone;
  // a stranger is answered only if they seem to be trying to list something, and only once a day
  const parsed = parseListingText(msg.text, places(db));
  if (msg.image || isNewAd(parsed) || commandOf(msg.text)?.cmd === "help") await noticeOnce(msg.jid, replies.unknown(lang, deps.site()), reply);
  return null;
}

/** A photo joins the listing before it while its own are still arriving (or when it has none yet); otherwise it waits for the next ad. */
async function takePhoto(user: User, jid: string, url: string, caption: string, reading: SmartReading | null): Promise<void> {
  const t = await thread(jid);
  const state = readState(t.missing);
  const db = readDb();
  const item = live(db, user.id, state).at(-1);
  const p = item ? own(db, user.id, item.id) : undefined;
  const age = Date.now() - t.updatedAt.getTime();
  // an ad written under this very photo starts its own listing: the photo waits for it
  const startsAnother = !!caption && (isNewAd(parseListingText(caption, places(db))) || !!reading?.ads.some(a => a.propertyType && a.price !== undefined));
  const joins = !!p && !startsAnother && !state.ask && pendingOf(t).length === 0 && (age < SAME_AD_MS || (realPhotos(p).length === 0 && age < DRAFT_OPEN_MS));
  if (!joins) {
    // only the photos are recorded: the time of the last listing activity is what decides where the next one goes
    await prisma.waThread.update({ where: { jid }, data: { photos: [...pendingOf(t), url].slice(0, MAX_PHOTOS), updatedAt: new Date() } });
    return;
  }
  p!.images = [...realPhotos(p!), url].slice(0, MAX_PHOTOS);
  p!.updatedDate = new Date().toISOString();
  item!.missing = item!.missing.filter(m => m !== "photos");
  if (p!.listingStatus === ListingStatus.DRAFT) p!.importIncomplete = item!.missing.length > 0 || undefined;
  writeDb(db);
  await save(jid, state);
}

async function command(user: User, jid: string, cmd: NonNullable<ReturnType<typeof commandOf>>, lang: Lang, reply: Reply, deps: IntakeDeps): Promise<void> {
  if (cmd.cmd === "help") return reply(replies.help(lang));
  const t = await thread(jid);
  const state = readState(t.missing);
  state.lang = lang;
  const db = readDb();
  state.items = live(db, user.id, state);
  forget(jid);

  if (cmd.cmd === "add") {
    const item = state.items.at(-1);
    const pending = pendingOf(t);
    if (!item || pending.length === 0) return reply(replies.noDraft(lang));
    const p = own(db, user.id, item.id)!;
    p.images = [...realPhotos(p), ...pending].slice(0, MAX_PHOTOS);
    p.updatedDate = new Date().toISOString();
    item.missing = item.missing.filter(m => m !== "photos");
    writeDb(db);
    await save(jid, state, []);
    owe(user.id, jid, reply, deps);
    return;
  }

  const chosen = typeof cmd.which === "number" ? state.items.slice(cmd.which - 1, cmd.which) : cmd.which === "all" || cmd.cmd === "publish" ? state.items : state.items.slice(-1);

  if (cmd.cmd === "delete") {
    if (state.ask && cmd.which === undefined) { delete state.ask; await save(jid, state); return reply(replies.deleted(lang)); }
    if (chosen.length === 0) return reply(replies.noDraft(lang));
    const messages: string[] = [];
    for (const item of chosen) {
      const p = own(db, user.id, item.id)!;
      if (p.listingStatus === ListingStatus.PUBLISHED) {
        // taking down first keeps the work; a second "cancel" deletes the draft
        p.listingStatus = ListingStatus.DRAFT;
        p.statusChangedDate = p.updatedDate = new Date().toISOString();
        item.held = true;
        item.told = false;
        deps.logAudit(user.id, user.fullName, user.role, "UNPUBLISH_WHATSAPP_LISTING", p.id, "Property", {});
        messages.push(replies.unpublished(lang, titleIn(p, lang)));
      } else if (p.listingStatus === ListingStatus.DRAFT && p.id.startsWith(ID_PREFIX)) {
        db.properties = db.properties.filter(x => x.id !== p.id);
        state.items = state.items.filter(x => x.id !== p.id);
        messages.push(replies.deleted(lang));
      }
    }
    if (messages.length === 0) return reply(replies.noDraft(lang));
    writeDb(db);
    await save(jid, state);
    return reply([...new Set(messages)].join("\n"));
  }

  // publish
  const drafts = chosen.filter(i => own(db, user.id, i.id)!.listingStatus === ListingStatus.DRAFT);
  if (drafts.length === 0) return reply(replies.noDraft(lang));
  if (deps.publishBlock(db, user)) return reply(replies.blocked(lang));
  const ready = drafts.filter(i => stillMissing(own(db, user.id, i.id)!, i).length === 0);
  if (ready.length === 0 && drafts.length === 1) return reply(replies.cannotPublish(lang, stillMissing(own(db, user.id, drafts[0].id)!, drafts[0])));
  for (const item of ready) { item.held = false; publish(db, user, own(db, user.id, item.id)!, deps); item.told = true; }
  await save(jid, state);
  if (ready.length === 1 && drafts.length === 1) {
    const p = own(db, user.id, ready[0].id)!;
    await reply(replies.published(lang, titleIn(p, lang), `${deps.site()}/properties/${p.id}`));
    return reply(sharePost(db, p, deps));
  }
  await reply(replies.summary(lang, summaryOf(db, user.id, state, deps), deps.site(), ready.length > 0));
  for (const item of ready.slice(0, MAX_POSTS)) await reply(sharePost(db, own(db, user.id, item.id)!, deps));
}

/** Makes a listing for each ad in the message. Photos that were waiting belong to the first of them. */
async function createFrom(user: User, jid: string, ads: ReadAd[], lang: Lang, reply: Reply, deps: IntakeDeps): Promise<void> {
  const t = await thread(jid);
  const state = readState(t.missing);
  const db = readDb();
  // a new burst starts a new list; what was already reported as live leaves it
  state.items = Date.now() - t.updatedAt.getTime() > PENDING_MS ? [] : live(db, user.id, state).filter(i => !(i.told && own(db, user.id, i.id)!.listingStatus === ListingStatus.PUBLISHED));
  state.lang = lang;
  delete state.ask;
  delete state.askSmart;
  const today = new Date().toISOString().split("T")[0];
  let madeToday = db.properties.filter(p => p.agentId === user.id && p.id.startsWith(ID_PREFIX) && p.createdDate.startsWith(today)).length;
  let photos = pendingOf(t);
  let refused = false;
  for (const parsed of ads) {
    if (madeToday >= DAILY_LIMIT) { refused = true; break; }
    const made = newListing(db, user, parsed, lang, photos);
    photos = [];
    madeToday++;
    db.properties.unshift(made.property);
    state.items.push({ id: made.property.id, missing: made.missing, ...(parsed.words ? { written: true } : {}) });
    deps.logAudit(user.id, user.fullName, user.role, "CREATE_WHATSAPP_LISTING", made.property.id, "Property", { complete: made.missing.length === 0 });
  }
  writeDb(db);
  await save(jid, state, []);
  if (refused) await reply(replies.tooMany(lang));
  if (state.items.length) owe(user.id, jid, reply, deps);
}

async function handleText(user: User, jid: string, text: string, hadImage: boolean, lang: Lang, reply: Reply, deps: IntakeDeps, reading: SmartReading | null): Promise<void> {
  const cmd = commandOf(text);
  if (cmd) return command(user, jid, cmd, lang, reply, deps);

  const t = await thread(jid);
  const state = readState(t.missing);
  const db = readDb();
  const read = (s: string) => parseListingText(s, places(db));

  const understood = reading?.ads || [];
  // one property is read from the whole message; several, each from its own words
  const ads: ReadAd[] = understood.length > 1
    ? understood.map(a => mergeSmart(read(a.source), a, places(db)))
    : adsIn(text, piece => isNewAd(read(piece))).map((piece, _i, all) => mergeSmart(read(piece), all.length === 1 ? understood[0] : undefined, places(db)));
  if (ads.every(isNewAd)) return createFrom(user, jid, ads, lang, reply, deps);

  const asked = state.ask && Date.now() - t.updatedAt.getTime() < PENDING_MS ? state.ask : undefined;
  const items = live(db, user.id, state);
  const number = bareNumber(text);
  const { which, rest } = aboutWhich(text);
  const parsed: ReadAd = mergeSmart(read(rest), understood.length === 1 ? understood[0] : undefined, places(db));
  const needs = (p: ParsedListing): AskFor[] => [...(p.propertyType ? [] : ["type" as const]), ...(p.transaction ? [] : ["transaction" as const]), ...(p.price === undefined ? ["price" as const] : [])];
  const askFor = async (words: string, fields: AskFor[], smart: SmartAd | undefined) => {
    state.ask = words;
    state.askSmart = smart;
    state.lang = lang;
    await save(jid, state);
    await reply(replies.ask(lang, fields));
  };

  if (asked) {
    // the answer to what was asked: a word ("للإيجار") or a number (the price)
    const combined = `${asked}\n${number !== undefined && read(asked).price === undefined ? `${langOf(asked) === "ar" ? "السعر" : "price"} ${number}` : text}`;
    const whole = mergeSmart(read(combined), state.askSmart, places(db));
    if (isNewAd(whole)) return createFrom(user, jid, [whole], state.lang, reply, deps);
    if (needs(whole).length < needs(mergeSmart(read(asked), state.askSmart, places(db))).length) return askFor(combined, needs(whole), state.askSmart);
  }

  // a listing of this conversation can still be corrected for a day, live or not (a wrong price must be fixable by sending the right one)
  const openOf = (item: Item | undefined) => {
    const p = item ? own(db, user.id, item.id) : undefined;
    return p && (p.listingStatus === ListingStatus.DRAFT || p.listingStatus === ListingStatus.PUBLISHED) && Date.now() - t.updatedAt.getTime() < DRAFT_OPEN_MS ? p : undefined;
  };
  // "2: ..." names a listing; otherwise the newest one that is still missing something, else the newest
  const target = which !== undefined ? items[which - 1] : [...items].reverse().find(i => { const p = openOf(i); return p && p.listingStatus === ListingStatus.DRAFT && stillMissing(p, i).length > 0; }) ?? items.at(-1);
  const open = openOf(target);

  const update = async (change: Partial<ParsedListing>) => {
    addDetails(db, open!, change, target!, state.lang);
    writeDb(db);
    state.items = items;
    await save(jid, state);
    owe(user.id, jid, reply, deps);
  };

  if (open && open.listingStatus === ListingStatus.DRAFT && number !== undefined) {
    const missing = stillMissing(open, target!);
    if (missing.includes("area") && number >= 15) return update({ areaSqm: number });
    if (missing.includes("bedrooms") && number <= 12) return update({ bedrooms: number });
  }

  // something that reads like another ad but lacks its price, deal or kind: ask, never pour it into the listing before it
  const known = 3 - needs(parsed).length;
  const namesAHome = !!parsed.propertyType && (known >= 2 || !!parsed.placeName || parsed.bedrooms !== undefined || parsed.areaSqm !== undefined);
  const another = which === undefined && (namesAHome || known >= 2) && (!open || rest.length > 40 || (open.listingStatus === ListingStatus.PUBLISHED && !!parsed.propertyType));
  if (another) return askFor(rest, needs(parsed), understood.length === 1 ? understood[0] : undefined);

  if (open && addsDetail(parsed)) return update(parsed);
  if (!hadImage && !open && !asked) return noticeOnce(jid, replies.help(lang), reply);
}

// ---------------------------------------------------------------------------------------------
// The office: running the listings from the chat
// ---------------------------------------------------------------------------------------------
const MAX_LISTED = 15;

async function runOffice(user: User, jid: string, cmd: OfficeCommand, lang: Lang, reply: Reply, deps: IntakeDeps): Promise<void> {
  const t = await thread(jid);
  const state = readState(t.missing);
  state.lang = lang;
  const db = readDb();
  const all = officeListings(db.properties, user.id);
  // only the list is written: it must not count as listing activity, which decides where the next photo goes
  const remember = () => prisma.waThread.update({ where: { jid }, data: { missing: state as object } });
  const show = async () => {
    const rows = all.slice(0, MAX_LISTED);
    state.listed = rows.map(p => p.id);
    await remember();
    await reply(office.list(lang, rows.map(p => ({
      title: titleIn(p, lang), price: p.price, live: p.listingStatus === ListingStatus.PUBLISHED, views: p.views || 0, inquiries: db.leads.filter(l => l.propertyId === p.id).length
    })), all.length - rows.length));
  };
  if (cmd.cmd === "list") return show();

  // a number means a place in the list they were shown; without a list, or out of it, they see it first
  const listed = state.listed || [];
  let which = cmd.which;
  if (which === undefined && listed.length === 1) which = 1;
  const chosen = which === "all" ? all.filter(p => p.listingStatus === ListingStatus.PUBLISHED)
    : which !== undefined ? all.filter(p => p.id === listed[which - 1]) : [];
  if (chosen.length === 0) return show();
  const p = chosen[0];
  const now = new Date().toISOString();
  const audit = (action: string, target: Property, data: unknown = {}) => deps.logAudit(user.id, user.fullName, user.role, action, target.id, "Property", data);

  if (cmd.cmd === "closed") {
    if (p.listingStatus !== ListingStatus.PUBLISHED) return show();
    const rent = p.transactionType === TransactionType.FOR_RENT || p.transactionType === TransactionType.COMMERCIAL_LEASE;
    p.listingStatus = rent ? ListingStatus.RENTED : ListingStatus.SOLD;
    p.statusChangedDate = p.updatedDate = now;
    writeDb(db);
    audit("CLOSE_WHATSAPP_LISTING", p, { status: p.listingStatus });
    return reply(office.closed(lang, titleIn(p, lang), rent, which as number));
  }
  if (cmd.cmd === "price") {
    if (cmd.price !== p.price) p.priceHistory = [...(p.priceHistory || []), { price: cmd.price, date: now.split("T")[0] }];
    p.price = cmd.price;
    p.updatedDate = now;
    writeDb(db);
    audit("PRICE_WHATSAPP_LISTING", p, { price: p.price });
    return reply(office.priced(lang, titleIn(p, lang), p.price));
  }
  // available: confirms what is live, and puts back what was closed by mistake (only if this account may publish)
  if (chosen.some(x => x.listingStatus !== ListingStatus.PUBLISHED) && deps.publishBlock(db, user)) return reply(replies.blocked(lang));
  for (const x of chosen) {
    if (x.listingStatus !== ListingStatus.PUBLISHED) { x.listingStatus = ListingStatus.PUBLISHED; x.statusChangedDate = now; }
    x.lastConfirmedAvailableDate = x.updatedDate = now;
    audit("CONFIRM_WHATSAPP_LISTING", x);
  }
  writeDb(db);
  return reply(office.available(lang, chosen.length));
}

// ---------------------------------------------------------------------------------------------
// Someone looking for a home
// ---------------------------------------------------------------------------------------------
const DAILY_SEARCHES = 20;
const searches = new Map<string, number[]>();

/** Answers with the newest homes that match. Nothing about the person or what they asked is kept. */
async function seek(msg: Incoming, text: string, ad: SmartAd | undefined, reply: Reply, deps: IntakeDeps): Promise<void> {
  const recent = (searches.get(msg.jid) || []).filter(at => Date.now() - at < 864e5);
  if (recent.length >= DAILY_SEARCHES) return;
  searches.set(msg.jid, [...recent, Date.now()]);
  const lang = langOf(text);
  const db = readDb();
  const parsed = mergeSmart(parseListingText(text, places(db)), ad, places(db));
  const wanted = wantedFrom(parsed);
  if (!wanted) return reply(office.askSearch(lang));
  const city = parsed.placeType === "MUNICIPALITY" ? parsed.placeName : undefined;
  const found = findHomes(db.properties, wanted, city);
  await reply(office.homes(lang, found.slice(0, 3).map(p => ({
    title: titleIn(p, lang), price: p.price, area: p.area,
    rent: p.transactionType === TransactionType.FOR_RENT, link: listingShareUrl(deps.site(), p.id, lang === "ar")
  })), found.length, deps.site()));
}

/** A buyer's inquiry, sent on to the advertiser's WhatsApp: only to a chat they themselves opened. Returns whether it was sent. */
export async function forwardLead(userId: string, lead: LeadNote, send: (jid: string, text: string) => Promise<void>): Promise<boolean> {
  const user = readDb().users.find(u => u.id === userId);
  if (!user || !LISTING_ROLES.includes(user.role) || !isActiveAccount(user) || lead.phone.replace(/\D/g, "").length < 8) return false;
  const link = await prisma.waLink.findUnique({ where: { userId } });
  const jids = link ? [link.jid] : [user.whatsapp, user.phone].map(n => normalizePhoneDigits(n || "")).filter(Boolean).map(n => `${n}@s.whatsapp.net`);
  const open = jids.length ? await prisma.waThread.findFirst({ where: { jid: { in: jids } } }) : null;
  if (!open) return false;
  await send(open.jid, office.lead(readState(open.missing).lang, lead));
  return true;
}

async function handle(msg: Incoming, reply: Reply, deps: IntakeDeps): Promise<void> {
  if (Date.now() - msg.at > DRAFT_OPEN_MS) return;
  try { await prisma.waSeen.create({ data: { id: msg.id } }); } catch { return; } // delivered twice

  const smartFor = async (input: Omit<SmartInput, "places">, id: string) => (deps.smart ? deps.smart({ ...input, places: places(readDb()).map(p => p.name) }, id) : null);
  const searching = !!deps.search && !msg.image && (await deps.search());
  // someone looking for a home needs no account
  if (searching && isSearch(msg.text)) return seek(msg, msg.text, undefined, reply, deps);

  const user = await whoSent(msg, reply, deps);
  if (!user) {
    if (!searching || !msg.audio) return;
    const audio = await msg.audio();
    const heard = audio ? await smartFor({ audio }, msg.jid) : null;
    if (heard?.transcript && isSearch(heard.transcript)) await seek(msg, heard.transcript, heard.ads[0], reply, deps);
    return;
  }
  let text = msg.text.trim();
  let lang = text ? langOf(text) : readState((await thread(msg.jid)).missing).lang;
  if (!LISTING_ROLES.includes(user.role)) return noticeOnce(msg.jid, replies.unknown(lang, deps.site()), reply);
  if (!isActiveAccount(user)) return noticeOnce(msg.jid, replies.pending(lang), reply);

  // a record that this account holder has written: only then may an inquiry be sent to them
  await thread(msg.jid);
  if (!msg.image && !msg.audio) {
    const run = officeCommand(text);
    if (run) return runOffice(user, msg.jid, run, lang, reply, deps);
  }
  const smart = (input: Omit<SmartInput, "places">) => smartFor(input, user.id);
  let reading: SmartReading | null = null;
  if (msg.audio) {
    const audio = await msg.audio();
    reading = audio ? await smart({ audio }) : null;
    if (!reading?.transcript) return reply(replies.noVoice(lang));
    text = reading.transcript;
    lang = langOf(text);
    await reply(replies.heard(lang, text));
    // a misheard word must not take a listing down
    if (commandOf(text)?.cmd === "delete") return reply(replies.typeToDelete(lang));
    if (searching && isSearch(text)) return seek(msg, text, reading.ads[0], reply, deps);
    const spoken = officeCommand(text);
    if (spoken && spoken.cmd !== "list") return reply(replies.typeToDelete(lang));
    if (spoken) return runOffice(user, msg.jid, spoken, lang, reply, deps);
  } else if (text.length >= 20 && !commandOf(text)) {
    reading = await smart({ text });
  }

  if (msg.image) {
    const data = await msg.image();
    const url = data ? await deps.savePhoto(data) : null;
    if (url) {
      await takePhoto(user, msg.jid, url, text, reading);
      owe(user.id, msg.jid, reply, deps);
    }
  }
  if (text) await handleText(user, msg.jid, text, !!msg.image, lang, reply, deps, reading);
}

export function handleIncoming(msg: Incoming, reply: Reply, deps: IntakeDeps): Promise<void> {
  return inTurn(msg.jid, () => handle(msg, reply, deps));
}

/** Old message ids and dead codes are thrown away. */
export async function pruneIntake(): Promise<void> {
  await prisma.waSeen.deleteMany({ where: { at: { lt: new Date(Date.now() - 3 * DRAFT_OPEN_MS) } } });
  await prisma.waCode.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}

// ---------------------------------------------------------------------------------------------
// The screens: an account holder's own link, and the platform admin's connection
// ---------------------------------------------------------------------------------------------
export interface BotControl {
  status(): Promise<{ enabled: boolean; autoPublish: boolean; smart: boolean; smartAvailable: boolean; state: "off" | "connecting" | "qr" | "connected"; number: string | null; qr: string | null; lastError: string | null; search: boolean }>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  setAutoPublish(on: boolean): Promise<void>;
  /** returns why it could not be switched on, or null */
  setSmart(on: boolean): Promise<string | null>;
  setSearch(on: boolean): Promise<void>;
}
interface RouteDeps {
  auth: express.RequestHandler;
  actor(req: express.Request): { id: string; name: string; role: string };
  logAudit: IntakeDeps["logAudit"];
  bot: BotControl;
}

export function registerWhatsAppRoutes(app: express.Express, deps: RouteDeps): void {
  const guard = (fn: (req: express.Request, res: express.Response) => Promise<unknown>) => async (req: express.Request, res: express.Response) => {
    try { await fn(req, res); } catch (err) {
      console.error(`WhatsApp ${req.method} ${req.path} failed:`, err);
      if (!res.headersSent) res.status(500).json({ error: "WhatsApp intake is not ready. Apply the latest database migration." });
    }
  };
  const holder = (req: express.Request, res: express.Response): User | null => {
    const user = readDb().users.find(u => u.id === (req as express.Request & { user?: { id: string } }).user?.id);
    if (!user || !LISTING_ROLES.includes(user.role)) { res.status(403).json({ error: "Your account type cannot add listings." }); return null; }
    return user;
  };

  app.get("/api/me/whatsapp", deps.auth, guard(async (req, res) => {
    const user = holder(req, res);
    if (!user) return;
    const s = await deps.bot.status();
    const link = await prisma.waLink.findUnique({ where: { userId: user.id } });
    const phone = user.whatsapp || user.phone || "";
    const byPhone = accountForPhone(readDb().users, phone);
    res.json({
      botNumber: s.enabled ? s.number : null,
      autoPublish: s.autoPublish,
      voice: s.smart,
      linkedPhone: link ? link.phone || "" : null,
      /** the registered number is recognised on its own (not when two accounts share it) */
      recognisedPhone: byPhone !== "none" && byPhone !== "many" && byPhone.id === user.id ? phone : null
    });
  }));

  app.post("/api/me/whatsapp/code", deps.auth, guard(async (req, res) => {
    const user = holder(req, res);
    if (!user) return;
    const s = await deps.bot.status();
    if (!s.enabled || !s.number) return res.status(409).json({ error: "The WhatsApp number is not connected yet." });
    await prisma.waCode.deleteMany({ where: { userId: user.id } });
    const code = String(crypto.randomInt(100000, 1000000));
    await prisma.waCode.create({ data: { code, userId: user.id, expiresAt: new Date(Date.now() + 30 * 60_000) } });
    res.json({ code, link: `https://wa.me/${s.number}?text=${encodeURIComponent(`NEROU ${code}`)}` });
  }));

  app.delete("/api/me/whatsapp", deps.auth, guard(async (req, res) => {
    const user = holder(req, res);
    if (!user) return;
    await prisma.waLink.deleteMany({ where: { userId: user.id } });
    res.json({ success: true });
  }));

  // under /api/admin: the platform-admin gate already applies
  const adminOnly = (req: express.Request, res: express.Response) => {
    const role = (req as express.Request & { user?: { role: string } }).user?.role;
    if (role === UserRole.PLATFORM_ADMIN || role === UserRole.SUPER_ADMIN) return true;
    res.status(403).json({ error: "Forbidden: insufficient permissions." });
    return false;
  };
  const adminStatus = async () => ({
    ...(await deps.bot.status()),
    linked: await prisma.waLink.count(),
    listings: readDb().properties.filter(p => p.id.startsWith(ID_PREFIX)).length
  });
  app.get("/api/admin/whatsapp", deps.auth, guard(async (req, res) => { if (adminOnly(req, res)) res.json(await adminStatus()); }));
  for (const action of ["connect", "disconnect", "settings"] as const) {
    app.post(`/api/admin/whatsapp/${action}`, deps.auth, guard(async (req, res) => {
      if (!adminOnly(req, res)) return;
      if (action === "connect") await deps.bot.connect();
      else if (action === "disconnect") await deps.bot.disconnect();
      else {
        // only what was sent changes
        if (typeof req.body?.autoPublish === "boolean") await deps.bot.setAutoPublish(req.body.autoPublish);
        if (typeof req.body?.search === "boolean") await deps.bot.setSearch(req.body.search);
        if (typeof req.body?.smart === "boolean") {
          const why = await deps.bot.setSmart(req.body.smart);
          if (why) return res.status(400).json({ error: why });
        }
      }
      const a = deps.actor(req);
      deps.logAudit(a.id, a.name, a.role, `WHATSAPP_${action.toUpperCase()}`, "whatsapp", "Setting", action === "settings" ? { autoPublish: req.body?.autoPublish, smart: req.body?.smart, search: req.body?.search } : {});
      res.json(await adminStatus());
    }));
  }
}
