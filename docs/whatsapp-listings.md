# Listings by WhatsApp

Agents and companies send (or forward) their ads to one number of the platform; the ads become listings in their accounts.

## Turning it on
1. Use a phone number kept only for this, with WhatsApp installed.
2. Admin, Trust & Safety, **WhatsApp Listings**: press *Connect a number* and scan the code from that phone (WhatsApp, Settings, Linked devices).
3. Nothing else: no Meta business account, no key, no fee. Keep the phone online from time to time (WhatsApp unlinks devices after long absence).

**Risk, plainly:** this uses the open-source Baileys library, which connects like WhatsApp Web. It is not an official interface and WhatsApp can block a number used this way. The bot lowers the risk by never writing first and answering once per burst, but does not remove it. If the number is blocked, nothing on the site is affected; listings already made stay.

## How a sender is recognised
Their registered phone or WhatsApp number (when exactly one account has it), or a one-time code from the card in their account ("Just send your ad on WhatsApp"). Strangers who seem to send an ad get one reply a day; other messages get none. Groups, statuses and channels are ignored.

## What they can send
- An ad in Arabic or English, then its photos (or photos first). Several ads, in one message or one after another.
- Needed for a listing to be complete: rent or sale, kind of home, price, area (place), size, bedrooms, one photo. The bot asks only for what is missing; a word or a number answers it. `2: 120 sqm` is about the second ad.
- What is read into fields: deal, kind, price, size, bedrooms, bathrooms, furnishing, place, and the features named (pool, gym, parking and so on, `src/lib/amenities.ts`; "no pool" and a gym "nearby" add nothing). The sender's text stays as written; the other language gets a summary of those facts and features, not a translation of the whole text.
- Commands: `نشر` / publish, `إلغاء` / cancel (takes a live one down, a second time deletes it), `أضف` / add (put waiting photos on the previous ad), `مساعدة` / help.

Complete ads are published automatically (admin switch, on by default). The same rules as the site apply: an independent agent without an approved authorization letter keeps drafts.

## Smart understanding (admin switch, off by default)
With it on, voice notes (up to 3 minutes) become listings, messy or dialect ads are understood, and both descriptions are written in full. The reading is checked before use (`src/lib/smartAd.ts`): a price or size must have been said, rent or sale hinted at, and sentences adding a figure or naming money are dropped. It sends the ad text without phone numbers, e-mails or links, or the voice note, to Google Gemini (`GEMINI_API_KEY`; model `WHATSAPP_AI_MODEL`, default Flash-Lite). On the free allowance Google may use what is sent to improve its products; on a billed key it does not. If the model fails, the plain rules carry on.

Every listing that goes live is followed by a bilingual post the sender can forward; its link counts the visits.

## Running listings from the chat
`عقاراتي` / my listings shows what is live, with views and inquiries. Then, by its number in that list: `تأجرت 1` / `انباعت 1` (rented or sold, by the listing's deal), `سعر 1 7500`, `متاح 1` or `متاح الكل` (confirms availability, and undoes a wrong "rented" within a week). Without a list, or a number out of it, the list is shown and nothing changes.

A new inquiry from the website is also sent to the advertiser's chat (only to someone who has written to the number; at most 20 a day; links and other contact details in the visitor's text are removed). When a listing goes live, the advertiser is told how many visitors have an alert waiting for one like it.

## People looking for a home (admin switch, off by default)
A message that starts like a search ("أبحث عن...", "looking for...") is answered with the newest three matching listings, for anyone, account or not. Nothing about them is stored; 20 searches a day each. With smart understanding on, a voice note works too.

## Operating
- `WHATSAPP_BOT=off` in Render's environment switches it off.
- The session keys are in `wa_auth`; a deploy does not need a new scan. One process holds the connection (lease in `wa_bot`).
- If the phone unlinks the number, the admins get an e-mail.
- Message text is not stored; only the listing, the link between number and account, and message ids for three days.
- Rollback: `prisma/rollbacks/20261227090000_add_whatsapp_intake.down.sql`, then delete the row from `_prisma_migrations`.

Code: `server-whatsapp.ts` (conversation), `server-whatsapp-socket.ts` (connection), `src/lib/whatsappListing.ts` (reading and replies). Tests: `tests/unit/whatsappListing.test.ts`, `tests/integration/whatsapp-intake.test.ts`.
