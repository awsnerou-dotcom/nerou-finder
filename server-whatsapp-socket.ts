// The connection of the platform's WhatsApp number, with the open-source Baileys library (it links as a "linked device", like WhatsApp
// Web: the admin scans a code once). This is not an official Meta interface, so the bot keeps to answering people who wrote first.
// The session keys are in the database (wa_auth), so a new deploy does not need a new scan. One server process at a time holds the
// connection (a lease on the wa_bot row). WHATSAPP_BOT=off switches the whole thing off.
import crypto from "crypto";
import type { WASocket, WAMessage, AuthenticationCreds, SignalDataTypeMap } from "baileys";
import { prisma } from "./server-db.js";
import { forwardLead, handleIncoming, pruneIntake, type BotControl, type IntakeDeps } from "./server-whatsapp.js";
import type { LeadNote } from "./src/lib/whatsappOffice.js";
import { createSmartReader } from "./server-whatsapp-ai.js";

const BOT = "main";
const AGENT_NAME = "Nerou Finder Agent";
const LEASE_MS = 60_000;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_VOICE_BYTES = 5 * 1024 * 1024;
const MAX_VOICE_SECONDS = 180;

interface SocketDeps {
  intake: Omit<IntakeDeps, "autoPublish" | "quietMs" | "smart">;
  /** tells the platform admins that the number needs attention */
  alert(message: string): void;
}

const quietLogger = (): any => ({
  level: "silent", child: () => quietLogger(),
  trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}
});

const botRow = () => prisma.waBot.upsert({ where: { id: BOT }, create: { id: BOT }, update: {} });
const setBot = (data: { enabled?: boolean; autoPublish?: boolean; smart?: boolean; number?: string | null }) =>
  prisma.waBot.upsert({ where: { id: BOT }, create: { id: BOT, ...data }, update: { ...data, updatedAt: new Date() } });

/** The session store Baileys needs, kept in wa_auth. */
async function databaseAuth(baileys: typeof import("baileys")) {
  const { BufferJSON, initAuthCreds, proto } = baileys;
  const read = async (key: string) => {
    const row = await prisma.waAuth.findUnique({ where: { key } });
    return row ? JSON.parse(row.value, BufferJSON.reviver) : null;
  };
  const write = (key: string, value: unknown) => {
    const text = JSON.stringify(value, BufferJSON.replacer);
    return prisma.waAuth.upsert({ where: { key }, create: { key, value: text }, update: { value: text } });
  };
  const creds: AuthenticationCreds = (await read("creds")) || initAuthCreds();
  return {
    creds,
    saveCreds: async () => { await write("creds", creds); },
    keys: {
      async get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
        const rows = await prisma.waAuth.findMany({ where: { key: { in: ids.map(id => `${type}:${id}`) } } });
        const out: Record<string, SignalDataTypeMap[T]> = {};
        for (const row of rows) {
          let value = JSON.parse(row.value, BufferJSON.reviver);
          if (type === "app-state-sync-key" && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
          out[row.key.slice(type.length + 1)] = value;
        }
        return out;
      },
      async set(data: Record<string, Record<string, unknown>>) {
        for (const [type, values] of Object.entries(data)) {
          for (const [id, value] of Object.entries(values || {})) {
            if (value) await write(`${type}:${id}`, value);
            else await prisma.waAuth.deleteMany({ where: { key: `${type}:${id}` } });
          }
        }
      }
    }
  };
}

const digitsOf = (jid: string | undefined | null) => (jid && jid.endsWith("@s.whatsapp.net") ? jid.split("@")[0].split(":")[0] : "");

/** at most this many inquiries a day are sent on to one advertiser, so a flood on the website does not become a flood on their phone */
const DAILY_LEADS = 20;

