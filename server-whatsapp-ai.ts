// The call to the language model (Google Gemini, the key the platform already uses). It is used only when an admin switched it on,
// gets the ad's text with phone numbers, e-mails and links taken out (or the voice note itself), and never the photos or who sent it.
// Any trouble (no key, limit reached, slow, odd answer) returns null and the plain rules carry on alone.
import { GoogleGenAI, Type } from "@google/genai";
import { AMENITY_NAMES } from "./src/lib/amenities.js";
import { stripContact } from "./src/lib/listingFromText.js";
import { SMART_TYPES, checkSmart, smartInstruction, type SmartReading } from "./src/lib/smartAd.js";

export interface SmartInput { text?: string; audio?: { data: Buffer; mime: string }; places: string[] }
/** the light models: fast, they hear voice notes, and the free allowance is the largest */
const MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const DEADLINE_MS = 30_000;
/** reads per sender per day, so one account cannot use up the allowance */
const DAILY_READS = 60;

const text = { type: Type.STRING };
// "nullable and required": the light models skip optional fields, so each one must be answered, with null when it was not said
const number = { type: Type.NUMBER, nullable: true };
const whole = { type: Type.INTEGER, nullable: true };
const choice = (values: readonly string[]) => ({ type: Type.STRING, enum: [...values], nullable: true });
const SCHEMA = {
  type: Type.OBJECT,
  properties: {
    transcript: text,
    ads: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          source: text, transaction: choice(["FOR_RENT", "FOR_SALE"]), propertyType: choice(SMART_TYPES), price: number,
          rentPeriod: choice(["MONTHLY", "YEARLY"]), areaSqm: number, bedrooms: whole, bathrooms: whole,
          furnishing: choice(["FULLY_FURNISHED", "SEMI_FURNISHED", "UNFURNISHED"]), place: { type: Type.STRING, nullable: true },
          amenities: { type: Type.ARRAY, items: { type: Type.STRING, enum: [...AMENITY_NAMES] } }, descriptionEn: text, descriptionAr: text
        },
        required: ["source", "transaction", "propertyType", "price", "rentPeriod", "areaSqm", "bedrooms", "bathrooms", "furnishing", "place", "amenities", "descriptionEn", "descriptionAr"]
      }
    }
  },
  required: ["ads"]
};

export function createSmartReader(env: NodeJS.ProcessEnv = process.env) {
  let client: GoogleGenAI | null = null;
  const used = new Map<string, { day: string; count: number }>();
  const key = () => (env.GEMINI_API_KEY && env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY" ? env.GEMINI_API_KEY : "");

  /** Throws with the service's own reason when no model answers. */
  async function ask(input: SmartInput): Promise<SmartReading | null> {
    client ??= new GoogleGenAI({ apiKey: key() });
    const sent = input.audio ? undefined : stripContact(input.text || "").text.slice(0, 4000);
    const parts = input.audio ? [{ inlineData: { mimeType: input.audio.mime, data: input.audio.data.toString("base64") } }] : [{ text: sent! }];
    let failure: unknown;
    for (const model of env.WHATSAPP_AI_MODEL ? [env.WHATSAPP_AI_MODEL] : MODELS) {
      try {
        const response = await client.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: {
            systemInstruction: smartInstruction(input.places, !!input.audio),
            responseMimeType: "application/json", responseSchema: SCHEMA, maxOutputTokens: 6000,
            abortSignal: AbortSignal.timeout(DEADLINE_MS)
          }
        });
        return checkSmart(JSON.parse(String(response.text || "")), sent);
      } catch (err) { failure = err; }
    }
    throw failure;
  }

  return {
    available: () => !!key(),
    async read(input: SmartInput, senderId: string): Promise<SmartReading | null> {
      if (!key()) return null;
      const day = new Date().toISOString().slice(0, 10);
      const u = used.get(senderId);
      const count = u?.day === day ? u.count : 0;
      if (count >= DAILY_READS) return null;
      used.set(senderId, { day, count: count + 1 });
      try { return await ask(input); } catch (err) {
        console.error("WhatsApp smart reading failed:", err instanceof Error ? err.message : err);
        return null;
      }
    },
    /** Reads a made-up ad, so switching it on says at once whether it works. Returns why not, or null. */
    async problem(): Promise<string | null> {
      if (!key()) return "نيرو فايندر إيجنت غير مهيأ في الخادم بعد. Nerou Finder Agent is not set up on the server yet.";
      try {
        const result = await ask({ text: "Apartment for rent in Lusail, 2 bedrooms, QAR 8000 per month", places: ["Lusail"] });
        return result?.ads[0]?.price === 8000 ? null : "نيرو فايندر إيجنت ردّ بغير المتوقع. Nerou Finder Agent answered, but not as expected.";
      } catch (err) {
        // the provider's own words stay in the server log
        console.error("Nerou Finder Agent check failed:", err instanceof Error ? err.message : err);
        return "تعذّر الوصول إلى نيرو فايندر إيجنت. Nerou Finder Agent could not be reached.";
      }
    }
  };
}
export type SmartReader = ReturnType<typeof createSmartReader>;
