-- Smart reading of ads and voice notes by WhatsApp: off until an admin switches it on.
ALTER TABLE "wa_bot" ADD COLUMN IF NOT EXISTS "smart" BOOLEAN NOT NULL DEFAULT false;