export function createWhatsAppBot(deps: SocketDeps): BotControl & { start(): Promise<void>; stop(): Promise<void>; forwardLead(userId: string, lead: LeadNote): Promise<void> } {
  const leadsSent = new Map<string, number[]>();
  const me = crypto.randomUUID();
  let sock: WASocket | null = null;
  let state: "off" | "connecting" | "qr" | "connected" = "off";
  let qr: string | null = null;
  let lastError: string | null = null;
  let attempts = 0;
  let retry: NodeJS.Timeout | undefined;
  let heartbeat: NodeJS.Timeout | undefined;
  let prune: NodeJS.Timeout | undefined;

  const killed = () => process.env.WHATSAPP_BOT === "off";
  const reader = createSmartReader();

  async function lease(): Promise<boolean> {
    await botRow();
    const won = await prisma.waBot.updateMany({
      where: { id: BOT, OR: [{ lockedBy: null }, { lockedBy: me }, { lockedUntil: { lt: new Date() } }] },
      data: { lockedBy: me, lockedUntil: new Date(Date.now() + LEASE_MS) }
    });
    return won.count === 1;
  }
  const release = () => prisma.waBot.updateMany({ where: { id: BOT, lockedBy: me }, data: { lockedBy: null, lockedUntil: null } });

  function close(): void {
    clearTimeout(retry);
    clearInterval(heartbeat);
    const old = sock;
    sock = null;
    state = "off";
    qr = null;
    try { old?.end(undefined); } catch { /* already closed */ }
  }
  const later = (ms: number) => { clearTimeout(retry); retry = setTimeout(() => { void open(); }, ms); retry.unref?.(); };

  async function read(baileys: typeof import("baileys"), socket: WASocket, m: WAMessage): Promise<void> {
    const from = m.key.remoteJid || "";
    // private chats only: never groups, statuses or channels
    if (m.key.fromMe || !m.key.id || !(from.endsWith("@s.whatsapp.net") || from.endsWith("@lid"))) return;
    const content = baileys.normalizeMessageContent(m.message);
    if (!content) return;
    const doc = content.documentMessage?.mimetype?.startsWith("image/") ? content.documentMessage : null;
    const media = content.imageMessage || doc;
    const text = content.conversation || content.extendedTextMessage?.text || content.imageMessage?.caption || doc?.caption || "";
    const voice = content.audioMessage;
    if (!text && !media && !voice) return;
    const phone = digitsOf(from) || digitsOf(m.key.remoteJidAlt);
    const image = media && Number(media.fileLength || 0) <= MAX_PHOTO_BYTES
      ? async () => {
        try {
          return await baileys.downloadMediaMessage(m, "buffer", {}, { logger: quietLogger(), reuploadRequest: socket.updateMediaMessage });
        } catch (err) { console.error("WhatsApp photo download failed:", err); return null; }
      }
      : undefined;
    const audio = voice
      ? async () => {
        // too long or too big to be an ad read aloud: answered like one that could not be heard
        if (Number(voice.fileLength || 0) > MAX_VOICE_BYTES || Number(voice.seconds || 0) > MAX_VOICE_SECONDS) return null;
        try {
          const data = await baileys.downloadMediaMessage(m, "buffer", {}, { logger: quietLogger(), reuploadRequest: socket.updateMediaMessage });
          return { data, mime: (voice.mimetype || "audio/ogg").split(";")[0] };
        } catch (err) { console.error("WhatsApp voice note download failed:", err); return null; }
      }
      : undefined;
    await handleIncoming(
      { id: m.key.id, jid: phone ? `${phone}@s.whatsapp.net` : from, phone, text, image, audio, at: Number(m.messageTimestamp || 0) * 1000 || Date.now() },
      async reply => {
        // a short pause, as a person typing would
        await new Promise(r => setTimeout(r, 1000 + Math.random() * 1500));
        await (sock || socket).sendMessage(from, { text: reply });
      },
      {
        ...deps.intake, quietMs: 12_000,
        autoPublish: async () => (await botRow()).autoPublish,
        smart: async (input, senderId) => ((await botRow()).smart ? reader.read(input, senderId) : null)
      }
    );
  }

  async function open(): Promise<void> {
    if (sock || killed()) return;
    try {
      if (!(await botRow()).enabled) return;
      if (!(await lease())) { state = "off"; later(30_000); return; }
      state = "connecting";
      const baileys = await import("baileys");
      const auth = await databaseAuth(baileys);
      let version: [number, number, number] | undefined;
      try { version = (await baileys.fetchLatestWaWebVersion()).version; } catch { /* the library's own version is used */ }
      const socket = baileys.makeWASocket({
        ...(version ? { version } : {}),
        auth: { creds: auth.creds, keys: baileys.makeCacheableSignalKeyStore(auth.keys as never, quietLogger()) },
        logger: quietLogger(),
        browser: baileys.Browsers.appropriate("Nerou Finder"),
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false
      });
      sock = socket;
      clearInterval(heartbeat);
      heartbeat = setInterval(() => {
        void (async () => {
          const still = (await lease()) && (await botRow()).enabled;
          if (!still && sock === socket) { close(); later(30_000); }
        })().catch(err => console.error("WhatsApp heartbeat failed:", err));
      }, 20_000);
      heartbeat.unref?.();

      socket.ev.on("creds.update", () => { if (sock === socket) void auth.saveCreds().catch(err => console.error("WhatsApp session not saved:", err)); });
      socket.ev.on("messages.upsert", ({ messages }) => {
        for (const m of messages) void read(baileys, socket, m).catch(err => console.error("WhatsApp message not read:", err));
      });
      socket.ev.on("connection.update", update => {
        void (async () => {
          if (sock !== socket) return;
          if (update.qr) {
            const { toDataURL } = (await import("qrcode")).default;
            qr = await toDataURL(update.qr, { margin: 1, width: 280 });
            state = "qr";
          }
          if (update.connection === "open") {
            state = "connected"; qr = null; lastError = null; attempts = 0;
            await setBot({ number: socket.user?.id.split("@")[0].split(":")[0] || null });
            // the name people see on the agent's messages. After a first link, what WhatsApp needs for the change takes a moment to
            // arrive; a WhatsApp Business name is set in the app, not from here
            setTimeout(() => {
              if (sock !== socket || socket.user?.name === AGENT_NAME) return;
              void socket.updateProfileName(AGENT_NAME).catch(err => console.error("WhatsApp name not set:", err));
            }, 30_000).unref?.();
          }
          if (update.connection === "close") {
            const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
            const paired = !!auth.creds.me;
            close();
            if (code === baileys.DisconnectReason.loggedOut) {
              await prisma.waAuth.deleteMany({});
              await setBot({ enabled: false, number: null });
              lastError = "The number was unlinked from the phone. Connect it again.";
              deps.alert(lastError);
            } else if (code === baileys.DisconnectReason.restartRequired) {
              later(0); // the normal step right after the code is scanned
            } else if (!paired && ++attempts > 2) {
              await setBot({ enabled: false });
              lastError = "Nobody scanned the code. Press connect to show a new one.";
            } else {
              lastError = `Connection closed${code ? ` (${code})` : ""}; reconnecting.`;
              const wait = code === baileys.DisconnectReason.connectionReplaced ? 5 * 60_000 : Math.min(5000 * 2 ** attempts++, 5 * 60_000);
              later(wait);
            }
          }
        })().catch(err => console.error("WhatsApp connection update failed:", err));
      });
    } catch (err) {
      console.error("WhatsApp could not start:", err);
      lastError = "Could not start the connection; trying again.";
      close();
      later(Math.min(5000 * 2 ** attempts++, 5 * 60_000));
    }
  }

  return {
    async start() {
      if (killed()) return;
      clearInterval(prune);
      prune = setInterval(() => { void pruneIntake().catch(() => {}); }, 6 * 3600_000);
      prune.unref?.();
      await open();
    },
    async stop() {
      clearInterval(prune);
      close();
      await release().catch(() => {});
    },
    async status() {
      const row = await botRow();
      return { enabled: row.enabled && !killed(), autoPublish: row.autoPublish, smart: row.smart && reader.available(), smartAvailable: reader.available(), state: killed() ? "off" as const : state, number: row.number, qr, lastError };
    },
    async connect() {
      if (killed()) return;
      await setBot({ enabled: true });
      attempts = 0; lastError = null;
      close();
      // a half-made pairing would only fail again
      const row = await prisma.waAuth.findUnique({ where: { key: "creds" } });
      if (row && !JSON.parse(row.value).me) await prisma.waAuth.deleteMany({});
      await open();
    },
    async disconnect() {
      await setBot({ enabled: false, number: null });
      try { await sock?.logout(); } catch { /* not connected */ }
      close();
      await prisma.waAuth.deleteMany({});
      await release();
      lastError = null;
    },
    async setAutoPublish(on) { await setBot({ autoPublish: on }); },
    /** best effort: the inquiry is already saved and e-mailed, so nothing here may fail the request */
    async forwardLead(userId, lead) {
      try {
        const socket = sock;
        if (!socket || state !== "connected") return;
        const recent = (leadsSent.get(userId) || []).filter(at => Date.now() - at < 864e5);
        if (recent.length >= DAILY_LEADS) return;
        if (await forwardLead(userId, lead, async (jid, text) => { await socket.sendMessage(jid, { text }); })) leadsSent.set(userId, [...recent, Date.now()]);
      } catch (err) { console.error("WhatsApp inquiry not sent:", err); }
    },
    async setSmart(on) {
      const why = on ? await reader.problem() : null;
      if (!why) await setBot({ smart: on });
      return why;
    }
  };
}
