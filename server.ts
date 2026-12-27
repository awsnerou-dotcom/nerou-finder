/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from "express";
import path from "path";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import multer from "multer";
import fs from "fs";
import sharp from "sharp";
import { Resend } from "resend";
import { readDb, writeDb, DatabaseState, initDb, prisma, getLastSyncError, flushPendingWrites } from "./server-db.js";
import {
  UserRole,
  VerificationStatus,
  ListingStatus,
  LeadStatus,
  TransactionType,
  PropertyType,
  Lead,
  Property,
  Project,
  RepresentationRequest,
  AdCampaign,
  AuditLog,
  SupportReport,
  SubscriptionPlan,
  LegalDocument,
  HelpArticle,
  Deal,
  Task,
  Prospect,
  ProspectContract,
  ProspectActivity,
  ProspectStage,
  ShowcaseEntry,
  RenewalStatus,
  ViewingRequest,
  SupportTicket,
  JobListing,
  PressRelease,
  PartnershipRequest,
  DocumentType,
  DocumentStatus,
  VerificationDocument,
  VerificationContext,
  REQUIRED_DOCUMENTS_BY_CONTEXT,
  getRequiredDocumentTypes,
  AdCharge,
  AdChargeType,
  AD_CHARGE_PRICES,
  DEFAULT_MONTHLY_BOOST_CAPS,
  DEFAULT_BOOST_CAP_FALLBACK,
  JobApplication,
  Invitation,
  FeedSource,
  Organization,
  OrganizationType,
  AgentType,
  ApplicationStatus,
  getEffectiveAgentType,
  getVerifiedBadgeLabel,
  getAvailabilityStaleDays,
  AVAILABILITY_CONFIRM_DUE_DAYS,
  AVAILABILITY_UNCONFIRMED_DAYS,
  AVAILABILITY_AUTO_PAUSE_DAYS,
  REFERRALS_PER_BOOST_CREDIT,
  DOCUMENT_DECLARATION
} from "./src/types.js";
import { AREA_GUIDES, getAreaGuideBySlug } from "./src/data/areaGuides.js";
import { SPA_PATHS, normalizePath } from "./src/routes.js";
import { GUIDES, GUIDES_PATH, guidePath, guideText, guideTitleTag, hubText, parseGuidePath } from "./src/lib/guides.js";
import { guideBodyHtml, guideJsonLd, hubBodyHtml, hubJsonLd } from "./src/lib/guidesHtml.js";
import { changedPaths, inBatches, isPublicOrigin, parseStamps, urlsFor } from "./src/lib/indexNow.js";
import type { Stamps } from "./src/lib/indexNow.js";
import { TRIAL_DAYS, dueSubscriptionReminder, isTrialPlan } from "./src/lib/onboarding.js";
import type { SentReminders } from "./src/lib/onboarding.js";
import {
  accountVerifiedEmail,
  adminDocumentsReadyEmail,
  adminNewApplicationEmail,
  applicationStatusEmail,
  reminderEmail,
  subscriptionActivatedEmail,
  subscriptionReminderEmail,
  verificationChangedEmail,
  welcomeEmail
} from "./src/lib/onboardingEmails.js";
import type { ApplicantKind, EmailParts } from "./src/lib/onboardingEmails.js";
import { ChatMemoryStore, answerInstantly } from "./src/lib/instantSearch.js";
import { buildTwin, validateTwinRequest } from "./src/lib/twinListing.js";
import type { PlaceRef } from "./src/lib/listingFromText.js";
import { getVideoEmbedUrl } from "./src/lib/video.js";
import { firstUsableNumber } from "./src/lib/phone.js";
import {
  computeCommission,
  monthlySummary,
  toCsv,
  qatarDate,
  isQuietHourInQatar,
  isClosedStatus,
  leadsDueForReminder,
  viewingsDueForReminder,
  viewingReminderKey,
  DueLead,
  ReminderReason,
  ClientInput,
  validateClientInput,
  phoneKey,
  LEAD_SOURCE_TEXT,
  isAnonymousClickLead,
  tasksDueForReminder,
  renewalsDueForReminder,
  taskReminderTime,
  qatarDueAt,
  qatarTime,
  snoozeTarget,
  TaskDue,
  RenewalDue,
  SnoozeKind
} from "./src/lib/crm.js";
import {
  PROSPECT_STAGES,
  STAGE_TEXT,
  validateProspectInput,
  findDuplicateProspect,
  isOpenProspect,
  prospectsDueForReminder,
  prospectStats,
  ProspectDue,
  ProspectInput
} from "./src/lib/prospects.js";
import { withDescendants } from "./src/lib/locations.js";
import { validateContractInput, contractStats, MAX_CONTRACTS_PER_CLIENT } from "./src/lib/contracts.js";
import { validateShowcaseInput, sortShowcase } from "./src/lib/showcase.js";
import { validatePlanRequest, describePlanRequest } from "./src/lib/planRequest.js";
import { compareWithMarket, dealOf } from "./src/lib/marketComparison.js";
import { sanitizeNearbyPlaces } from "./src/lib/propertyNearby.js";
import { priceDrop, listedDaysAgo } from "./src/lib/propertySearch.js";
import { cleanTourUrl } from "./src/lib/virtualTour.js";
import { computeMarketPositions, isBelowMarket } from "./src/lib/marketPosition.js";
import { estimateValue, validateValuationInput } from "./src/lib/valuation.js";
import { publicAgentPerformance } from "./src/lib/agentPerformance.js";
import { isAgentVerified } from "./src/lib/agentVerification.js";
import { buildPublicProfile, isPublicAgent, isPublicOrg, agentSlug, orgSlug, profileSummary } from "./src/lib/publicProfile.js";
import { bumpDay, profilePath } from "./src/lib/profiles.js";
import type { ProfileKind } from "./src/lib/profiles.js";
import { buildShareStats } from "./src/lib/shareStats.js";
import { checkPrice, validatePriceCheckInput } from "./src/lib/priceCheck.js";
import { lookup as dnsLookup } from "node:dns/promises";
import { fetchPublic, UnsafeUrlError } from "./src/lib/safeFetch.js";
import type { Lookup } from "./src/lib/safeFetch.js";
import { readImportContent, IMPORT_MAX_BYTES, IMPORT_MAX_IMAGES } from "./src/lib/listingImport.js";
import { hasExpired, isCalendarDate } from "./src/lib/documentExpiry.js";
import { DOC_NAMES } from "./src/lib/applicationsDesk.js";
import { knowsFurnishing, repairFurnishing, syncFurnishing } from "./src/lib/furnishing.js";
import { priceBadgeSvg, profileBadgeSvg } from "./src/lib/badges.js";
import { buildWeeklyReport, weeklyReportDue, weeklyReportHtml } from "./src/lib/weeklyReport.js";
import { ISSUE_TEXT } from "./src/lib/dataGuard.js";
import { fetchSearchRows, parseServiceAccount, summarise } from "./src/lib/searchConsole.js";
import type { SearchSummary } from "./src/lib/searchConsole.js";
import { cacheControlFor } from "./src/lib/staticHeaders.js";
import { addAlert, cleanCriteria, cleanPushSubscription, confirmAlert, matchesWanted, removeAlert, sweepStore, validEmail, wantedConfirmEmail, wantedMatchEmail, wantedPushPayload } from "./src/lib/wantedAlerts.js";
import type { PushSub } from "./src/lib/wantedAlerts.js";
import type { WantedStore } from "./src/lib/wantedAlerts.js";
import { analyseDemand } from "./src/lib/queryGaps.js";
import type { Demand } from "./src/lib/queryGaps.js";
import { engineStatus, ensureJobRows, flagOn, loadFlags, runDueJobs, runJob, setEngineHooks, setFlag } from "./server-seo-engine.js";
import { JOBS, engineKilled, isAvailableFlag, isKnownFlag } from "./src/lib/seoEngine.js";
import { cleanTouch } from "./src/lib/attribution.js";
import { loadPageBlocks, pageHidden, pageRetired } from "./server-seo-pipeline.js";
import { parentSpec } from "./src/lib/seoPages.js";
import { listingFace, realPhoto } from "./src/lib/stockPhotos.js";
import { registerSeoAdminRoutes } from "./server-seo-admin.js";
import { registerWhatsAppRoutes } from "./server-whatsapp.js";
import { createWhatsAppBot } from "./server-whatsapp-socket.js";
import type { ImportedListing } from "./src/lib/listingImport.js";
import { buildPriceReports, findReport, parseReportPath, reportLabel, reportPath, reportText, qar, roundedFigure, COUNTRY_SLUG } from "./src/lib/priceReports.js";
import type { PriceReport } from "./src/lib/priceReports.js";
import { cleanPin, hasExactPin, inBounds, parseBounds, PLACEHOLDER_PIN } from "./src/lib/mapPin.js";
import { publicPlan } from "./src/data/plans.js";
import {
  Lang as SeoLang,
  Landing,
  stripLang,
  withLang,
  slugify,
  areaSlug as canonicalAreaSlug,
  parseLandingPath,
  landingPath,
  buildLandingPages,
  setDemandSpecs,
  landingText,
  landingLabel,
  relatedLandings,
  areaNameFor,
  isPublishedListing,
  listingMetaAr,
  listingTitle,
  listingCrumbs,
  SITE_NAME_AR
} from "./src/lib/seo.js";
import type { LandingSpec } from "./src/lib/seo.js";
import {
  applyHead,
  applyRootContent,
  addAlternates,
  absoluteUrl,
  landingBodyHtml,
  landingJsonLd,
  homeBodyHtml,
  simpleBodyHtml,
  propertyBodyHtml,
  areaBodyHtml,
  breadcrumbJsonLd,
  profileBodyHtml,
  profileJsonLd,
  reportBodyHtml,
  reportJsonLd
} from "./src/lib/seoHtml.js";
import { CALC_TOOLS, calcByPath, pick as calcPick } from "./src/lib/calculatorsContent.js";
import { calcBodyHtml, calcJsonLd } from "./src/lib/calculatorsHtml.js";
import { rateLimit } from "express-rate-limit";
import crypto from "crypto";
import * as Sentry from "@sentry/node";
import { WebSocketServer, WebSocket } from "ws";
import { Notification } from "./src/types.js";

dotenv.config();

// Error monitoring: dormant unless SENTRY_DSN is set (same "activates automatically once the
// env var exists" pattern as RESEND_API_KEY/EMAIL_FROM) - no Sentry account is required to run
// this app, but every unhandled exception and every 5xx error is silently invisible without
// it, discoverable only by someone happening to grep Render's console logs after the fact.
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || "production",
    tracesSampleRate: 0.1
  });
}

export const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Render (and most PaaS hosts) sit behind a reverse proxy - without this, express-rate-limit
// and any req.ip usage see the proxy's single IP for every request, so the login rate limit
// would be effectively shared across all users (one attacker's failed logins could lock out
// everyone else's login attempts platform-wide).
app.set("trust proxy", 1);

// Baseline security headers on every response. CSP is deliberately not set here - this app
// loads Leaflet/Unsplash/QR-code assets from several third-party origins, and a CSP added
// without carefully allowlisting all of them would break those features; that needs its own
// dedicated pass rather than being bolted on as a one-line default.
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Verification documents (ID cards, commercial registrations) live in a private folder INSIDE
// uploads/ - that is the only directory backed by the persistent disk on Render. It must never
// be reachable through the static handler below, so any request path touching it is refused
// outright (express.static's dotfiles:"ignore" would also 404 it - this is belt and braces,
// and is covered by a test).
app.use("/assets", (req, res, next) => {
  let p = req.path;
  try { p = decodeURIComponent(req.path); } catch {}
  if (/(^|\/)\.private-docs(\/|$)/i.test(p)) {
    return res.status(404).end();
  }
  next();
});
// Browser caching for the site's images and agents' listing photos. They used to be sent with
// "max-age=0", so every visit re-checked every photo. Listing photos get a new file name per upload,
// so a week is safe; the site's own images (hero photos, icons) keep a name when they are replaced,
// so they get a day.
app.use("/assets", express.static(path.join(process.cwd(), "assets"), {
  dotfiles: "ignore",
  setHeaders: (res, filePath) => {
    const isUpload = filePath.split(path.sep).includes("uploads");
    res.setHeader("Cache-Control", isUpload ? "public, max-age=604800" : "public, max-age=86400");
    // this Express version does not know .avif; with "nosniff" a wrong type makes browsers refuse the image
    if (filePath.endsWith(".avif")) res.setHeader("Content-Type", "image/avif");
  }
}));

// Fail fast rather than silently signing every session token with a public, guessable
// string - a missing JWT_SECRET in production would otherwise let anyone forge a valid
// admin token by signing their own JWT with this same hardcoded value.
if (!process.env.JWT_SECRET) {
  console.error("FATAL: JWT_SECRET environment variable is not set. Refusing to start with an insecure default secret.");
  process.exit(1);
}
const JWT_SECRET: string = process.env.JWT_SECRET;

// Rate limiters for auth and discovery
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Limit each IP to 10 authentication requests per windowMs
  message: { error: "Too many authentication attempts. Please try again in 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

const aiSearchRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 30, // Limit each IP to 30 AI searches per hour
  message: { error: "Too many AI discovery searches from this IP. Please try again in an hour." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Shared limiter for public write endpoints that were previously completely unprotected
// (leads, reports, career/partnership applications, support tickets, reviews, uploads) -
// without this, any of them could be spammed/resource-exhausted from a single IP.
const publicWriteRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,
  message: { error: "Too many requests. Please try again in a few minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Uploads (image/PDF watermarking via sharp) are CPU-intensive per file - a tighter limit.
const uploadRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: "Too many upload requests. Please try again in a few minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// TOTP Implementation Helpers
function decodeBase32(charString: string): Buffer {
  const base32chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = charString.toUpperCase().replace(/[\s-]/g, "");
  let bits = "";
  for (let i = 0; i < cleaned.length; i++) {
    const val = base32chars.indexOf(cleaned[i]);
    if (val >= 0) {
      bits += val.toString(2).padStart(5, "0");
    }
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.substring(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

export function verifyTOTP(secret: string, token: string): boolean {
  try {
    const key = decodeBase32(secret);
    const epoch = Math.floor(Date.now() / 30000);
    for (let i = -1; i <= 1; i++) {
      const timeStep = epoch + i;
      const buffer = Buffer.alloc(8);
      const high = Math.floor(timeStep / 0x100000000);
      const low = timeStep % 0x100000000;
      buffer.writeUInt32BE(high, 0);
      buffer.writeUInt32BE(low, 4);
      
      const hmac = crypto.createHmac("sha1", key);
      hmac.update(buffer);
      const hmacResult = hmac.digest();
      
      const offset = hmacResult[hmacResult.length - 1] & 0xf;
      const code = (
        ((hmacResult[offset] & 0x7f) << 24) |
        ((hmacResult[offset + 1] & 0xff) << 16) |
        ((hmacResult[offset + 2] & 0xff) << 8) |
        (hmacResult[offset + 3] & 0xff)
      ) % 1000000;
      
      if (code.toString().padStart(6, "0") === token) {
        return true;
      }
    }
  } catch (err) {
    console.error("TOTP verification error:", err);
  }
  return false;
}

export function generateTOTPSecret(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let result = "";
  const randomBytes = crypto.randomBytes(20);
  for (let i = 0; i < randomBytes.length; i++) {
    result += chars[randomBytes[i] % chars.length];
  }
  return result;
}


// Outbound Email: logs every email locally (visible in Control Center's Email Logs),
// and additionally delivers it for real via Resend when RESEND_API_KEY is configured.
// (EMAILS_FILE lets the tests give each worker its own log: they would otherwise overwrite each other's entries)
const EMAILS_FILE = process.env.EMAILS_FILE || path.join(process.cwd(), "emails.json");
const resendApiKey = process.env.RESEND_API_KEY;
const resendClient = resendApiKey ? new Resend(resendApiKey) : null;
const EMAIL_FROM = process.env.EMAIL_FROM || "Nerou Finder <onboarding@resend.dev>";
// Platform-admin-facing notifications (new SaaS subscription requests, career applications,
// and the "no matched agent/org" lead fallback) previously hardcoded three addresses at
// "nerou.io" - a domain nobody here owns or verified, unrelated to the real neroufinder.com
// domain, so these silently went nowhere. Routed to the real, monitored platform admin
// address by default; override via env var once a dedicated admin@/careers@ mailbox exists
// at the real domain.
const ADMIN_NOTIFICATION_EMAIL = process.env.ADMIN_NOTIFICATION_EMAIL || "yousifsaifeldeen1997@gmail.com";

// Escapes user-supplied text before it's interpolated into an HTML email template. Lead
// names/messages and signup fields are attacker-controlled and otherwise flow straight
// into raw HTML - both sent to real recipients via Resend and rendered unescaped in the
// admin Control Center's Email Logs viewer (which uses dangerouslySetInnerHTML).
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ── Prerender meta helpers (shared by GET /properties/:id and GET /areas/:slug) ──────────
//
// Both handlers rewrite <title> and the og/twitter title+description+image tags, but neither
// touched og:url, twitter:url, <link rel="canonical"> or <meta name="description">. The
// consequences were all visible in production:
//   - og:url/twitter:url stayed at index.html's hardcoded https://nerou.io/ on every page,
//     so every social share of a listing pointed at a different (unowned) domain;
//   - no canonical anywhere, so trailing-slash/query/www variants read as duplicate content;
//   - <meta name="description"> kept the generic homepage copy on every listing, even though
//     og:description was correctly replaced - search snippets and social cards disagreed.
export function applyCanonicalUrls(html: string, absoluteUrl: string): string {
  const u = escapeHtml(absoluteUrl);
  return html
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${u}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/g, `<meta property="og:url" content="${u}" />`)
    .replace(/<meta name="twitter:url" content="[^"]*"\s*\/?>/g, `<meta name="twitter:url" content="${u}" />`);
}

export function applyMetaDescription(html: string, description: string): string {
  return html.replace(
    /<meta name="description" content="[^"]*"\s*\/?>/,
    `<meta name="description" content="${escapeHtml(description)}" />`
  );
}

// Absolute origin of the current request, honouring Render's x-forwarded-proto.
// Typed structurally rather than as express.Request so it stays unit-testable without
// constructing a real request object.
export function requestOrigin(req: {
  get(name: string): string | undefined;
  secure?: boolean;
  headers: Record<string, unknown>;
}): string {
  const host = req.get("host") || "www.neroufinder.com";
  const protocol = req.secure || req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  return `${protocol}://${host}`;
}

const PROPERTY_TYPE_LABELS: Record<string, string> = {
  APARTMENT: "Apartment", VILLA: "Villa", TOWNHOUSE: "Townhouse", PENTHOUSE: "Penthouse",
  COMPOUND: "Compound", STUDIO: "Studio", ROOM: "Room", OFFICE: "Office", RETAIL: "Retail",
  SHOP: "Shop", WAREHOUSE: "Warehouse", BUILDING: "Building", LAND: "Land",
  HOTEL_APARTMENT: "Hotel apartment", COMMERCIAL: "Commercial", RESIDENTIAL: "Residential",
  FARM: "Farm", CHALET: "Chalet", OTHER: "Property"
};

const TRANSACTION_LABELS: Record<string, string> = {
  FOR_SALE: "for sale", FOR_RENT: "for rent", OFF_PLAN: "off-plan",
  COMMERCIAL_SALE: "for sale", COMMERCIAL_LEASE: "for lease", LAND_SALE: "for sale"
};

// Builds a listing's <meta name="description"> from structured fields rather than the agent's
// free text. The raw description is unusable as a meta tag: agents paste multi-line adverts
// with emoji and their own phone number (the one live listing's copy ends in
// "📞 Contact us today ... +974 XXXX XXXX"), which previously flowed straight into
// og:description - bypassing the platform's own contact flow and wrecking the snippet.
export function buildListingMetaDescription(property: {
  propertyType?: string; transactionType?: string; district?: string; city?: string;
  area?: number; sizeUnit?: string; price?: number; currency?: string;
}): string {
  const isRent = property.transactionType === "FOR_RENT" || property.transactionType === "COMMERCIAL_LEASE";
  const place = [property.district, property.city].filter(Boolean).join(", ");
  const parts = [
    [
      PROPERTY_TYPE_LABELS[property.propertyType || ""] || "Property",
      TRANSACTION_LABELS[property.transactionType || ""] || "",
      place ? `in ${place}` : ""
    ].filter(Boolean).join(" "),
    property.area ? `${property.area} ${property.sizeUnit === "SQFT" ? "sqft" : "sqm"}` : "",
    property.price
      ? `${property.currency || "QAR"} ${property.price.toLocaleString("en-US")}${isRent ? "/month" : ""}`
      : "",
    "From a licence-verified agent on Nerou Finder."
  ].filter(Boolean);
  const out = parts.join(" · ");
  return out.length > 160 ? out.slice(0, 157).trimEnd() + "…" : out;
}

export function generateInquiryEmailHtml(leadName: string, leadPhone: string, leadEmail: string, propTitle: string, propPrice: number, propId: string) {
  leadName = escapeHtml(leadName);
  leadPhone = escapeHtml(leadPhone);
  leadEmail = escapeHtml(leadEmail);
  propTitle = escapeHtml(propTitle);
  propId = escapeHtml(propId);
  return `
<div style="font-family: serif, 'Playfair Display', sans-serif; background-color: #1a1918; color: #fdfcfb; padding: 30px; max-width: 600px; margin: 0 auto; border: 2px solid #bf9b30; border-radius: 8px;">
  <div style="text-align: center; border-bottom: 1px solid #bf9b30; padding-bottom: 20px; margin-bottom: 20px;">
    <h1 style="color: #bf9b30; font-size: 24px; letter-spacing: 0.15em; margin: 0; font-weight: bold;">NEROU FINDER</h1>
    <p style="color: #a8a4a0; font-size: 11px; text-transform: uppercase; margin: 5px 0 0 0; letter-spacing: 0.1em;">Luxury Real Estate & SaaS Portal</p>
  </div>
  
  <div style="margin-bottom: 25px;">
    <h2 style="color: #bf9b30; font-size: 18px; border-bottom: 1px solid #333; padding-bottom: 8px; margin-top: 0;">New Lead Viewing Inquiry Received</h2>
    <p style="font-size: 14px; line-height: 1.6; color: #e6e2de;">An active lead inquiry has been registered on one of your exclusive listed assets on Nerou Finder.</p>
  </div>
  
  <div style="background-color: #24211e; padding: 15px; border-radius: 6px; border-left: 3px solid #bf9b30; margin-bottom: 25px;">
    <h3 style="color: #bf9b30; font-size: 14px; margin-top: 0; margin-bottom: 10px; text-transform: uppercase;">Lead Contact Profile</h3>
    <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #e6e2de;">
      <tr>
        <td style="padding: 4px 0; font-weight: bold; width: 30%; color: #a8a4a0;">Full Name:</td>
        <td style="padding: 4px 0;">${leadName}</td>
      </tr>
      <tr>
        <td style="padding: 4px 0; font-weight: bold; color: #a8a4a0;">Phone Number:</td>
        <td style="padding: 4px 0;">${leadPhone}</td>
      </tr>
      <tr>
        <td style="padding: 4px 0; font-weight: bold; color: #a8a4a0;">Email Address:</td>
        <td style="padding: 4px 0;">${leadEmail}</td>
      </tr>
    </table>
  </div>

  <div style="background-color: #24211e; padding: 15px; border-radius: 6px; border-left: 3px solid #bf9b30; margin-bottom: 25px;">
    <h3 style="color: #bf9b30; font-size: 14px; margin-top: 0; margin-bottom: 10px; text-transform: uppercase;">Target Asset Details</h3>
    <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #e6e2de;">
      <tr>
        <td style="padding: 4px 0; font-weight: bold; width: 30%; color: #a8a4a0;">Property Title:</td>
        <td style="padding: 4px 0; font-weight: bold;">${propTitle}</td>
      </tr>
      <tr>
        <td style="padding: 4px 0; font-weight: bold; color: #a8a4a0;">Asset Cost:</td>
        <td style="padding: 4px 0; color: #bf9b30; font-weight: bold;">${propPrice.toLocaleString()} QAR</td>
      </tr>
      <tr>
        <td style="padding: 4px 0; font-weight: bold; color: #a8a4a0;">System ID:</td>
        <td style="padding: 4px 0; font-family: monospace;">${propId}</td>
      </tr>
    </table>
  </div>

  <div style="text-align: center; font-size: 11px; color: #8c847a; border-top: 1px solid #333; padding-top: 15px; margin-top: 25px;">
    <p>This is an automated notification of Nerou Technology Services. All lead distributions are idempotent and logged under GDPR guidelines.</p>
    <p style="color: #bf9b30;">Nerou Finder • Doha, Qatar • neroufinder.com</p>
  </div>
</div>
`;
}

export function generateSubscriptionRequestEmailHtml(orgName: string, adminName: string, email: string, phone: string, planName: string, price: number) {
  orgName = escapeHtml(orgName);
  adminName = escapeHtml(adminName);
  email = escapeHtml(email);
  phone = escapeHtml(phone);
  planName = escapeHtml(planName);
  return `
<div style="font-family: serif, 'Playfair Display', sans-serif; background-color: #1a1918; color: #fdfcfb; padding: 30px; max-width: 600px; margin: 0 auto; border: 2px solid #bf9b30; border-radius: 8px;">
  <div style="text-align: center; border-bottom: 1px solid #bf9b30; padding-bottom: 20px; margin-bottom: 20px;">
    <h1 style="color: #bf9b30; font-size: 24px; letter-spacing: 0.15em; margin: 0; font-weight: bold;">NEROU FINDER</h1>
    <p style="color: #a8a4a0; font-size: 11px; text-transform: uppercase; margin: 5px 0 0 0; letter-spacing: 0.1em;">Enterprise Partner Program</p>
  </div>
  
  <div style="margin-bottom: 25px;">
    <h2 style="color: #bf9b30; font-size: 18px; border-bottom: 1px solid #333; padding-bottom: 8px; margin-top: 0;">New Partner Registration & SaaS Request</h2>
    <p style="font-size: 14px; line-height: 1.6; color: #e6e2de;">A new real estate agency or developer partner has registered a portal account and submitted a subscription request for a premium SaaS tier.</p>
  </div>
  
  <div style="background-color: #24211e; padding: 15px; border-radius: 6px; border-left: 3px solid #bf9b30; margin-bottom: 25px;">
    <h3 style="color: #bf9b30; font-size: 14px; margin-top: 0; margin-bottom: 10px; text-transform: uppercase;">Requested SaaS Tier Details</h3>
    <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #e6e2de;">
      <tr>
        <td style="padding: 4px 0; font-weight: bold; width: 35%; color: #a8a4a0;">SaaS Plan Requested:</td>
        <td style="padding: 4px 0; font-weight: bold; color: #bf9b30; font-size: 15px;">${planName}</td>
      </tr>
      <tr>
        <td style="padding: 4px 0; font-weight: bold; color: #a8a4a0;">Monthly License Fee:</td>
        <td style="padding: 4px 0; font-weight: bold; color: #bf9b30;">${price.toLocaleString()} QAR / month</td>
      </tr>
    </table>
  </div>

  <div style="background-color: #24211e; padding: 15px; border-radius: 6px; border-left: 3px solid #bf9b30; margin-bottom: 25px;">
    <h3 style="color: #bf9b30; font-size: 14px; margin-top: 0; margin-bottom: 10px; text-transform: uppercase;">Organization Account Profile</h3>
    <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #e6e2de;">
      <tr>
        <td style="padding: 4px 0; font-weight: bold; width: 35%; color: #a8a4a0;">Enterprise Name:</td>
        <td style="padding: 4px 0; font-weight: bold;">${orgName}</td>
      </tr>
      <tr>
        <td style="padding: 4px 0; font-weight: bold; color: #a8a4a0;">Account Administrator:</td>
        <td style="padding: 4px 0;">${adminName}</td>
      </tr>
      <tr>
        <td style="padding: 4px 0; font-weight: bold; color: #a8a4a0;">Email Address:</td>
        <td style="padding: 4px 0;">${email}</td>
      </tr>
      <tr>
        <td style="padding: 4px 0; font-weight: bold; color: #a8a4a0;">Contact Phone:</td>
        <td style="padding: 4px 0;">${phone}</td>
      </tr>
    </table>
  </div>

  <div style="padding: 10px; background-color: #33241b; border: 1px dashed #bf9b30; border-radius: 6px; text-align: center; margin-bottom: 25px;">
    <p style="margin: 0; font-size: 12px; color: #f3dfb6; font-weight: bold;">Action Required: Review in Admin Control Center</p>
    <p style="margin: 5px 0 0 0; font-size: 11px; color: #e6e2de;">This account's listings and services will be disabled until manually verified and set to ACTIVE by a Platform Admin.</p>
  </div>

  <div style="text-align: center; font-size: 11px; color: #8c847a; border-top: 1px solid #333; padding-top: 15px; margin-top: 25px;">
    <p>Nerou Technology Services Partner Pipeline Management Module.</p>
    <p style="color: #bf9b30;">Doha, State of Qatar</p>
  </div>
</div>
`;
}

export function generateSubscriptionApprovedEmailHtml(orgName: string, planName: string, expiryDate: string, limits: { properties: number; agents: number; aiQuota: number }) {
  orgName = escapeHtml(orgName);
  planName = escapeHtml(planName);
  return `
<div style="font-family: serif, 'Playfair Display', sans-serif; background-color: #1a1918; color: #fdfcfb; padding: 30px; max-width: 600px; margin: 0 auto; border: 2px solid #bf9b30; border-radius: 8px;">
  <div style="text-align: center; border-bottom: 1px solid #bf9b30; padding-bottom: 20px; margin-bottom: 20px;">
    <h1 style="color: #bf9b30; font-size: 24px; letter-spacing: 0.15em; margin: 0; font-weight: bold;">NEROU FINDER</h1>
    <p style="color: #a8a4a0; font-size: 11px; text-transform: uppercase; margin: 5px 0 0 0; letter-spacing: 0.1em;">Activation Certificate</p>
  </div>
  
  <div style="margin-bottom: 25px; text-align: center;">
    <span style="display: inline-block; padding: 4px 12px; background-color: #166534; color: #bbf7d0; font-size: 10px; font-weight: bold; border-radius: 12px; text-transform: uppercase; margin-bottom: 15px; letter-spacing: 0.05em;">Approved & Verified</span>
    <h2 style="color: #bf9b30; font-size: 20px; margin: 0;">SaaS Subscription Activated!</h2>
    <p style="font-size: 14px; line-height: 1.6; color: #e6e2de; margin-top: 10px;">Congratulations! Your registered organization, <strong style="color: white;">${orgName}</strong>, has been verified and fully approved for the <strong style="color: #bf9b30;">${planName}</strong> SaaS tier on the Nerou Finder platform.</p>
  </div>
  
  <div style="background-color: #24211e; padding: 15px; border-radius: 6px; border: 1px solid #bf9b30/30; margin-bottom: 25px;">
    <h3 style="color: #bf9b30; font-size: 13px; margin-top: 0; margin-bottom: 10px; text-transform: uppercase; text-align: center;">Active SLA Parameters & Tier Limits</h3>
    <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #e6e2de;">
      <tr style="border-bottom: 1px solid #333;">
        <td style="padding: 8px 0; font-weight: bold; color: #a8a4a0;">SaaS Tier Template:</td>
        <td style="padding: 8px 0; font-weight: bold; text-align: right; color: white;">${planName}</td>
      </tr>
      <tr style="border-bottom: 1px solid #333;">
        <td style="padding: 8px 0; font-weight: bold; color: #a8a4a0;">Active Listing Seats:</td>
        <td style="padding: 8px 0; text-align: right; color: #bf9b30; font-weight: bold;">${limits.properties} Properties Max</td>
      </tr>
      <tr style="border-bottom: 1px solid #333;">
        <td style="padding: 8px 0; font-weight: bold; color: #a8a4a0;">Agent Workspace Seats:</td>
        <td style="padding: 8px 0; text-align: right; color: #bf9b30; font-weight: bold;">${limits.agents} Members Max</td>
      </tr>
      <tr style="border-bottom: 1px solid #333;">
        <td style="padding: 8px 0; font-weight: bold; color: #a8a4a0;">Monthly AI Assistant Quota:</td>
        <td style="padding: 8px 0; text-align: right; color: #bf9b30; font-weight: bold;">${limits.aiQuota} Smart Queries</td>
      </tr>
      <tr>
        <td style="padding: 8px 0; font-weight: bold; color: #a8a4a0;">License Expiry Date:</td>
        <td style="padding: 8px 0; text-align: right; color: white;">${expiryDate}</td>
      </tr>
    </table>
  </div>

  <div style="text-align: center; margin-bottom: 25px;">
    <p style="font-size: 13px; color: #e6e2de; margin-bottom: 15px;">You may now log in to your premium dashboard and begin listing properties, building campaigns, and receiving AI lead insights instantly.</p>
    <a href="${process.env.APP_URL || "https://neroufinder.com"}" style="display: inline-block; padding: 12px 25px; background-color: #bf9b30; color: #000; font-weight: bold; text-decoration: none; border-radius: 6px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.1em;">Access Partner Portal</a>
  </div>

  <div style="text-align: center; font-size: 11px; color: #8c847a; border-top: 1px solid #333; padding-top: 15px; margin-top: 25px;">
    <p>Thank you for partnering with Nerou Technology Services. We are excited to fuel your real estate distribution pipeline.</p>
    <p style="color: #bf9b30;">Nerou Technology Services • Doha, Qatar</p>
  </div>
</div>
`;
}

export function sendMockEmail(to: string, subject: string, html: string, type: string) {
  const id = `em-${Date.now()}`;
  const sentDate = new Date().toISOString();
  const emailLog = { id, to, subject, html, sentDate, type };

  let emails: any[] = [];
  if (fs.existsSync(EMAILS_FILE)) {
    try {
      emails = JSON.parse(fs.readFileSync(EMAILS_FILE, "utf-8"));
    } catch (e) {
      emails = [];
    }
  }
  emails.unshift(emailLog);
  if (emails.length > 200) {
    emails = emails.slice(0, 200);
  }
  fs.writeFileSync(EMAILS_FILE, JSON.stringify(emails, null, 2), "utf-8");

  console.log(`
\x1b[33m+=============================================================================+
|                      NEROU OUTBOUND SMTP EMULATOR (MOCK LOG)                |
+=============================================================================+\x1b[0m
\x1b[36mID:\x1b[0m ${id}
\x1b[36mTo:\x1b[0m ${to}
\x1b[36mSubject:\x1b[0m ${subject}
\x1b[36mDate:\x1b[0m ${sentDate}
\x1b[36mType:\x1b[0m ${type}
\x1b[33m+-----------------------------------------------------------------------------+
|                          HTML EMAIL BODY (PREVIEW)                          |
+-----------------------------------------------------------------------------+\x1b[0m
${html.replace(/<[^>]*>/g, " ").trim().substring(0, 400)}...
\x1b[33m+=============================================================================+\x1b[0m
  `);

  // Real delivery (fire-and-forget so callers never have to await email sending).
  // The Resend SDK resolves normally (does not reject) on an API-level error such as an
  // invalid key - it reports failure via the `error` field on the resolved value instead of
  // throwing, so both paths must be logged or a bad key/request fails completely silently.
  if (resendClient) {
    resendClient.emails.send({ from: EMAIL_FROM, to, subject, html })
      .then(result => {
        if (result?.error) {
          console.error(`Resend rejected email (to: ${to}, type: ${type}):`, result.error);
          // A misconfigured key/domain silently breaks every outbound email in the product
          // (this exact failure mode - RESEND_API_KEY holding a non-key string - went
          // undetected for a long stretch of this platform's life) - worth a dedicated
          // capture beyond the generic Express error handler, which never sees this at all
          // since it's a fire-and-forget call outside any request's error flow.
          Sentry.captureMessage(`Resend rejected email (type: ${type})`, { level: "error", extra: { to, type, error: result.error } });
        }
      })
      .catch(err => {
        console.error(`Failed to deliver email via Resend (to: ${to}, type: ${type}):`, err?.message || err);
        Sentry.captureException(err, { extra: { to, type } });
      });
  }
}

export interface AuthenticatedRequest extends express.Request {
  user?: {
    id: string;
    email: string;
    role: string;
    fullName: string;
  };
}

export function authMiddleware(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Access token missing or invalid. Please sign in." });
  }
  const token = authHeader.split(" ")[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    (req as any).user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token. Please sign in again." });
  }
}

export function requireRole(allowedRoles: string[]) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user || !allowedRoles.includes(authReq.user.role)) {
      return res.status(403).json({ error: "Forbidden: insufficient permissions." });
    }
    next();
  };
}

// Multer multi-image upload setup
const uploadsDir = path.join(process.cwd(), "assets", "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});

const ALLOWED_UPLOAD_MIMES = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];

// multer's fileFilter only checks the client-supplied Content-Type header, which is fully
// attacker-controlled - a file with arbitrary bytes and a spoofed "image/jpeg" header would
// otherwise be accepted and served back statically from /assets/uploads. This checks the
// actual leading bytes on disk against each allowed type's real file signature.
export function fileMatchesDeclaredType(buffer: Buffer, mimetype: string): boolean {
  const startsWith = (bytes: number[]) => bytes.every((b, i) => buffer[i] === b);
  switch (mimetype) {
    case "image/jpeg": return startsWith([0xff, 0xd8, 0xff]);
    case "image/png": return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/gif": return startsWith([0x47, 0x49, 0x46, 0x38]); // "GIF8"
    case "image/webp": return startsWith([0x52, 0x49, 0x46, 0x46]) && buffer.slice(8, 12).toString("ascii") === "WEBP";
    case "application/pdf": return startsWith([0x25, 0x50, 0x44, 0x46]); // "%PDF"
    default: return false;
  }
}

const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB per file
    files: 20
  },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_UPLOAD_MIMES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Unsupported file type. Only JPG, PNG, WEBP, GIF, and PDF files are allowed."));
    }
  }
});

// ---------------------------------------------------------------------------------------------
// Private storage for verification documents
// ---------------------------------------------------------------------------------------------
// Identity documents used to share the public /assets/uploads/ folder with property photos:
// anyone holding the URL could open them, and they were stamped with the property-photo
// watermark and given a thumbnail. They now go to a dot-folder that is never statically served,
// are stored byte-for-byte as uploaded, and are only readable through
// GET /api/verification-documents/:id/file after an ownership / admin check.
// A document's `fileUrl` is the opaque reference "private:<filename>".
const PRIVATE_DOCS_PREFIX = "private:";
const privateDocsDir = path.join(uploadsDir, ".private-docs");
if (!fs.existsSync(privateDocsDir)) {
  fs.mkdirSync(privateDocsDir, { recursive: true });
}

const PRIVATE_DOC_EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf"
};
const PRIVATE_DOC_MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf"
};

// Names are generated by the server from the uploader's id, never from user input, so this
// strict shape is also what makes path traversal impossible.
const PRIVATE_DOC_FILENAME_RE = /^[A-Za-z0-9_-]+\.(jpg|png|webp|gif|pdf)$/;

function privateDocPath(fileRef: string | undefined): string | null {
  if (!fileRef || !fileRef.startsWith(PRIVATE_DOCS_PREFIX)) return null;
  const name = fileRef.slice(PRIVATE_DOCS_PREFIX.length);
  if (!PRIVATE_DOC_FILENAME_RE.test(name)) return null;
  return path.join(privateDocsDir, name);
}

function deletePrivateDocFile(fileRef: string | undefined) {
  const p = privateDocPath(fileRef);
  if (p) {
    try { fs.unlinkSync(p); } catch {}
  }
}

const privateDocUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, privateDocsDir),
    filename: (req, file, cb) => {
      const uid = String((req as any).user?.id || "anon").replace(/[^A-Za-z0-9_-]/g, "");
      const ext = PRIVATE_DOC_EXT_BY_MIME[file.mimetype] || ".bin";
      cb(null, `${uid}-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_UPLOAD_MIMES.includes(file.mimetype)) cb(null, true);
    else cb(new Error("Unsupported file type. Only JPG, PNG, WEBP, GIF, and PDF files are allowed."));
  }
});

// One-time (idempotent) migration for documents uploaded before private storage existed:
// moves the file out of the public folder, deletes the watermarked/thumbnail/original variants
// the old pipeline created next to it, and rewrites fileUrl. Runs at boot.
export function migrateLegacyVerificationDocuments(): number {
  const db = readDb();
  if (!db.verificationDocuments?.length) return 0;
  let migrated = 0;
  for (const doc of db.verificationDocuments) {
    const m = /^\/assets\/uploads\/([A-Za-z0-9._-]+)$/.exec(doc.fileUrl || "");
    if (!m) continue;
    const publicName = m[1];
    const publicPath = path.join(uploadsDir, publicName);
    if (!fs.existsSync(publicPath)) continue; // already gone - leave the record alone
    const ext = path.extname(publicName).toLowerCase().replace(".jpeg", ".jpg");
    const stem = path.basename(publicName, path.extname(publicName)).replace(/[^A-Za-z0-9_-]/g, "");
    const owner = String(doc.userId || doc.orgId || "legacy").replace(/[^A-Za-z0-9_-]/g, "");
    const newName = `${owner}-${stem}${ext}`;
    if (!PRIVATE_DOC_FILENAME_RE.test(newName)) continue;
    const originalPath = path.join(uploadsDir, "original-" + publicName);
    try {
      // Prefer the unwatermarked original when the old pipeline kept one.
      fs.copyFileSync(fs.existsSync(originalPath) ? originalPath : publicPath, path.join(privateDocsDir, newName));
      for (const f of [publicPath, originalPath, path.join(uploadsDir, "thumb-" + publicName)]) {
        try { fs.unlinkSync(f); } catch {}
      }
      doc.fileUrl = PRIVATE_DOCS_PREFIX + newName;
      migrated++;
    } catch (err) {
      console.error(`Failed to migrate verification document ${doc.id} to private storage:`, err);
    }
  }
  if (migrated > 0) writeDb(db);
  return migrated;
}

// Shared lazy-loaded Gemini client
let aiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is not set. Please configure it in your secrets.");
  }
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return aiClient;
}

// Normalizes a free-text string for loose duplicate matching (project names entered
// independently by different agents/agencies for the same real-world development often differ
// only in casing/whitespace). Mirrors the same lowercase/collapse-whitespace approach as the
// existing informational duplicate-listing check in POST /api/properties.
function normalizeForDuplicateMatch(s: string | undefined | null): string {
  return (s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

// Helper to log platform audits
function logAudit(actorId: string, actorName: string, role: UserRole | string, action: string, targetId: string, targetType: string, metadata?: any) {
  const db = readDb();
  const newLog: AuditLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
    actorId,
    actorName,
    actorRole: role as UserRole,
    action,
    targetId,
    targetType,
    metadata,
    timestamp: new Date().toISOString()
  };
  db.auditLogs.unshift(newLog);
  writeDb(db);
}

// Derives the audit-log actor from the verified JWT (req.user), never from req.body -
// req.body is client-controlled, so trusting it here would let any caller attribute
// admin actions to an arbitrary actorId/actorName/actorRole in the audit trail.
function getAuditActor(req: express.Request): { id: string; name: string; role: UserRole } {
  const user = (req as AuthenticatedRequest).user;
  return {
    id: user?.id || "unknown",
    name: user?.fullName || "Unknown",
    role: (user?.role as UserRole) || UserRole.PLATFORM_ADMIN,
  };
}

// -----------------------------------------------------------------------------
// REAL-TIME IN-APP NOTIFICATIONS (WebSocket)
// -----------------------------------------------------------------------------
// Every prior "notification" in this app was either an email or a polled REST count (see
// NotificationBell.tsx's 25s interval) - nothing pushed live. One userId can have more than
// one live connection (multiple tabs/devices), hence a Set per user rather than a single socket.
const wsConnections = new Map<string, Set<WebSocket>>();

const MAX_NOTIFICATIONS_PER_USER = 100;

// Persists a Notification row (so GET /api/notifications has real history, not just whatever
// happened to be connected at the moment) and pushes it live to any open WebSocket connections
// for that user. Mutates `db.notifications` in place like every other collection helper in this
// file - the caller is responsible for the single writeDb(db) at the end of its own handler,
// same convention as logAudit/checkAndIncrementSavedSearches etc. Never throws: a bad payload
// or a dead socket must never fail the business action a notification is just a side effect of.
function notifyUser(
  db: DatabaseState,
  userId: string,
  notif: { type: string; title: string; body: string; link?: string }
): void {
  try {
    if (!db.notifications) db.notifications = [];
    const notification: Notification = {
      id: `notif-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      userId,
      type: notif.type,
      title: notif.title,
      body: notif.body,
      link: notif.link,
      read: false,
      createdDate: new Date().toISOString()
    };
    db.notifications.push(notification);

    // Cap per-user growth (this collection is loaded into memory in full at boot, same as
    // auditLogs - unlike the mock email log's file-based 200-row cap, there's no separate
    // cleanup job for this yet, so bound it here instead of letting it grow forever).
    const forUser = db.notifications.filter(n => n.userId === userId);
    if (forUser.length > MAX_NOTIFICATIONS_PER_USER) {
      const toDrop = new Set(
        forUser
          .sort((a, b) => new Date(a.createdDate).getTime() - new Date(b.createdDate).getTime())
          .slice(0, forUser.length - MAX_NOTIFICATIONS_PER_USER)
          .map(n => n.id)
      );
      db.notifications = db.notifications.filter(n => !toDrop.has(n.id));
    }

    const sockets = wsConnections.get(userId);
    if (sockets && sockets.size > 0) {
      const payload = JSON.stringify({ type: "notification", notification });
      for (const ws of sockets) {
        if (ws.readyState === WebSocket.OPEN) ws.send(payload);
      }
    }
  } catch (err) {
    console.error(`Failed to create/push notification for user ${userId}:`, err);
  }
}

// Live "your account just changed" push. The frontend (App.tsx's account sync) treats a
// notification of type "account_updated" as a cue to refetch GET /api/auth/me immediately, so an
// admin approval shows up on the applicant's screen at once instead of only after they sign
// out and back in (the logged-in user object used to be a login-time snapshot in localStorage).
function notifyAccountUpdated(db: DatabaseState, userIds: string[], title: string, body: string): void {
  for (const id of new Set(userIds)) {
    notifyUser(db, id, { type: "account_updated", title, body });
  }
}

/** What kind of applicant an account is, for the onboarding emails. */
function applicantKindOf(user: { role: string }): ApplicantKind {
  if (user.role === UserRole.AGENCY_ADMIN) return "AGENCY";
  if (user.role === UserRole.DEVELOPER_ADMIN) return "DEVELOPER";
  if (user.role === UserRole.AGENT) return "AGENT";
  return "OTHER";
}

/** Sends one of the onboarding emails (bilingual, from src/lib/onboardingEmails.ts). Does nothing when there is no address or no message. */
function sendOnboardingEmail(to: string | undefined, name: string, parts: EmailParts | null, type: string): void {
  if (!to || !parts) return;
  sendMockEmail(to, `[Nerou Finder] ${parts.subject}`, generateNotificationEmailHtml(parts.title, name, parts.body), type);
}

/** The plan an account is on: its company's, or its own (an independent agent's). */
function planIdOf(db: DatabaseState, user: { orgId?: string; subscriptionPlanId?: string }): string | undefined {
  const org = user.orgId ? db.organizations.find(o => o.id === user.orgId) : undefined;
  return org?.subscriptionPlanId || user.subscriptionPlanId;
}

/** Emails the applicant about the step their application just reached. */
function sendApplicationStatusEmail(db: DatabaseState, user: { email: string; fullName: string; role: string; orgId?: string; subscriptionPlanId?: string }, status: string): void {
  sendOnboardingEmail(
    user.email,
    user.fullName,
    applicationStatusEmail(status, { kind: applicantKindOf(user), trial: isTrialPlan(planIdOf(db, user)) }),
    `application_${status.toLowerCase()}`
  );
}

/** Tells the platform team that something needs their attention (the address is the one that already gets subscription requests). */
function sendAdminEmail(parts: EmailParts, type: string): void {
  sendMockEmail(ADMIN_NOTIFICATION_EMAIL, `[Nerou Finder] ${parts.subject}`, generateNotificationEmailHtml(parts.title, "Admin", parts.body), type);
}

function orgAdminUserIds(db: DatabaseState, orgId: string): string[] {
  return db.users
    .filter(u => u.orgId === orgId && (u.role === UserRole.AGENCY_ADMIN || u.role === UserRole.DEVELOPER_ADMIN))
    .map(u => u.id);
}

// Strips the bcrypt password hash before a user record is ever sent over the wire -
// used on every response that includes a full user object (login/signup/profile
// updates/admin lookups), not just the plain GET /api/users list.
export function sanitizeUser<T extends { password?: string; pendingEmailOtpHash?: string }>(
  user: T
): Omit<T, "password" | "pendingEmailOtpHash"> {
  // anything that could be used to sign in as this person stays on the server - including a live
  // password-reset token and the two-factor secret, which a company admin or platform admin
  // would otherwise receive along with the rest of the account
  const { password, pendingEmailOtpHash, passwordResetToken, passwordResetExpiresAt, twoFactorSecret, ...safe } = user as T & { passwordResetToken?: string; passwordResetExpiresAt?: string; twoFactorSecret?: string };
  return safe as unknown as Omit<T, "password" | "pendingEmailOtpHash">;
}

// Email ownership verification (OTP). A short numeric code is emailed at signup and must be
// confirmed before the account can log in - see POST /api/auth/signup, /verify-otp, /resend-otp.
const EMAIL_OTP_TTL_MS = 10 * 60 * 1000;
const EMAIL_OTP_MAX_ATTEMPTS = 5;

function generateEmailOtpCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

// Test-only hook: the plaintext code only ever exists here and in the (bcrypt-hashed
// everywhere else) email body - there is no HTTP-reachable way to recover it, by design. The
// integration test suite runs in-process (imports `app` directly, see tests/integration/*),
// so it can read this map to complete the OTP flow without a network hop or any
// production-code branch keyed on NODE_ENV. Never read by any request handler.
export const __testOtpCodesByEmail = new Map<string, string>();

function issueEmailOtp(user: { email: string; fullName: string; pendingEmailOtpHash?: string; pendingEmailOtpExpiresAt?: string; pendingEmailOtpAttempts?: number }): void {
  const code = generateEmailOtpCode();
  __testOtpCodesByEmail.set(user.email, code);
  user.pendingEmailOtpHash = bcrypt.hashSync(code, 10);
  user.pendingEmailOtpExpiresAt = new Date(Date.now() + EMAIL_OTP_TTL_MS).toISOString();
  user.pendingEmailOtpAttempts = 0;
  sendMockEmail(
    user.email,
    "[Nerou Finder] Your verification code",
    generateNotificationEmailHtml(
      "Verify your email",
      user.fullName,
      `<p>Your verification code is:</p>
       <p style="font-size: 32px; font-weight: bold; letter-spacing: 8px; margin: 16px 0;">${code}</p>
       <p>This code expires in 10 minutes. If you didn't request this, you can safely ignore this email.</p>`
    ),
    "email_otp"
  );
}

// Referral Program: an 8-character, human-shareable code (uppercase alphanumeric, excluding
// visually ambiguous 0/O/1/I) generated for every new user at signup - see POST /api/auth/signup.
function generateReferralCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const randomBytes = crypto.randomBytes(8);
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += alphabet[randomBytes[i] % alphabet.length];
  }
  return code;
}

// Retries generation on collision against every existing user's referralCode. A collision at
// 8 chars from a 32-symbol alphabet is vanishingly unlikely, but this is checked explicitly
// rather than assumed - 10 attempts is far more than enough headroom.
function generateUniqueReferralCode(db: DatabaseState): string {
  let code = generateReferralCode();
  let attempts = 0;
  while (db.users.some(u => u.referralCode === code) && attempts < 10) {
    code = generateReferralCode();
    attempts++;
  }
  return code;
}

// -----------------------------------------------------------------------------
// REST API ENDPOINTS
// -----------------------------------------------------------------------------

// System Health Check. Serves both the admin Control Center's health tab (systemHealth
// object) and external uptime monitors (status/database/uptime fields per OPERATIONS.md) -
// previously registered twice, where the first (this one) always shadowed the second, more
// thorough handler, which checked real Postgres connectivity but could never actually run.
app.get("/api/health", async (req, res) => {
  const db = readDb();
  db.systemHealth.lastCheck = new Date().toISOString();
  writeDb(db);

  const syncError = getLastSyncError();
  try {
    await prisma.user.count();
    res.status(200).json({
      status: "ok",
      systemHealth: db.systemHealth,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      database: "CONNECTED",
      environment: process.env.NODE_ENV || "development",
      lastSyncError: syncError
    });
  } catch (error: any) {
    logStructuredError("/api/health", error, req);
    res.status(500).json({
      status: "error",
      systemHealth: db.systemHealth,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      database: "DISCONNECTED",
      environment: process.env.NODE_ENV || "development",
      error: error.message,
      lastSyncError: syncError
    });
  }
});

app.use("/api/admin", authMiddleware, requireRole([UserRole.PLATFORM_ADMIN]));

// Update System Health Indicator (Platform Admin action)
app.post("/api/admin/health/update", (req, res) => {
  const { api, database, ai, payment, whatsapp } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  if (api) db.systemHealth.api = api;
  if (database) db.systemHealth.database = database;
  if (ai) db.systemHealth.ai = ai;
  if (payment) db.systemHealth.payment = payment;
  if (whatsapp) db.systemHealth.whatsapp = whatsapp;
  db.systemHealth.lastCheck = new Date().toISOString();
  writeDb(db);

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "UPDATE_SYSTEM_HEALTH",
    "system-health",
    "SystemHealth",
    { api, database, ai, payment, whatsapp }
  );

  res.json({ success: true, systemHealth: db.systemHealth });
});

// Auth Simulator / Real Login
app.post("/api/auth/login", authRateLimiter, (req, res) => {
  const { email, password } = req.body;
  const db = readDb();
  const user = db.users.find(u => u.email === email);
  if (!user) {
    return res.status(404).json({ error: "User not found." });
  }
  // CRITICAL: every account must have a password to log in. The previous "skip verification
  // if user.password is unset" behavior meant any account with no password hash - including
  // every seeded default account (SUPER_ADMIN, PLATFORM_ADMIN, etc., none of which have a
  // `password` field in DEFAULT_USERS) - could be logged into by anyone using that email and
  // any arbitrary string as the password, with zero verification. There is no legitimate
  // passwordless-login flow in this app; every real signup always sets a password hash.
  if (!user.password) {
    return res.status(401).json({ error: "This account has no password set. Please contact support." });
  }
  const isMatched = bcrypt.compareSync(password, user.password);
  if (!isMatched) {
    return res.status(401).json({ error: "Incorrect password. Please try again." });
  }

  // Email OTP verification gate: only ever false for an unfinished self-service signup (see
  // POST /api/auth/signup) - a fresh code is issued here since whatever was emailed at signup
  // has likely long expired by the time the user comes back to try logging in.
  if (user.emailVerified === false) {
    issueEmailOtp(user);
    writeDb(db);
    return res.json({ requiresVerification: true, email: user.email });
  }

  // 2FA check
  if ((user as any).twoFactorEnabled) {
    return res.json({ require2fa: true, userId: user.id });
  }

  // Issue JWT Token
  const token = jwt.sign(
    { id: user.id, email: user.email, role: user.role, fullName: user.fullName },
    JWT_SECRET,
    { expiresIn: "7d" }
  );

  res.json({ user: sanitizeUser(user), token });
});

// The caller's current account state, read fresh from the database. The client used to treat
// the user object returned at login/signup as the source of truth for the whole session, so any
// change an admin made afterwards (onboarding approval, subscription activation, document
// verification) was invisible until the person signed out and back in. Also returns the user's
// organization, since the onboarding screens read subscription state from it.
app.get("/api/auth/me", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const user = db.users.find(u => u.id === authReq.user?.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  const organization = user.orgId ? db.organizations.find(o => o.id === user.orgId) : undefined;
  res.json({ user: sanitizeUser(user), organization: organization || null });
});

// Confirm the code emailed by POST /api/auth/signup (or by /login re-issuing an expired one).
// Completes signup on success: marks the account verified, sends the welcome email, and
// issues the JWT that signup itself withheld while the address was unconfirmed.
app.post("/api/auth/verify-otp", authRateLimiter, (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) {
    return res.status(400).json({ error: "Email and verification code are required." });
  }
  const db = readDb();
  const idx = db.users.findIndex(u => u.email === email);
  if (idx === -1) {
    return res.status(404).json({ error: "User not found." });
  }
  const user = db.users[idx];

  if (user.emailVerified !== false) {
    return res.status(400).json({ error: "This account is already verified. Please sign in." });
  }
  if (!user.pendingEmailOtpHash || !user.pendingEmailOtpExpiresAt) {
    return res.status(400).json({ error: "No pending verification for this account. Please request a new code." });
  }
  if (new Date(user.pendingEmailOtpExpiresAt) < new Date()) {
    return res.status(400).json({ error: "This code has expired. Please request a new one." });
  }
  if ((user.pendingEmailOtpAttempts || 0) >= EMAIL_OTP_MAX_ATTEMPTS) {
    return res.status(429).json({ error: "Too many incorrect attempts. Please request a new code." });
  }

  if (!bcrypt.compareSync(String(code), user.pendingEmailOtpHash)) {
    user.pendingEmailOtpAttempts = (user.pendingEmailOtpAttempts || 0) + 1;
    writeDb(db);
    return res.status(401).json({ error: "Invalid verification code. Please try again." });
  }

  user.emailVerified = true;
  user.pendingEmailOtpHash = undefined;
  user.pendingEmailOtpExpiresAt = undefined;
  user.pendingEmailOtpAttempts = undefined;
  writeDb(db);

  logAudit(user.id, user.fullName, user.role, "VERIFY_EMAIL", user.id, "User", { email: user.email });

  // A professional's application goes through review (the welcome says what happens next); a buyer's account is simply ready.
  const signupPlanId = (user.orgId ? db.organizations.find(o => o.id === user.orgId)?.subscriptionPlanId : undefined) || user.subscriptionPlanId;
  sendOnboardingEmail(
    user.email,
    user.fullName,
    welcomeEmail({ gated: !!user.applicationStatus && user.applicationStatus !== ApplicationStatus.ACTIVE, trial: isTrialPlan(signupPlanId) }),
    "welcome"
  );

  const token = jwt.sign(
    { id: user.id, email: user.email, role: user.role, fullName: user.fullName },
    JWT_SECRET,
    { expiresIn: "7d" }
  );

  res.json({ user: sanitizeUser(user), token });
});

// Issue a fresh code, e.g. after the signup-time one expired or the email never arrived.
app.post("/api/auth/resend-otp", authRateLimiter, (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: "Email is required." });
  }
  const db = readDb();
  const user = db.users.find(u => u.email === email);
  if (!user) {
    return res.status(404).json({ error: "User not found." });
  }
  if (user.emailVerified !== false) {
    return res.status(400).json({ error: "This account is already verified. Please sign in." });
  }

  issueEmailOtp(user);
  writeDb(db);

  res.json({ success: true });
});

// Forgot password: always responds with the same generic success message regardless of
// whether the address is registered, so this endpoint can't be used to enumerate accounts -
// unlike the rest of this app's auth errors, which do reveal existence (e.g. signup's "account
// already exists"), this is the one endpoint where that matters most (an anonymous caller
// probing arbitrary addresses for a reset email to land).
app.post("/api/auth/forgot-password", authRateLimiter, (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: "Email is required." });
  }
  const db = readDb();
  const user = db.users.find(u => u.email === email);
  if (user) {
    const token = crypto.randomBytes(32).toString("hex");
    user.passwordResetToken = token;
    user.passwordResetExpiresAt = new Date(Date.now() + EMAIL_OTP_TTL_MS).toISOString();
    writeDb(db);

    const appUrl = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
    sendMockEmail(
      user.email,
      "[Nerou Finder] Reset your password",
      generateNotificationEmailHtml(
        "Reset Your Password",
        user.fullName,
        `<p>We received a request to reset your password. Click below to choose a new one - this link expires in 10 minutes.</p>
         <p><a href="${appUrl}/?resetToken=${token}" style="display: inline-block; padding: 12px 25px; background-color: #bf9b30; color: #000; font-weight: bold; text-decoration: none; border-radius: 6px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.1em;">Reset Password</a></p>
         <p>If you didn't request this, you can safely ignore this email - your password won't change.</p>`
      ),
      "password_reset_requested"
    );
  }

  res.json({ success: true });
});

app.post("/api/auth/reset-password", authRateLimiter, (req, res) => {
  const { token, newPassword } = req.body;
  if (!token || !newPassword) {
    return res.status(400).json({ error: "Token and new password are required." });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters long." });
  }
  const db = readDb();
  const user = db.users.find(u => u.passwordResetToken === token);
  if (!user || !user.passwordResetExpiresAt) {
    return res.status(400).json({ error: "This reset link is invalid or has already been used." });
  }
  if (new Date(user.passwordResetExpiresAt) < new Date()) {
    return res.status(400).json({ error: "This reset link has expired. Please request a new one." });
  }

  user.password = bcrypt.hashSync(newPassword, 10);
  user.passwordResetToken = undefined;
  user.passwordResetExpiresAt = undefined;
  writeDb(db);

  logAudit(user.id, user.fullName, user.role, "RESET_PASSWORD", user.id, "User", { email: user.email });

  sendMockEmail(
    user.email,
    "[Nerou Finder] Your password was changed",
    generateNotificationEmailHtml(
      "Password Changed",
      user.fullName,
      `<p>Your password was just reset. If this wasn't you, contact support immediately.</p>`
    ),
    "security_password_changed"
  );

  res.json({ success: true });
});

// TOTP 2FA Login Verification
app.post("/api/auth/login-2fa", authRateLimiter, (req, res) => {
  const { userId, code } = req.body;
  if (!userId || !code) {
    return res.status(400).json({ error: "User ID and verification code are required." });
  }
  const db = readDb();
  const user = db.users.find(u => u.id === userId);
  if (!user) {
    return res.status(404).json({ error: "User not found." });
  }

  const verified = verifyTOTP((user as any).twoFactorSecret, code);
  if (!verified) {
    return res.status(401).json({ error: "Invalid 2FA code. Please try again." });
  }

  // Issue JWT Token upon successful verification
  const token = jwt.sign(
    { id: user.id, email: user.email, role: user.role, fullName: user.fullName },
    JWT_SECRET,
    { expiresIn: "7d" }
  );

  res.json({ user: sanitizeUser(user), token });
});

// 2FA Setup Setup (generate secret + qr code)
app.post("/api/auth/2fa/setup", authMiddleware, (req, res) => {
  const user = (req as any).user;
  const secret = generateTOTPSecret();
  const otpauthUrl = `otpauth://totp/NerouFinder:${encodeURIComponent(user.email)}?secret=${secret}&issuer=NerouFinder`;
  const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(otpauthUrl)}`;
  res.json({ secret, qrCodeUrl });
});

// 2FA Enable (verify code and enable)
app.post("/api/auth/2fa/enable", authMiddleware, (req, res) => {
  const { secret, code } = req.body;
  const authUser = (req as any).user;
  if (!secret || !code) {
    return res.status(400).json({ error: "Secret and verification code are required." });
  }

  const verified = verifyTOTP(secret, code);
  if (!verified) {
    return res.status(400).json({ error: "Invalid code. Setup verification failed." });
  }

  const db = readDb();
  const idx = db.users.findIndex(u => u.id === authUser.id);
  if (idx === -1) {
    return res.status(404).json({ error: "User not found." });
  }

  (db.users[idx] as any).twoFactorEnabled = true;
  (db.users[idx] as any).twoFactorSecret = secret;
  writeDb(db);

  res.json({ success: true, message: "Two-Factor Authentication successfully enabled." });
});

// 2FA Disable
app.post("/api/auth/2fa/disable", authMiddleware, (req, res) => {
  const authUser = (req as any).user;
  const { password } = req.body;
  const db = readDb();
  const idx = db.users.findIndex(u => u.id === authUser.id);
  if (idx === -1) {
    return res.status(404).json({ error: "User not found." });
  }

  // Require the current password before disabling 2FA - without this, a stolen/hijacked
  // JWT alone (e.g. via XSS) would be enough to permanently strip 2FA off an account.
  const currentPasswordHash = db.users[idx].password;
  if (currentPasswordHash) {
    if (!password || !bcrypt.compareSync(password, currentPasswordHash)) {
      return res.status(401).json({ error: "Current password is required to disable Two-Factor Authentication." });
    }
  }

  (db.users[idx] as any).twoFactorEnabled = false;
  (db.users[idx] as any).twoFactorSecret = undefined;
  writeDb(db);

  res.json({ success: true, message: "Two-Factor Authentication successfully disabled." });
});

// Real Signup
// Security-critical: only these roles may ever be self-assigned via public signup.
// PLATFORM_ADMIN/SUPER_ADMIN accounts must be created through a separate, protected path
// (e.g. a trusted admin creating one directly), never handed out to whatever the client sends.
const SELF_SIGNUP_ALLOWED_ROLES = [UserRole.AGENT, UserRole.AGENCY_ADMIN, UserRole.DEVELOPER_ADMIN, UserRole.REGISTERED];
app.post("/api/auth/signup", authRateLimiter, (req, res) => {
  const { email, password, fullName, phone, role, orgName, orgType, selectedPlanId, inviteToken, referralCode } = req.body;
  const db = readDb();

  if (!email || typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "A valid email address is required." });
  }
  if (!fullName || typeof fullName !== "string" || !fullName.trim()) {
    return res.status(400).json({ error: "Full name is required." });
  }
  if (role && !SELF_SIGNUP_ALLOWED_ROLES.includes(role)) {
    return res.status(400).json({ error: "Invalid role for self-service signup." });
  }

  // Check if user already exists
  const exists = db.users.find(u => u.email === email);
  if (exists) {
    return res.status(400).json({ error: "An account with this email already exists." });
  }

  if (!password || password.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters long." });
  }

  let orgId: string | undefined = undefined;
  let effectiveRole = role;
  // Onboarding approval-gate pipeline state (FIX3). Left undefined for REGISTERED/VISITOR
  // and for any role that doesn't go through the gate - undefined is always treated as
  // "grandfathered / active" everywhere this field is read.
  let applicationStatus: ApplicationStatus | undefined;

  // If signing up via a team invitation, honor the invited org + role instead of the form's own selection
  let consumedInvitation: Invitation | undefined;
  if (inviteToken) {
    if (!db.invitations) db.invitations = [];
    const invitation = db.invitations.find(inv => inv.token === inviteToken);
    if (invitation && invitation.status === "PENDING" && new Date(invitation.expiresDate) >= new Date()) {
      orgId = invitation.orgId;
      effectiveRole = invitation.invitedRole;
      consumedInvitation = invitation;
    }
  }

  // If role is AGENCY_ADMIN or DEVELOPER_ADMIN, create organization
  if (!orgId && (effectiveRole === UserRole.AGENCY_ADMIN || effectiveRole === UserRole.DEVELOPER_ADMIN)) {
    orgId = `org-${Date.now()}`;
    const targetPlanId = selectedPlanId || (orgType === "DEVELOPER" ? "plan-developer" : "plan-basic");
    // Defensive fallback: db.subscriptionPlans is self-healed on every server boot, but a new
    // org signup must never hard-crash even in the unlikely event it's still empty somehow.
    const matchedPlan = db.subscriptionPlans.find(p => p.id === targetPlanId) || db.subscriptionPlans[0]
      || { name: targetPlanId, priceMonthly: 0 };

    const newOrg = {
      id: orgId,
      name: orgName || `${fullName}'s Group`,
      // no stand-in picture: the company adds its own logo (until then the screens show its initials)
      logoUrl: "",
      type: orgType || "AGENCY",
      email,
      phone,
      whatsapp: phone,
      // A company is verified only once its documents are approved (or an admin approves it by hand), never just for signing up.
      verificationStatus: VerificationStatus.PENDING,
      subscriptionPlanId: targetPlanId,
      subscriptionStatus: "PENDING_APPROVAL" as any,
      // the free trial is advertised as 60 days: record 60, not the 30 every other plan starts with
      subscriptionExpiry: new Date(Date.now() + (isTrialPlan(targetPlanId) ? TRIAL_DAYS : 30) * 24 * 3600 * 1000).toISOString(),
      createdDate: new Date().toISOString()
    };
    db.organizations.push(newOrg);
    // A brand-new AGENCY_ADMIN/DEVELOPER_ADMIN signup (this is the only way these roles sign
    // up today - there is no admin invite flow for them) must clear the onboarding pipeline
    // before getting full workspace access.
    applicationStatus = ApplicationStatus.PENDING_APPROVAL;
    logAudit("system", "System", UserRole.PLATFORM_ADMIN, "REGISTER_ORGANIZATION", orgId, "Organization", { name: newOrg.name });

    // Send transactional email log for subscription request
    const reqEmailHtml = generateSubscriptionRequestEmailHtml(
      newOrg.name,
      fullName,
      email,
      phone || "Not specified",
      matchedPlan.name,
      matchedPlan.priceMonthly
    );
    sendMockEmail(ADMIN_NOTIFICATION_EMAIL, `[Nerou Finder] New SaaS Subscription Request: ${newOrg.name}`, reqEmailHtml, "subscription_request");
  }
  // Agents signing up without an invitation remain unaffiliated (orgId undefined) until they
  // either receive/accept an agency invite or an agency admin links them manually.

  // FIX1/FIX3: split AGENT signups into INDEPENDENT_AGENT (self-signup, no invite - gated by
  // the onboarding pipeline, carries their own subscription) vs AGENCY_AGENT (invited by an
  // agency - immediately ACTIVE, access instead governed live by their agency's subscription).
  let agentType: AgentType | undefined;
  if (effectiveRole === UserRole.AGENT) {
    agentType = consumedInvitation ? AgentType.AGENCY_AGENT : AgentType.INDEPENDENT_AGENT;
    applicationStatus = consumedInvitation ? ApplicationStatus.ACTIVE : ApplicationStatus.PENDING_APPROVAL;
  }

  // Referral Program: resolve an optional referralCode (captured client-side from a
  // shared ?ref=CODE link, see App.tsx) into the actual referring user, if any - matched
  // against real referralCodes only, so a bogus/expired code just silently doesn't attribute
  // rather than erroring out the whole signup.
  let referredByCode: string | undefined;
  let referrer: (typeof db.users)[number] | undefined;
  if (referralCode && typeof referralCode === "string" && referralCode.trim()) {
    referrer = db.users.find(u => u.referralCode === referralCode.trim().toUpperCase());
    if (referrer) referredByCode = referrer.referralCode;
  }

  const userId = `user-${Date.now()}`;
  const hashedPassword = bcrypt.hashSync(password || "nerou123", 10);
  // Invitation-based signups skip email OTP verification: clicking a link that was only ever
  // mailed to that exact address already proves inbox ownership, same reasoning as
  // provisionOrFindFeedAgent()'s auto-activation for org-vouched feed agents.
  const requiresEmailOtp = !consumedInvitation;
  // An independent agent carries their own plan (the free trial is 60 days, like a company's). An agent invited by an agency is covered
  // by the agency's plan, so records none of their own.
  const agentPlan = agentType === AgentType.INDEPENDENT_AGENT && selectedPlanId ? db.subscriptionPlans.find(p => p.id === selectedPlanId) : undefined;
  const newUser = {
    id: userId,
    email,
    password: hashedPassword,
    fullName,
    phone,
    whatsapp: phone,
    role: effectiveRole || UserRole.AGENT,
    orgId,
    agentType,
    applicationStatus,
    // no stand-in picture: a person's photo is theirs to add (a stock face shown as the admin's was the "demo" on their listings)
    avatarUrl: "",
    bio: effectiveRole === UserRole.AGENT ? "Professional real estate specialist." : "Administrator account.",
    languages: ["English", "Arabic"],
    specialties: ["Pearl Qatar", "West Bay"],
    // Professionals are verified only once their documents are approved (an agent invited by an agency is covered by the agency's
    // verification instead: see isAgentVerified). Buyers have nothing to verify.
    verificationStatus: effectiveRole === UserRole.AGENT || effectiveRole === UserRole.AGENCY_ADMIN || effectiveRole === UserRole.DEVELOPER_ADMIN
      ? VerificationStatus.PENDING
      : VerificationStatus.APPROVED,
    ...(agentPlan ? {
      subscriptionPlanId: agentPlan.id,
      subscriptionStatus: "PENDING_APPROVAL" as const,
      subscriptionExpiry: new Date(Date.now() + (isTrialPlan(agentPlan.id) ? TRIAL_DAYS : 30) * 24 * 3600 * 1000).toISOString()
    } : {}),
    createdDate: new Date().toISOString(),
    referralCode: generateUniqueReferralCode(db),
    referredByCode,
    emailVerified: !requiresEmailOtp
  };

  if (requiresEmailOtp) {
    issueEmailOtp(newUser);
  }

  db.users.push(newUser);

  if (consumedInvitation) {
    consumedInvitation.status = "ACCEPTED";
  }

  // Referral reward ladder: credit the REFERRING user, not the new signup. Only
  // AGENT/AGENCY_ADMIN/DEVELOPER_ADMIN referrers ever earn ad-boost credits - the only roles
  // that can spend one via POST /api/ad-charges - but successfulReferralsCount itself is
  // tracked for any referring role for basic stats visibility on GET /api/users/:id/referral-stats.
  if (referrer) {
    referrer.successfulReferralsCount = (referrer.successfulReferralsCount || 0) + 1;
    if (
      (referrer.role === UserRole.AGENT || referrer.role === UserRole.AGENCY_ADMIN || referrer.role === UserRole.DEVELOPER_ADMIN) &&
      referrer.successfulReferralsCount % REFERRALS_PER_BOOST_CREDIT === 0
    ) {
      referrer.bonusBoostCredits = (referrer.bonusBoostCredits || 0) + 1;
    }
  }

  writeDb(db);

  // Notify the referrer their code was redeemed - previously credited silently with no email
  // at all, so a referrer had no way to learn a referral converted short of checking their
  // own referral-stats page.
  if (referrer?.email) {
    const earnedBoost = referrer.bonusBoostCredits !== undefined &&
      (referrer.role === UserRole.AGENT || referrer.role === UserRole.AGENCY_ADMIN || referrer.role === UserRole.DEVELOPER_ADMIN) &&
      referrer.successfulReferralsCount! % REFERRALS_PER_BOOST_CREDIT === 0;
    sendMockEmail(
      referrer.email,
      "[Nerou Finder] Your referral just signed up!",
      generateNotificationEmailHtml(
        "Referral Signed Up",
        referrer.fullName,
        `<p><strong>${fullName}</strong> just joined Nerou Finder using your referral code. You now have <strong>${referrer.successfulReferralsCount}</strong> successful referral(s).</p>${
          earnedBoost ? `<p>You've earned a free ad-boost credit for reaching ${REFERRALS_PER_BOOST_CREDIT} referrals!</p>` : ""
        }`
      ),
      "referral_converted"
    );
    notifyUser(db, referrer.id, {
      type: "referral_converted",
      title: "Referral Signed Up",
      body: `${fullName} just joined Nerou Finder using your referral code.`
    });
    writeDb(db);
  }

  logAudit(userId, fullName, effectiveRole, "USER_SIGNUP", userId, "User", { email, viaInvitation: !!consumedInvitation, referredByCode });

  // An independent agent's application needs the team's review too (a company's request already emails the team above).
  if (agentType === AgentType.INDEPENDENT_AGENT) {
    sendAdminEmail(adminNewApplicationEmail({ name: fullName, kind: "AGENT", email, phone, planName: agentPlan?.name }), "application_agent");
  }

  // Unverified accounts get no JWT and no welcome email yet - both happen once
  // POST /api/auth/verify-otp confirms the code, which is the real completion of signup.
  if (requiresEmailOtp) {
    return res.json({ requiresVerification: true, email });
  }

  // FIX 9: welcome email to the new user themself - previously only admins were ever notified
  // (and only for org signups), the new user got nothing.
  sendOnboardingEmail(email, fullName, welcomeEmail({ gated: !!applicationStatus && applicationStatus !== ApplicationStatus.ACTIVE }), "welcome");

  // Issue JWT Token
  const token = jwt.sign(
    { id: newUser.id, email: newUser.email, role: newUser.role, fullName: newUser.fullName },
    JWT_SECRET,
    { expiresIn: "7d" }
  );

  res.json({ user: sanitizeUser(newUser), token });
});


// GET dynamic Locations from database
app.get("/api/locations", (req, res) => {
  const db = readDb();
  res.json(db.locations || []);
});

// Admin Manage Locations
const VALID_LOCATION_TYPES = ["COUNTRY", "MUNICIPALITY", "CITY", "AREA", "DISTRICT", "SUB_AREA"];
app.post("/api/admin/locations", (req, res) => {
  const { id, name, nameAr, type, parentId, latitude, longitude, seoSlug, isActive } = req.body;
  if (!name || typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ error: "name is required." });
  }
  if (!VALID_LOCATION_TYPES.includes(type)) {
    return res.status(400).json({ error: `type must be one of: ${VALID_LOCATION_TYPES.join(", ")}` });
  }
  const actor = getAuditActor(req);
  const db = readDb();
  if (!db.locations) db.locations = [];

  const isEdit = !!id;
  if (isEdit) {
    const idx = db.locations.findIndex(l => l.id === id);
    if (idx !== -1) {
      db.locations[idx] = {
        id,
        name,
        nameAr,
        type,
        parentId,
        latitude: latitude ? Number(latitude) : undefined,
        longitude: longitude ? Number(longitude) : undefined,
        seoSlug,
        isActive: isActive !== undefined ? !!isActive : true
      };
      writeDb(db);
      logAudit(actor.id, actor.name, actor.role, "EDIT_LOCATION", id, "Location", { name });
      return res.json({ success: true, location: db.locations[idx] });
    }
  }

  const newId = `loc-${Date.now()}`;
  const newLoc = {
    id: newId,
    name,
    nameAr,
    type,
    parentId,
    latitude: latitude ? Number(latitude) : undefined,
    longitude: longitude ? Number(longitude) : undefined,
    seoSlug: seoSlug || name.toLowerCase().replace(/\s+/g, "-"),
    isActive: true
  };
  db.locations.push(newLoc);
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "CREATE_LOCATION", newId, "Location", { name });
  res.json({ success: true, location: newLoc });
});

// Security-critical: this endpoint is intentionally public (unauthenticated) - the public
// storefront (VisitorExperience) uses it to resolve agent/org display names for anyone
// browsing, and it's also the data source for the admin Users directory. It must NEVER
// return the bcrypt password hash regardless of caller, which it previously did unconditionally.
// This list used to be public AND complete: anyone, signed in or not, got every account's email,
// phone, WhatsApp, referral code, role and verification state (and, mid-signup, the email code's hash).
// Now:
//   - a platform admin gets everyone (the admin console needs it);
//   - an agency or developer admin also gets full records for their own organisation (their team page);
//   - everyone else gets only the people the public pages show - verified professionals, or anyone
//     who has a published listing - and only the fields those pages read.
const PUBLIC_PROFILE_FIELDS = [
  "id", "fullName", "role", "orgId", "avatarUrl", "bio", "languages", "specialties",
  "verificationStatus", "agentType", "affiliatedAgencyName", "createdDate",
  "email", "phone", "whatsapp"
] as const;

export function publicUserProfile(u: Record<string, any>) {
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_PROFILE_FIELDS) if (u[k] !== undefined) out[k] = u[k];
  return out;
}

function viewerFromRequest(req: express.Request): { id: string; role: string } | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  try {
    const d = jwt.verify(header.split(" ")[1], JWT_SECRET) as any;
    return d?.id ? { id: d.id, role: d.role } : null;
  } catch {
    return null;
  }
}

app.get("/api/users", (req, res) => {
  const db = readDb();
  const viewer = viewerFromRequest(req);
  if (viewer && (viewer.role === UserRole.PLATFORM_ADMIN || viewer.role === UserRole.SUPER_ADMIN)) {
    return res.json(db.users.map(sanitizeUser));
  }
  const me = viewer ? db.users.find(u => u.id === viewer.id) : undefined;
  const myOrg = me && (me.role === UserRole.AGENCY_ADMIN || me.role === UserRole.DEVELOPER_ADMIN) ? me.orgId : undefined;
  const owners = new Set(db.properties.filter(p => isPublishedListing(p)).map(p => p.agentId));
  const professionals: string[] = [UserRole.AGENT, UserRole.AGENCY_ADMIN, UserRole.DEVELOPER_ADMIN];
  const isPublic = (u: (typeof db.users)[number]) =>
    owners.has(u.id) ||
    (professionals.includes(u.role) &&
      (u.role === UserRole.AGENT ? isAgentVerified(u, db.organizations) : u.verificationStatus === VerificationStatus.APPROVED) &&
      (!u.applicationStatus || u.applicationStatus === ApplicationStatus.ACTIVE));
  const result = db.users
    .filter(u => u.id === me?.id || (myOrg && u.orgId === myOrg) || isPublic(u))
    .map(u => (u.id === me?.id || (myOrg && u.orgId === myOrg) ? sanitizeUser(u) : publicUserProfile(u)));
  res.json(result);
});

// Update own profile (Agent/Agency/Developer "Save Profile Changes" forms), or any user if PLATFORM_ADMIN
app.patch("/api/users/:id", authMiddleware, (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const actor = authReq.user;
  if (!actor) return res.status(401).json({ error: "Access token missing or invalid." });
  if (actor.id !== id && actor.role !== UserRole.PLATFORM_ADMIN && actor.role !== UserRole.SUPER_ADMIN) {
    return res.status(403).json({ error: "You may only update your own profile." });
  }

  const db = readDb();
  const idx = db.users.findIndex(u => u.id === id);
  if (idx === -1) return res.status(404).json({ error: "User not found." });

  // Whitelist: profile fields only. Role, email, password, verificationStatus, and orgId
  // all have their own dedicated admin/auth endpoints and must not be changed here.
  const { fullName, phone, whatsapp, bio, languages, specialties, avatarUrl, affiliatedAgencyName } = req.body;
  const existing = db.users[idx] as any;
  if (fullName !== undefined) existing.fullName = fullName;
  if (phone !== undefined) existing.phone = phone;
  if (whatsapp !== undefined) existing.whatsapp = whatsapp;
  if (bio !== undefined) existing.bio = bio;
  if (languages !== undefined) existing.languages = languages;
  if (specialties !== undefined) existing.specialties = specialties;
  if (avatarUrl !== undefined) existing.avatarUrl = avatarUrl;
  if (affiliatedAgencyName !== undefined) existing.affiliatedAgencyName = affiliatedAgencyName;

  writeDb(db);

  logAudit(actor.id, actor.fullName, actor.role, "UPDATE_USER_PROFILE", id, "User", { fullName, phone, whatsapp });

  if (existing.email) {
    sendMockEmail(
      existing.email,
      "[Nerou Finder] Your Profile Was Updated",
      generateNotificationEmailHtml(
        "Profile Updated",
        existing.fullName,
        `<p>Your account profile was just updated. If you did not make this change, please contact support immediately.</p>`
      ),
      "profile_updated"
    );
  }

  res.json({ success: true, user: sanitizeUser(db.users[idx]) });
});

// Referral Program: a user's own referral code + reward progress. Self-or-admin scoped,
// same pattern as PATCH /api/users/:id above - no one else's referral stats are exposed.
app.get("/api/users/:id/referral-stats", authMiddleware, (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const actor = authReq.user;
  if (!actor) return res.status(401).json({ error: "Access token missing or invalid." });
  if (actor.id !== id && actor.role !== UserRole.PLATFORM_ADMIN && actor.role !== UserRole.SUPER_ADMIN) {
    return res.status(403).json({ error: "You may only view your own referral stats." });
  }

  const db = readDb();
  const user = db.users.find(u => u.id === id);
  if (!user) return res.status(404).json({ error: "User not found." });

  res.json({
    referralCode: user.referralCode || null,
    successfulReferralsCount: user.successfulReferralsCount || 0,
    bonusBoostCredits: user.bonusBoostCredits || 0
  });
});

// Mark the first-time onboarding tour as seen (or replay-eligible) for the caller's own
// account. Deliberately a separate tiny endpoint rather than folding this into the general
// profile PATCH above - that endpoint fires an "Your Profile Was Updated" notification email
// on every call, which would be a confusing email to send just because someone dismissed a
// UI tour or clicked "Show me the tour again".
app.post("/api/users/:id/onboarding-tour-seen", authMiddleware, (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const actor = authReq.user;
  if (!actor) return res.status(401).json({ error: "Access token missing or invalid." });
  if (actor.id !== id) {
    return res.status(403).json({ error: "You may only update your own onboarding tour state." });
  }

  const db = readDb();
  const idx = db.users.findIndex(u => u.id === id);
  if (idx === -1) return res.status(404).json({ error: "User not found." });

  const { seen, version } = req.body as { seen?: boolean; version?: unknown };
  (db.users[idx] as any).hasSeenOnboardingTour = seen !== false;
  // Which edition of the tour the person has now seen. Lets us show a short "what's new" tour to
  // people who finished an older one when new features ship. Only ever moves forward.
  if (typeof version === "number" && Number.isInteger(version) && version >= 1 && version <= 1000 && seen !== false) {
    const current = Number((db.users[idx] as any).onboardingTourVersion) || 0;
    (db.users[idx] as any).onboardingTourVersion = Math.max(current, version);
  }
  writeDb(db);

  res.json({
    success: true,
    hasSeenOnboardingTour: (db.users[idx] as any).hasSeenOnboardingTour,
    onboardingTourVersion: (db.users[idx] as any).onboardingTourVersion ?? 0,
  });
});

// Change own password. A user may only change their own password - never another user's,
// even a PLATFORM_ADMIN (admin password resets, if ever needed, are a separate concern).
app.post("/api/users/:id/change-password", authMiddleware, (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const actor = authReq.user;
  if (!actor) return res.status(401).json({ error: "Access token missing or invalid." });
  if (actor.id !== id) {
    return res.status(403).json({ error: "You may only change your own password." });
  }

  const { currentPassword, newPassword } = req.body as { currentPassword?: string; newPassword?: string };
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "Current and new password are required." });
  }

  const db = readDb();
  const idx = db.users.findIndex(u => u.id === id);
  if (idx === -1) return res.status(404).json({ error: "User not found." });
  const user = db.users[idx];

  if (!user.password || !bcrypt.compareSync(currentPassword, user.password)) {
    return res.status(401).json({ error: "Current password is incorrect." });
  }

  if (newPassword.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters long." });
  }

  (user as any).password = bcrypt.hashSync(newPassword, 10);
  writeDb(db);

  logAudit(actor.id, actor.fullName, actor.role as UserRole, "CHANGE_PASSWORD", id, "User", {});

  if (user.email) {
    sendMockEmail(
      user.email,
      "[Nerou Finder] Your Password Was Changed",
      generateNotificationEmailHtml(
        "Password Changed",
        user.fullName,
        `<p>Your account password was just changed. If you did not make this change, please contact support immediately.</p>`
      ),
      "security_password_changed"
    );
  }

  res.json({ success: true });
});

// Properties API
app.get("/api/properties", (req, res) => {
  const db = readDb();
  let properties = db.properties;

  // Search filter implementation
  const {
    city,
    district,
    propertyType,
    transactionType,
    minPrice,
    maxPrice,
    bedrooms,
    bathrooms,
    minBedrooms,
    minBathrooms,
    minArea,
    furnished,
    priceReduced,
    listedWithinDays,
    belowMarket,
    bounds,
    verifiedOnly,
    orgId,
    searchQuery,
    includeAllStatuses
  } = req.query;

  // FIX 1: public/search callers only ever see live listings by default - Sold/Rented/Draft/
  // Suspended listings used to leak into every search result because this filter didn't
  // exist. Agent/agency/admin dashboards pass includeAllStatuses=true to see their full
  // history (own listings in every status) instead.
  if (includeAllStatuses !== "true") {
    properties = properties.filter(p => p.listingStatus === ListingStatus.PUBLISHED);
  }

  if (city) {
    properties = properties.filter(p => (p.city || "").toLowerCase() === (city as string).toLowerCase());
  }
  if (district) {
    // one district, or several (an area together with the districts under it: ?district=The Pearl&district=Porto Arabia)
    const wanted = (Array.isArray(district) ? district : [district]).map(d => String(d).toLowerCase());
    // the same place written another way ("Alwaab", or its Arabic name) counts as that place
    const wantedSlugs = new Set(wanted.map(d => canonicalAreaSlug(d)).filter(Boolean));
    properties = properties.filter(p => wanted.includes((p.district || "").toLowerCase()) || wantedSlugs.has(canonicalAreaSlug(p.district || "")));
  }
  if (propertyType) {
    properties = properties.filter(p => p.propertyType === propertyType);
  }
  if (transactionType) {
    properties = properties.filter(p => p.transactionType === transactionType);
  }
  if (minPrice) {
    properties = properties.filter(p => p.price >= Number(minPrice));
  }
  if (maxPrice) {
    properties = properties.filter(p => p.price <= Number(maxPrice));
  }
  if (bedrooms) {
    properties = properties.filter(p => p.bedrooms === Number(bedrooms));
  }
  if (bathrooms) {
    properties = properties.filter(p => p.bathrooms === Number(bathrooms));
  }
  // "N or more", the way portals filter beds and baths (the exact-match params above are kept for older callers)
  if (minBedrooms !== undefined && Number.isFinite(Number(minBedrooms)) && String(minBedrooms) !== "") {
    properties = properties.filter(p => p.bedrooms >= Number(minBedrooms));
  }
  if (minBathrooms !== undefined && Number.isFinite(Number(minBathrooms)) && String(minBathrooms) !== "") {
    properties = properties.filter(p => p.bathrooms >= Number(minBathrooms));
  }
  if (minArea) {
    properties = properties.filter(p => p.area >= Number(minArea));
  }
  if (furnished) {
    properties = properties.filter(p => p.furnished === furnished);
  }
  // listings whose price has recently come down, and listings published in the last N days
  if (priceReduced === "true") {
    properties = properties.filter(p => priceDrop(p) !== null);
  }
  if (listedWithinDays !== undefined && Number(listedWithinDays) > 0) {
    const limit = Number(listedWithinDays);
    properties = properties.filter(p => {
      const days = listedDaysAgo(p.createdDate);
      return days !== null && days <= limit;
    });
  }
  if (verifiedOnly === "true") {
    properties = properties.filter(p => p.verificationStatus === VerificationStatus.APPROVED);
  }
  if (orgId) {
    properties = properties.filter(p => p.orgId === orgId);
  }
  if (searchQuery) {
    const q = (searchQuery as string).toLowerCase();
    properties = properties.filter(
      p =>
        (p.title || "").toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q) ||
        (p.city || "").toLowerCase().includes(q) ||
        (p.district || "").toLowerCase().includes(q)
    );
  }

  // Smart Budget Pacing for Featured campaigns: among AdCharge type FEATURED whose
  // billingPeriod covers today (i.e. equals the current "YYYY-MM" period - see
  // getCurrentBillingPeriod() below, and not yet rolled into an expired past period), rotate
  // which one gets "front of queue" placement so whichever org boosted first doesn't
  // permanently win the top slot. Rotation key is the current hour-of-day, cycled modulo the
  // number of active Featured listings - deterministic within an hour, and over a full day
  // every active Featured listing gets roughly equal time at the front. Purely additive: it
  // only affects relative order among Featured listings and does not change whether a
  // non-Featured listing shows up.
  const currentBillingPeriodForRotation = getCurrentBillingPeriod();
  const activeFeaturedPropertyIds = Array.from(
    new Set(
      (db.adCharges || [])
        .filter(c => c.type === "FEATURED" && c.billingPeriod === currentBillingPeriodForRotation)
        .map(c => c.propertyId)
    )
  ).sort(); // stable base order (by id) before the hourly rotation offset is applied
  const rotationOffset = activeFeaturedPropertyIds.length > 0 ? new Date().getHours() % activeFeaturedPropertyIds.length : 0;
  const rotatedFeaturedIds = [
    ...activeFeaturedPropertyIds.slice(rotationOffset),
    ...activeFeaturedPropertyIds.slice(0, rotationOffset)
  ];
  const featuredRotationRank = new Map(rotatedFeaturedIds.map((id, i) => [id, i]));

  // Modest default-ranking penalty: no explicit sort is requested here (callers - the public
  // search UI, agent/agency/developer dashboards - each apply their own further sort on top of
  // this order), so the existing implicit order is "whatever the filters above produced" (most
  // recently created first, since properties are unshifted on creation). Additively layer two
  // rules on top: (1) currently-active Featured listings rotate to the front, taking turns per
  // the hourly rotation above; (2) listings sitting in the "Availability Unconfirmed" window
  // (21+ days since lastConfirmedAvailableDate, see Property.lastConfirmedAvailableDate) are
  // stable-sorted just behind everything else - without touching relative order within groups.
  properties = properties
    .map((p, idx) => ({
      p,
      idx,
      featuredRank: featuredRotationRank.has(p.id) ? (featuredRotationRank.get(p.id) as number) : -1,
      penalized: getAvailabilityStaleDays(p.lastConfirmedAvailableDate || p.createdDate) >= AVAILABILITY_UNCONFIRMED_DAYS
    }))
    .sort((a, b) => {
      const aFeatured = a.featuredRank !== -1;
      const bFeatured = b.featuredRank !== -1;
      if (aFeatured !== bFeatured) return aFeatured ? -1 : 1;
      if (aFeatured && bFeatured && a.featuredRank !== b.featuredRank) return a.featuredRank - b.featuredRank;
      return a.penalized === b.penalized ? a.idx - b.idx : a.penalized ? 1 : -1;
    })
    .map(x => x.p);

  // Where each result's price stands against the market (computed over the whole catalogue, so a filtered list still
  // compares against everything); "belowMarket=true" keeps only the ones at least 10% under the median.
  const positions = computeMarketPositions(db.properties);
  if (belowMarket === "true") {
    properties = properties.filter(p => isBelowMarket(positions.get(p.id)));
  }
  properties = properties.map(p => (positions.has(p.id) ? { ...p, marketPosition: positions.get(p.id) } : p));

  // "Search this area" on the map: "bounds=south,west,north,east" keeps only the listings whose agent placed an exact pin
  // inside the box. A listing without a real pin is never matched by its placeholder spot.
  if (bounds !== undefined) {
    const box = parseBounds(bounds);
    if (!box) return res.status(400).json({ error: "bounds must be south,west,north,east" });
    properties = properties.filter(p => hasExactPin(p) && inBounds({ latitude: p.latitude, longitude: p.longitude }, box));
  }

  // Optional, backward-compatible pagination - only applied when the caller explicitly asks
  // for it via ?limit=, so every existing caller that expects the full array back keeps
  // working unchanged. Without this an ever-growing catalog had no way to cap response size.
  const { limit, offset } = req.query;
  if (limit !== undefined) {
    const limitNum = Math.max(0, Number(limit)) || 0;
    const offsetNum = Math.max(0, Number(offset)) || 0;
    const total = properties.length;
    properties = properties.slice(offsetNum, offsetNum + limitNum);
    return res.json({ items: properties, total, limit: limitNum, offset: offsetNum });
  }

  res.json(properties);
});

// -----------------------------------------------------------------------------
// DISTRICT MARKET PRICE INDEX
// -----------------------------------------------------------------------------
// Below this many listings in a district+transactionType group, there isn't enough data to
// report an average/median at all - reporting one from a single (or zero) data point would be
// misleading rather than merely imprecise, so stats are reported as null instead.
const MARKET_INDEX_MIN_SAMPLE = 2;
// Below this (but at/above MARKET_INDEX_MIN_SAMPLE), stats ARE computed and returned, but
// flagged lowConfidence so callers can visually hedge them - a handful of listings can still
// swing an average/median wildly even though it's technically not a divide-by-zero case.
const MARKET_INDEX_LOW_CONFIDENCE_THRESHOLD = 5;

// Coarse RENT/SALE bucketing for the market index - the underlying TransactionType enum has
// six values (see src/types.ts) but the market index groups by the two ways buyers actually
// compare pricing. OFF_PLAN/COMMERCIAL_SALE/LAND_SALE all bucket as SALE since they're each a
// one-time purchase price rather than a recurring rent; COMMERCIAL_LEASE buckets as RENT for
// the same reason. Returns null (excluded from the index) for any future enum value this
// mapping hasn't been extended to cover, rather than silently mis-bucketing it.
function getMarketIndexBucket(transactionType: TransactionType): "RENT" | "SALE" | null {
  switch (transactionType) {
    case TransactionType.FOR_RENT:
    case TransactionType.COMMERCIAL_LEASE:
      return "RENT";
    case TransactionType.FOR_SALE:
    case TransactionType.OFF_PLAN:
    case TransactionType.COMMERCIAL_SALE:
    case TransactionType.LAND_SALE:
      return "SALE";
    default:
      return null;
  }
}

export interface MarketIndexGroup {
  district: string;
  city: string;
  transactionType: "RENT" | "SALE";
  listingCount: number;
  avgPricePerSqm: number | null;
  medianPrice: number | null;
  lowConfidence: boolean;
}

// Pure derived computation over currently-PUBLISHED properties - deliberately not a persisted
// table (see the module docstring at the top of server-db.ts's DatabaseState for why: this is
// fully derivable from Property rows already stored, so a second copy would just be another
// thing to keep in sync). Shared by GET /api/market-index (arbitrary district/city filter) and
// GET /api/areas/:slug (one specific curated area guide's live stats), so the aggregation math
// only lives in one place.
function computeMarketIndexGroups(properties: Property[], filters: { district?: string; city?: string }): MarketIndexGroup[] {
  // "Live" mirrors GET /api/properties's own default (no includeAllStatuses=true) - only
  // listings a visitor could actually find and inquire about today count toward the index.
  // A listing with no district or city cannot be placed in an area, so it is skipped (it used to crash this whole endpoint).
  const live = properties.filter(p => p.listingStatus === ListingStatus.PUBLISHED && !!p.district && !!p.city);

  const districtFilter = filters.district?.trim().toLowerCase();
  const cityFilter = filters.city?.trim().toLowerCase();

  const filtered = live.filter(p => {
    if (districtFilter && p.district.toLowerCase() !== districtFilter) return false;
    if (cityFilter && p.city.toLowerCase() !== cityFilter) return false;
    return true;
  });

  // Group by district + city (case-insensitive key, original casing kept for display) + the
  // RENT/SALE bucket above.
  const groups = new Map<
    string,
    { district: string; city: string; transactionType: "RENT" | "SALE"; prices: number[]; pricesPerSqm: number[] }
  >();

  for (const p of filtered) {
    const bucket = getMarketIndexBucket(p.transactionType);
    if (!bucket) continue;
    if (!p.area || p.area <= 0 || !p.price || p.price <= 0) continue; // guards against divide-by-zero / garbage data

    const key = `${p.district.toLowerCase()}|${p.city.toLowerCase()}|${bucket}`;
    let g = groups.get(key);
    if (!g) {
      g = { district: p.district, city: p.city, transactionType: bucket, prices: [], pricesPerSqm: [] };
      groups.set(key, g);
    }
    g.prices.push(p.price);
    g.pricesPerSqm.push(p.price / p.area); // Property.area is always stored in square meters (sizeUnit is a display-only toggle)
  }

  const result: MarketIndexGroup[] = [];
  for (const g of groups.values()) {
    const count = g.prices.length;
    const hasStats = count >= MARKET_INDEX_MIN_SAMPLE;

    const sortedPrices = [...g.prices].sort((a, b) => a - b);
    const mid = Math.floor(sortedPrices.length / 2);
    const median =
      sortedPrices.length % 2 !== 0
        ? sortedPrices[mid]
        : (sortedPrices[mid - 1] + sortedPrices[mid]) / 2;
    const avgPerSqm = g.pricesPerSqm.reduce((a, b) => a + b, 0) / g.pricesPerSqm.length;

    result.push({
      district: g.district,
      city: g.city,
      transactionType: g.transactionType,
      listingCount: count,
      avgPricePerSqm: hasStats ? Math.round(avgPerSqm * 100) / 100 : null,
      medianPrice: hasStats ? Math.round(median) : null,
      lowConfidence: count < MARKET_INDEX_LOW_CONFIDENCE_THRESHOLD
    });
  }

  // Highest listing count first - the ordering the frontend's no-filter "top districts"
  // overview wants without having to re-sort client-side.
  result.sort((a, b) => b.listingCount - a.listingCount);
  return result;
}

// GET /api/market-index - public, no auth required (same reasoning as public property
// search: this is meant to be discoverable/shareable). Optional ?district=&city= narrow the
// grouping to one specific location; omitted, every district currently carrying at least one
// live listing is returned, sorted by listing count.
app.get("/api/market-index", (req, res) => {
  const db = readDb();
  const { district, city } = req.query as { district?: string; city?: string };
  const groups = computeMarketIndexGroups(db.properties, { district, city });
  res.json({
    generatedAt: new Date().toISOString(),
    filters: { district: district || null, city: city || null },
    minSampleSize: MARKET_INDEX_MIN_SAMPLE,
    lowConfidenceThreshold: MARKET_INDEX_LOW_CONFIDENCE_THRESHOLD,
    groups
  });
});

// -----------------------------------------------------------------------------
// AREA GUIDE SEO CONTENT PAGES
// -----------------------------------------------------------------------------
// GET /api/areas - directory listing (id/slug/title only) for the Area Guides directory page.
// Public, no auth - this is curated marketing/SEO content, not user data.
app.get("/api/areas", (req, res) => {
  res.json(
    AREA_GUIDES.map(g => ({
      id: g.id,
      slug: g.slug,
      title: g.title,
      titleAr: g.titleAr,
      cityLabel: g.cityLabel,
      cityLabelAr: g.cityLabelAr
    }))
  );
});

// GET /api/areas/:slug - one full curated guide plus its LIVE market stats, reusing the exact
// same computeMarketIndexGroups() aggregation GET /api/market-index uses (never duplicated).
app.get("/api/areas/:slug", (req, res) => {
  const guide = getAreaGuideBySlug(req.params.slug);
  if (!guide) {
    return res.status(404).json({ error: "Area guide not found." });
  }

  const db = readDb();
  const marketStats = computeMarketIndexGroups(db.properties, { district: guide.district });
  const liveListingCount = db.properties.filter(
    p => p.listingStatus === ListingStatus.PUBLISHED && (p.district || "").toLowerCase() === guide.district.toLowerCase()
  ).length;

  res.json({
    ...guide,
    liveListingCount,
    marketStats
  });
});

// Single Property Detail
app.get("/api/properties/:id", (req, res) => {
  const db = readDb();
  const property = db.properties.find(p => p.id === req.params.id);
  if (!property) {
    return res.status(404).json({ error: "Property not found" });
  }
  res.json(property);
});

// How many live listings each city and each district has, so the search boxes can say "Doha (20)". Public; counts only
// what a visitor could find.
app.get("/api/search/facets", (req, res) => {
  const db = readDb();
  const cities = new Map<string, { name: string; count: number }>();
  const districts = new Map<string, { city: string; name: string; count: number }>();
  for (const p of db.properties) {
    if (p.listingStatus !== ListingStatus.PUBLISHED || p.verificationStatus !== VerificationStatus.APPROVED) continue;
    const city = (p.city || "").trim();
    const district = (p.district || "").trim();
    if (city) {
      const c = cities.get(city.toLowerCase()) || { name: city, count: 0 };
      c.count += 1;
      cities.set(city.toLowerCase(), c);
    }
    if (city && district) {
      const key = `${city.toLowerCase()}|${district.toLowerCase()}`;
      const d = districts.get(key) || { city, name: district, count: 0 };
      d.count += 1;
      districts.set(key, d);
    }
  }
  res.json({
    cities: [...cities.values()].sort((a, b) => b.count - a.count),
    districts: [...districts.values()].sort((a, b) => b.count - a.count)
  });
});

// "What is my property worth?": an estimate worked out only from the live listings (src/lib/valuation.ts), plus the verified
// agents who have the most live listings in that district, for the owner to talk to. Public; nothing is stored.
app.post("/api/valuation", publicWriteRateLimiter, (req, res) => {
  const checked = validateValuationInput((req.body || {}) as Record<string, unknown>);
  if ("error" in checked) return res.status(400).json({ error: checked.error });
  const db = readDb();
  const result = estimateValue(checked.value, db.properties);

  const city = checked.value.city.trim().toLowerCase();
  const district = checked.value.district.trim().toLowerCase();
  const counts = new Map<string, number>();
  for (const p of db.properties) {
    if (p.listingStatus !== ListingStatus.PUBLISHED || p.verificationStatus !== VerificationStatus.APPROVED) continue;
    if ((p.city || "").trim().toLowerCase() !== city || (p.district || "").trim().toLowerCase() !== district) continue;
    counts.set(p.agentId, (counts.get(p.agentId) || 0) + 1);
  }
  const agents = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, listings]) => ({ user: db.users.find(u => u.id === id), listings }))
    .filter(x => x.user && x.user.role === UserRole.AGENT && isAgentVerified(x.user, db.organizations))
    .slice(0, 3)
    .map(({ user, listings }) => ({
      id: user!.id,
      fullName: user!.fullName,
      avatarUrl: user!.avatarUrl,
      company: db.organizations.find(o => o.id === user!.orgId)?.name,
      listings
    }));
  const performance = computeAgentPerformance(db);
  res.json({ result, agents: agents.map(a => ({ ...a, performance: performance[a.id] })) });
});

// "Is this price fair?": a verdict on a price someone was offered, from the live listings (src/lib/priceCheck.ts). Public; nothing
// is stored. Also returns the address of the area's price report when one exists, so the answer can link to the evidence.
const priceCheckRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 90,
  message: { error: "Too many checks. Please try again in a few minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});
app.post("/api/price-check", priceCheckRateLimiter, (req, res) => {
  const checked = validatePriceCheckInput((req.body || {}) as Record<string, unknown>);
  if ("error" in checked) return res.status(400).json({ error: checked.error });
  const db = readDb();
  const result = checkPrice(checked.value, db.properties);
  const slug = canonicalAreaSlug(checked.value.district);
  const report = findReport(buildPriceReports(db.properties, db.locations), checked.value.deal, slug);
  res.json({ result, reportPath: report ? reportPath(checked.value.deal, slug) : null });
});

// The numbers behind a price report page, for the app's own view of it (the server also renders the same page as HTML for search engines).
app.get("/api/price-reports/:deal/:slug", (req, res) => {
  const deal = req.params.deal === "rent" ? "RENT" : req.params.deal === "sale" ? "SALE" : null;
  if (!deal) return res.status(404).json({ error: "Report not found." });
  const db = readDb();
  const reports = buildPriceReports(db.properties, db.locations);
  const report = findReport(reports, deal, req.params.slug);
  if (!report) return res.status(404).json({ error: "Report not found." });
  const cheapestIds = new Set(report.cheapest.map(c => c.id));
  res.json({
    report,
    country: findReport(reports, deal, COUNTRY_SLUG) || null,
    parent: report.segment && report.areaSlug ? findReport(reports, deal, report.areaSlug) || null : null,
    areas: reports.filter(r => r.deal === deal && r.scope === "area" && r.slug !== report.slug).sort((a, b) => b.count - a.count).slice(0, 12)
      .map(r => ({ slug: r.slug, district: r.district, districtAr: r.districtAr, median: r.median, count: r.count })),
    counterpart: findReport(reports, deal === "RENT" ? "SALE" : "RENT", report.slug) ? reportPath(deal === "RENT" ? "SALE" : "RENT", report.slug) : null,
    listings: db.properties.filter(p => cheapestIds.has(p.id))
  });
});

// Reply-speed badges ("Replies within an hour", "Top agent"), worked out from the enquiries the platform already records
// (src/lib/agentPerformance.ts). Only agents who earned a badge appear; no contact details or lead data leave the server.
function computeAgentPerformance(db: ReturnType<typeof readDb>) {
  const live = new Map<string, number>();
  for (const p of db.properties) {
    if (p.listingStatus !== ListingStatus.PUBLISHED || p.verificationStatus !== VerificationStatus.APPROVED) continue;
    live.set(p.agentId, (live.get(p.agentId) || 0) + 1);
  }
  const agents = db.users
    .filter(u => u.role === UserRole.AGENT)
    .map(u => ({ id: u.id, verified: isAgentVerified(u, db.organizations), liveListings: live.get(u.id) || 0 }));
  // an enquiry a person added by hand is not one that came in through the platform
  return publicAgentPerformance(db.leads.filter(l => !l.addedManually), agents);
}

app.get("/api/agents/performance", (_req, res) => {
  res.json(computeAgentPerformance(readDb()));
});

// ---------------------------------------------------------------------------------------------
// Public profile pages (/agents/:slug, /agencies/:slug) and the share kit that sends people to them.
// What a page shows is assembled by src/lib/publicProfile.ts from data that is already public; the counters below are
// private to the owner (see GET /api/me/share-stats).
// ---------------------------------------------------------------------------------------------
const isProfileKind = (k: string): k is ProfileKind => k === "agents" || k === "agencies";

app.get("/api/public/profile/:kind/:slug", (req, res) => {
  const { kind, slug } = req.params;
  if (!isProfileKind(kind)) return res.status(404).json({ error: "Profile not found." });
  const db = readDb();
  const profile = buildPublicProfile(db, kind, slug, computeAgentPerformance(db));
  if (!profile) return res.status(404).json({ error: "Profile not found." });
  res.json(profile);
});

// ---------------------------------------------------------------------------------------------
// Pictures for other websites (src/lib/badges.ts): /badge/agents/<slug>.svg, /badge/agencies/<slug>.svg and
// /badge/price/rent-<area>.svg or sale-<area>.svg. Drawn from the data of the moment; nothing private is in them.
// ---------------------------------------------------------------------------------------------
app.get("/badge/:kind/:file", (req, res) => {
  const { kind, file } = req.params;
  if (!file.endsWith(".svg")) return res.status(404).type("text").send("Not found");
  const name = file.slice(0, -4);
  const lang = req.query.lang === "ar" ? "ar" : "en";
  const db = readDb();
  let svg: string | null = null;
  if (isProfileKind(kind)) {
    const profile = buildPublicProfile(db, kind, name, computeAgentPerformance(db));
    if (profile) svg = profileBadgeSvg(profile.verified, lang);
  } else if (kind === "price") {
    const m = /^(rent|sale)-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(name);
    const report = m ? findReport(buildPriceReports(db.properties, db.locations), m[1] === "rent" ? "RENT" : "SALE", m[2]) : undefined;
    if (report) {
      svg = priceBadgeSvg({ deal: report.deal, area: lang === "ar" ? report.districtAr : report.district, figure: qar(roundedFigure(report.deal, report.median)), count: report.count, updated: report.updated }, lang);
    }
  }
  if (!svg) return res.status(404).type("text").send("Not found");
  res.set({ "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=3600", "Cross-Origin-Resource-Policy": "cross-origin" }).send(svg);
});

// A refresh or a bot loop must not inflate the numbers: the same visitor is counted once per page per half hour.
const VISIT_DEDUP_MS = 30 * 60 * 1000;
const recentVisits = new Map<string, number>();
function isFreshVisit(key: string, now = Date.now()): boolean {
  if (recentVisits.size > 5000) for (const [k, t] of recentVisits) if (now - t > VISIT_DEDUP_MS) recentVisits.delete(k);
  const last = recentVisits.get(key);
  if (last !== undefined && now - last < VISIT_DEDUP_MS) return false;
  recentVisits.set(key, now);
  return true;
}
const visitRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: { error: "Too many requests. Please try again in a few minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

app.post("/api/public/profile/:kind/:id/visit", visitRateLimiter, (req, res) => {
  const { kind, id } = req.params;
  if (!isProfileKind(kind)) return res.status(404).json({ error: "Profile not found." });
  const db = readDb();
  if (kind === "agents") {
    const u = db.users.find(x => x.id === id);
    if (!u || !isPublicAgent(u, db)) return res.status(404).json({ error: "Profile not found." });
    if (isFreshVisit(`${req.ip}|agent|${id}`)) { u.profileViewsByDay = bumpDay(u.profileViewsByDay, Date.now()); writeDb(db); }
  } else {
    const o = db.organizations.find(x => x.id === id);
    if (!o || !isPublicOrg(o, db)) return res.status(404).json({ error: "Profile not found." });
    if (isFreshVisit(`${req.ip}|org|${id}`)) { o.profileViewsByDay = bumpDay(o.profileViewsByDay, Date.now()); writeDb(db); }
  }
  res.json({ success: true });
});

// A visit that came through a shared listing link (the link carries ?sh=1).
app.post("/api/properties/:id/share-visit", visitRateLimiter, (req, res) => {
  const db = readDb();
  const property = db.properties.find(p => p.id === req.params.id);
  if (!property || !isPublishedListing(property)) return res.status(404).json({ error: "Property not found" });
  if (isFreshVisit(`${req.ip}|share|${property.id}`)) { property.shareVisitsByDay = bumpDay(property.shareVisitsByDay, Date.now()); writeDb(db); }
  res.json({ success: true });
});

// The owner's own numbers: visits to their page and visitors that came through the links they shared (last 30 days).
app.get("/api/me/share-stats", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(401).json({ error: "Not signed in." });
  let kind: ProfileKind;
  let slug: string;
  let profileViewsByDay: Record<string, number> | undefined;
  let listings: typeof db.properties;
  if (actor.role === UserRole.AGENT) {
    kind = "agents";
    slug = agentSlug(actor);
    profileViewsByDay = actor.profileViewsByDay;
    listings = db.properties.filter(p => p.agentId === actor.id);
  } else if ((actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN) && actor.orgId) {
    const org = db.organizations.find(o => o.id === actor.orgId);
    if (!org) return res.status(404).json({ error: "Organization not found." });
    kind = "agencies";
    slug = orgSlug(org);
    profileViewsByDay = org.profileViewsByDay;
    listings = db.properties.filter(p => p.orgId === org.id);
  } else {
    return res.status(403).json({ error: "Only agents and agencies have a public page." });
  }
  res.json({
    kind,
    slug,
    path: profilePath(kind, slug),
    ...buildShareStats({ profileViewsByDay, listings: listings.map(p => ({ id: p.id, title: p.title, viewsByDay: p.viewsByDay, shareVisitsByDay: p.shareVisitsByDay })), now: Date.now() })
  });
});

// How this listing's price per square metre compares with the other live listings in its district (see
// src/lib/marketComparison.ts). Public like the listing itself; it only reads what a visitor can already see.
app.get("/api/properties/:id/market-comparison", (req, res) => {
  const db = readDb();
  const property = db.properties.find(p => p.id === req.params.id);
  if (!property) return res.status(404).json({ error: "Property not found" });
  res.json(compareWithMarket(property, db.properties));
});

// FIX 8: real view tracking. `fingerprint` is a stable per-browser id the client generates
// once and persists in localStorage - not a security identifier, just a dedup key. A view is
// "unique" if this fingerprint hasn't been seen for this listing in the last 30 minutes;
// recentViewers is continuously pruned to that same window so it never grows unbounded.
const VIEW_DEDUP_WINDOW_MS = 30 * 60 * 1000;
app.post("/api/properties/:id/view", (req, res) => {
  const db = readDb();
  const property = db.properties.find(p => p.id === req.params.id);
  if (!property) return res.status(404).json({ error: "Property not found" });

  const { fingerprint } = req.body as { fingerprint?: string };
  const now = Date.now();

  if (!property.recentViewers) property.recentViewers = [];
  property.recentViewers = property.recentViewers.filter(v => now - v.ts < VIEW_DEDUP_WINDOW_MS);

  const isUnique = !fingerprint || !property.recentViewers.some(v => v.fingerprint === fingerprint);
  if (fingerprint) property.recentViewers.push({ fingerprint, ts: now });

  property.views = (property.views || 0) + 1;
  if (isUnique) property.uniqueViews = (property.uniqueViews || 0) + 1;

  const today = new Date().toISOString().split("T")[0];
  if (!property.viewsByDay) property.viewsByDay = {};
  property.viewsByDay[today] = (property.viewsByDay[today] || 0) + 1;

  writeDb(db);
  res.json({ success: true, views: property.views, uniqueViews: property.uniqueViews });
});

// Get correct WhatsApp contact number for property (agent specific with fallback to platform default)
app.get("/api/properties/:id/whatsapp-number", (req, res) => {
  const db = readDb();
  const property = db.properties.find(p => p.id === req.params.id);
  if (!property) {
    return res.status(404).json({ error: "Property not found" });
  }
  const agent = db.users.find(u => u.id === property.agentId);
  const org = property.orgId ? db.organizations.find(o => o.id === property.orgId) : undefined;

  // The listing's agent first (WhatsApp number, else phone), then its organisation, then the
  // platform default. Every candidate is normalised to international digits for wa.me.
  const cleanedPhone = firstUsableNumber([
    agent?.whatsapp, agent?.phone, org?.whatsapp, org?.phone,
    db.aiConfig?.whatsappDefaultNumber, "97433334444"
  ]);

  res.json({ whatsappNumber: cleanedPhone });
});

// Get the real assigned agent/agency identity for a property (name, photo, verification, contact
// number) so the frontend never has to fabricate a display name or license for the contact card
// and PDF brochure.
app.get("/api/properties/:id/agent-info", (req, res) => {
  const db = readDb();
  const property = db.properties.find(p => p.id === req.params.id);
  if (!property) {
    return res.status(404).json({ error: "Property not found" });
  }

  const agent = db.users.find(u => u.id === property.agentId);
  const org = property.orgId ? db.organizations.find(o => o.id === property.orgId) : undefined;

  // WhatsApp-first number, with the platform default as a last resort (what the WhatsApp button uses).
  const cleanedPhone = firstUsableNumber([
    agent?.whatsapp, agent?.phone, org?.whatsapp, org?.phone,
    db.aiConfig?.whatsappDefaultNumber, "97433334444"
  ]);
  // A phone CALL goes to the voice number first and never to a placeholder: "" means there is no
  // number to dial, and the Call buttons say so instead of ringing a stranger.
  const callNumber = firstUsableNumber([agent?.phone, agent?.whatsapp, org?.phone, org?.whatsapp]);

  res.json({
    agentName: agent ? agent.fullName : null,
    agentPhotoUrl: listingFace({ isAgent: agent?.role === UserRole.AGENT, avatarUrl: agent?.avatarUrl, logoUrl: org?.logoUrl }),
    orgName: org ? org.name : null,
    phone: cleanedPhone,
    callNumber,
    isVerifiedAgent: agent ? isAgentVerified(agent, db.organizations) : false,
    hasAssignedAgent: !!agent,
    // FIX 4: real agency name instead of a generic "Nerou Verified Consultant" claim.
    verifiedBadgeLabel: agent && isAgentVerified(agent, db.organizations)
      ? getVerifiedBadgeLabel(agent, org?.name, false)
      : null,
    verifiedBadgeLabelAr: agent && isAgentVerified(agent, db.organizations)
      ? getVerifiedBadgeLabel(agent, org?.name, true)
      : null
  });
});

// Create/Update Property (SaaS Agent/Agency Admin/Developer workspace action)
/**
 * Qatar regulation gate: an INDEPENDENT_AGENT must have the licensed agency's authorization letter approved before any listing of theirs
 * goes live. Returns the reason publishing is blocked, or null when it is allowed. (An agent under an agency, an org admin or an admin
 * is covered by the organization's own verification.) Used by creating a listing and by offering the same unit a second way.
 */
function independentAgentPublishBlock(db: DatabaseState, actor: { id: string; role: string; orgId?: string; agentType?: AgentType } | undefined): string | null {
  if (!actor || actor.role !== UserRole.AGENT || getEffectiveAgentType(actor as never) !== AgentType.INDEPENDENT_AGENT) return null;
  if (!db.verificationDocuments) db.verificationDocuments = [];
  const authLetter = db.verificationDocuments.find(d => d.userId === actor.id && d.documentType === DocumentType.AGENCY_AUTHORIZATION_LETTER);
  if (authLetter && authLetter.status === DocumentStatus.APPROVED) return null;
  const currentState = !authLetter ? "NOT_SUBMITTED" : authLetter.status;
  return `You must have your Agency Authorization Letter approved before publishing listings. Current status: ${currentState}.`;
}

// Offer the same unit the other way (for sale AND for rent): the listing is copied into a second one, linked to the first, and the agent
// only gives the other price. Nothing is retyped, no photo is uploaded twice. See src/lib/twinListing.ts.
app.post("/api/properties/:id/twin", authMiddleware, (req, res) => {
  const db = readDb();
  const authReq = req as AuthenticatedRequest;
  const actorId = authReq.user?.id || "unknown";
  const actorRole = authReq.user?.role || UserRole.AGENT;
  const actor = db.users.find(u => u.id === actorId);
  const source = db.properties.find(p => p.id === req.params.id);
  if (!source) return res.status(404).json({ error: "Property not found" });

  // same ownership rule as editing: the listing's own agent, an admin of its organization, or the platform admin
  const isOwnAgent = actorId === source.agentId;
  const isOrgAdmin = !!source.orgId && actor?.orgId === source.orgId && (actorRole === UserRole.AGENCY_ADMIN || actorRole === UserRole.DEVELOPER_ADMIN);
  if (!isOwnAgent && !isOrgAdmin && actorRole !== UserRole.PLATFORM_ADMIN) {
    return res.status(403).json({ error: "You do not have permission to change this listing." });
  }

  const problem = validateTwinRequest(source, req.body || {});
  if (problem) return res.status(source.twinId ? 409 : 400).json({ error: problem });

  // the second offer of a published listing is published too, so it passes the same gate as publishing a listing
  if (source.listingStatus === ListingStatus.PUBLISHED) {
    const blocked = independentAgentPublishBlock(db, db.users.find(u => u.id === source.agentId));
    if (blocked) return res.status(403).json({ error: blocked });
  }

  let listingId = "";
  do { listingId = `N-${Math.floor(10000 + Math.random() * 90000)}`; } while (db.properties.some(p => p.listingId === listingId));
  const twin = buildTwin(source, {
    price: Number(req.body.price),
    rentalPeriod: req.body.rentalPeriod,
    id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    listingId,
    now: new Date()
  });
  source.twinId = twin.id;
  db.properties.unshift(twin);
  writeDb(db);

  logAudit(actorId, authReq.user?.fullName || "Agent", actorRole, "CREATE_TWIN_LISTING", twin.id, "Property", { sourceId: source.id, transactionType: twin.transactionType, price: twin.price });
  res.json({ property: twin, source });
});

app.post("/api/properties", authMiddleware, (req, res) => {
  const db = readDb();
  const propData = req.body;
  const isEdit = !!propData.id;

  if (propData.price !== undefined && Number(propData.price) < 0) {
    return res.status(400).json({ error: "Price cannot be negative." });
  }
  if (propData.area !== undefined && Number(propData.area) < 0) {
    return res.status(400).json({ error: "Area cannot be negative." });
  }
  if (Array.isArray(propData.images) && propData.images.length > 14) {
    return res.status(400).json({ error: "A listing may have a maximum of 14 photos." });
  }
  if (!isEdit) {
    const REQUIRED_CREATE_FIELDS = ["title", "propertyType", "transactionType", "city", "district"];
    const missing = REQUIRED_CREATE_FIELDS.filter(f => !propData[f] || (typeof propData[f] === "string" && !propData[f].trim()));
    if (missing.length > 0) {
      return res.status(400).json({ error: `Missing required field(s): ${missing.join(", ")}` });
    }
    if (propData.price === undefined || Number.isNaN(Number(propData.price))) {
      return res.status(400).json({ error: "A valid price is required." });
    }
    if (propData.area === undefined || Number.isNaN(Number(propData.area))) {
      return res.status(400).json({ error: "A valid area is required." });
    }
  }

  const authReq = req as AuthenticatedRequest;
  const actorId = authReq.user?.id || "unknown";
  const actorName = authReq.user?.fullName || "Agent";
  const actorRole = authReq.user?.role || UserRole.AGENT;
  const actor = db.users.find(u => u.id === actorId);

  // Only listing-capable roles may ever create a property; a plain REGISTERED/visitor
  // account must never be able to publish a listing just by posting to this endpoint.
  const LISTING_CREATOR_ROLES = [UserRole.AGENT, UserRole.AGENCY_ADMIN, UserRole.DEVELOPER_ADMIN, UserRole.PLATFORM_ADMIN];
  if (!isEdit && !LISTING_CREATOR_ROLES.includes(actorRole as UserRole)) {
    return res.status(403).json({ error: "Your account type is not permitted to create property listings." });
  }

  // Qatar regulation gate: an INDEPENDENT_AGENT must declare (and have approved) the
  // licensed agency/brokerage they operate under before any listing of theirs can go
  // live. AGENCY_AGENT and org admins are not subject to this - they're covered by
  // their organization's own verification. Applies on both create and edit, since edit
  // can carry a listingStatus straight from the client.
  // FIX 3: per-listing admin approval was removed - a brand-new listing now publishes
  // immediately once this account-level gate passes, instead of always landing in a
  // PENDING_REVIEW queue. The client may still explicitly request DRAFT to save without
  // publishing. Edits keep respecting whatever listingStatus the client sends.
  const requestedListingStatus = isEdit
    ? propData.listingStatus
    : (propData.listingStatus === ListingStatus.DRAFT ? ListingStatus.DRAFT : ListingStatus.PUBLISHED);
  if (requestedListingStatus === ListingStatus.PUBLISHED) {
    const blocked = independentAgentPublishBlock(db, actor);
    if (blocked) return res.status(403).json({ error: blocked });
  }

  // Developer-project authorization gate: previously POST /api/properties accepted a
  // projectId from any AGENT/AGENCY_ADMIN with zero check that they were authorized to attach
  // a listing to that project. A project only has a real account to protect impersonation of
  // when isPlatformDeveloper is true - in that case, attaching a listing requires being the
  // project's own creator, a member of the developer's own organization, or an
  // agent/org explicitly approved via the representation-request flow (or a platform admin).
  // A project with isPlatformDeveloper false has no such account - any listing-creator role
  // may freely attach to it (full responsibility sits with the listing agent/agency, same as
  // any other listing field they publish).
  if (propData.projectId) {
    const project = db.projects.find(p => p.id === propData.projectId);
    if (!project) {
      return res.status(400).json({ error: "The referenced project was not found." });
    }
    if (project.isPlatformDeveloper) {
      const isPlatformAdminActor = actorRole === UserRole.PLATFORM_ADMIN;
      const isProjectCreator = actorId === project.createdByUserId;
      const isProjectOrgMember = !!actor?.orgId && actor.orgId === project.developerId;
      const isAuthorizedOrg = !!actor?.orgId && !!project.authorizedOrgIds?.includes(actor.orgId);
      const isAuthorizedAgent = !!project.authorizedAgentIds?.includes(actorId);
      if (!isProjectCreator && !isProjectOrgMember && !isAuthorizedOrg && !isAuthorizedAgent && !isPlatformAdminActor) {
        return res.status(403).json({
          error: "You are not an authorized representative of this developer's project. Request representation first.",
          projectId: project.id
        });
      }
    }
  }

  let qualityScore = 70; // Base score
  if (propData.description && propData.description.length > 100) qualityScore += 10;
  if (propData.images && propData.images.length >= 3) qualityScore += 10;
  if (propData.amenities && propData.amenities.length >= 4) qualityScore += 10;

  // Optional video tour: only YouTube / Vimeo https links are accepted (an empty value clears it).
  if (propData.videoUrl !== undefined && propData.videoUrl !== null && propData.videoUrl !== "") {
    if (!getVideoEmbedUrl(propData.videoUrl)) {
      return res.status(400).json({ error: "The video link must be a YouTube or Vimeo link (https)." });
    }
    propData.videoUrl = String(propData.videoUrl).trim();
  }

  if (isEdit) {
    const idx = db.properties.findIndex(p => p.id === propData.id);
    if (idx === -1) return res.status(404).json({ error: "Property not found" });

    const existing = db.properties[idx];

    // Ownership gate: only the listing's own agent, an org admin of the same org, or a
    // platform admin may edit it. Without this, any authenticated account could POST an
    // edit for someone else's listing (including reassigning it to themselves below).
    const isOwnAgent = actorId === existing.agentId;
    const isOrgAdmin = !!existing.orgId && actor?.orgId === existing.orgId &&
      (actorRole === UserRole.AGENCY_ADMIN || actorRole === UserRole.DEVELOPER_ADMIN);
    const isPlatformAdmin = actorRole === UserRole.PLATFORM_ADMIN;
    if (!isOwnAgent && !isOrgAdmin && !isPlatformAdmin) {
      return res.status(403).json({ error: "You do not have permission to edit this listing." });
    }

    // Only push a price-history entry when a valid new price was actually provided -
    // Number(undefined) is NaN, and NaN !== existing.price is always true, so without this
    // guard every edit that omits price would silently corrupt priceHistory with a NaN entry.
    const newPrice = propData.price !== undefined ? Number(propData.price) : existing.price;
    const priceHistory = [...existing.priceHistory];
    if (Number.isFinite(newPrice) && existing.price !== newPrice) {
      priceHistory.push({ price: newPrice, date: new Date().toISOString().split("T")[0] });
    }

    // The Arabic description silently mirrors the English one whenever no real Arabic text
    // was provided (see the create branch below) - but "provided" has to be evaluated against
    // the *new* description, not the stale one on `existing`. Without this, editing/rewriting
    // the English description would leave descriptionAr frozen at whatever it was mirrored to
    // (or manually written as) at creation time, silently showing visitors old text the agent
    // no longer wrote or already changed. The client always sends descriptionAr explicitly
    // (even as "") once a real value has been entered/cleared - a bare `undefined` means an
    // older/other caller didn't send the field at all, so we leave it untouched in that case.
    const newDescription = propData.description !== undefined ? propData.description : existing.description;
    const resolvedDescriptionAr = propData.descriptionAr !== undefined
      ? (propData.descriptionAr && propData.descriptionAr.trim() ? propData.descriptionAr : newDescription)
      : existing.descriptionAr;

    const updatedProp: Property = {
      ...existing,
      ...propData,
      // the agent has been through this listing: it no longer counts as an incomplete import
      importIncomplete: undefined,
      // agentId/orgId are ownership fields, not editable listing content - never let them
      // be overwritten from client-supplied propData (that's how a listing gets hijacked).
      agentId: existing.agentId,
      orgId: existing.orgId,
      // the link to the other offer of the same unit is made and ended by the platform, never by a client
      twinId: existing.twinId,
      price: Number.isFinite(newPrice) ? newPrice : existing.price,
      area: propData.area !== undefined ? Number(propData.area) : existing.area,
      bedrooms: propData.bedrooms !== undefined ? Number(propData.bedrooms) : existing.bedrooms,
      bathrooms: propData.bathrooms !== undefined ? Number(propData.bathrooms) : existing.bathrooms,
      descriptionAr: resolvedDescriptionAr,
      // how furnished it is: the two fields are kept in step (the form sends the status; the details card and the filter read the other)
      ...(knowsFurnishing(propData) ? syncFurnishing(propData) : {}),
      priceHistory,
      qualityScore,
      // the map pin is only ever what cleanPin accepts: sending "pin" places it, "pin: null" removes it, leaving it out keeps it
      ...("pin" in propData
        ? (() => {
            const pin = cleanPin(propData.pin);
            return pin ? { ...pin, exactLocation: true } : { ...PLACEHOLDER_PIN, exactLocation: false };
          })()
        : { latitude: existing.latitude, longitude: existing.longitude, exactLocation: existing.exactLocation }),
      // nearby places are cleaned on the way in; leaving the field out keeps what is stored, sending [] clears it
      virtualTourUrl: "virtualTourUrl" in propData ? cleanTourUrl(propData.virtualTourUrl) : existing.virtualTourUrl,
      nearbyPlaces: "nearbyPlaces" in propData
        ? (sanitizeNearbyPlaces(propData.nearbyPlaces).length > 0 ? sanitizeNearbyPlaces(propData.nearbyPlaces) : undefined)
        : existing.nearbyPlaces,
      updatedDate: new Date().toISOString()
    };

    db.properties[idx] = updatedProp;
    writeDb(db);

    logAudit(
      actorId,
      actorName,
      actorRole,
      "UPDATE_PROPERTY",
      updatedProp.id,
      "Property",
      { title: updatedProp.title, price: updatedProp.price }
    );

    // Fire-and-forget: never block the response on this, and notifyFavoritedBuyers already
    // catches its own errors internally.
    if (existing.price !== updatedProp.price) {
      const direction = updatedProp.price < existing.price ? "dropped" : "changed";
      notifyFavoritedBuyers(
        updatedProp.id,
        `[Nerou Finder] Price ${direction} on a property you saved: ${updatedProp.title}`,
        "Price Update on a Saved Property",
        `<p>The price for <strong>${updatedProp.title}</strong> has ${direction} from ${existing.price.toLocaleString()} to <strong>${updatedProp.price.toLocaleString()} ${updatedProp.currency}</strong>.</p>`,
        `The price for "${updatedProp.title}" has ${direction} to ${updatedProp.price.toLocaleString()} ${updatedProp.currency}.`,
        "saved_property_price_change"
      );
    }

    return res.json(updatedProp);
  } else {
    // New property listing
    // An agency admin may list on behalf of one of its own agents: the listing is then that agent's
    // (it shows in their workspace and their enquiries), under the agency. Anyone else, or an agent
    // who is not this agency's, is refused.
    let listingAgentId = actorId;
    if (propData.assignToAgentId) {
      const target = db.users.find(u => u.id === propData.assignToAgentId);
      const mayAssign = actorRole === UserRole.AGENCY_ADMIN && !!actor?.orgId;
      if (!mayAssign || !target || target.role !== UserRole.AGENT || target.orgId !== actor?.orgId) {
        return res.status(403).json({ error: "You can only list on behalf of an agent who works under your agency." });
      }
      listingAgentId = target.id;
    }
    // The organization is the account's own, never what the client says: a platform admin is the only
    // one who may name another (a client could otherwise attach a listing to any agency).
    const listingOrgId = actorRole === UserRole.PLATFORM_ADMIN ? (propData.orgId || actor?.orgId || undefined) : (actor?.orgId || undefined);
    const id = `prop-${Date.now()}`;
    const listingId = `N-${Math.floor(10000 + Math.random() * 90000)}`;
    const nowIso = new Date().toISOString();
    const newProp: Property = {
      id,
      listingId,
      title: propData.title,
      titleAr: propData.titleAr || propData.title,
      description: propData.description,
      // Mirrors the English description when no real Arabic text was provided (whitespace-only
      // counts as "not provided") - the wizard now discloses this fallback to the agent instead
      // of doing it silently. See the matching, edit-time-aware logic in the isEdit branch above.
      descriptionAr: (propData.descriptionAr && propData.descriptionAr.trim()) ? propData.descriptionAr : propData.description,
      propertyType: propData.propertyType,
      transactionType: propData.transactionType,
      price: Number(propData.price),
      currency: propData.currency || "QAR",
      rentalPeriod: propData.rentalPeriod,
      area: Number(propData.area),
      sizeUnit: propData.sizeUnit || "SQM",
      city: propData.city,
      district: propData.district,
      ...(() => {
        const pin = cleanPin(propData.pin);
        return pin ? { ...pin, exactLocation: true } : { ...PLACEHOLDER_PIN, exactLocation: false };
      })(),
      bedrooms: Number(propData.bedrooms),
      bathrooms: Number(propData.bathrooms),
      ...syncFurnishing(propData),
      parking: !!propData.parking,
      amenities: propData.amenities || [],
      nearbyPlaces: sanitizeNearbyPlaces(propData.nearbyPlaces).length > 0 ? sanitizeNearbyPlaces(propData.nearbyPlaces) : undefined,
      images: propData.images && propData.images.length > 0 ? propData.images : [
        "https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=80"
      ],
      videoUrl: propData.videoUrl || undefined,
      virtualTourUrl: cleanTourUrl(propData.virtualTourUrl),
      agentId: listingAgentId, // the logged-in user, or the agent an agency admin listed it for
      // An INDEPENDENT_AGENT has no orgId by design - do not fall back to a hardcoded
      // organization, or every independently-listed property would be silently misattributed.
      orgId: listingOrgId,
      projectId: propData.projectId,
      // No more manual per-listing review step to leave this PENDING - a published listing
      // is auto-approved at the property level; admin retains suspend/flag/remove as
      // after-the-fact moderation tools (see POST /api/admin/properties/:id/flag).
      verificationStatus: requestedListingStatus === ListingStatus.PUBLISHED ? VerificationStatus.APPROVED : VerificationStatus.PENDING,
      listingStatus: requestedListingStatus,
      statusChangedDate: nowIso,
      qualityScore,
      createdDate: nowIso,
      updatedDate: nowIso,
      // Availability refresh cycle baseline: every new listing starts "confirmed available"
      // as of its own creation instant, so it doesn't read as immediately stale.
      lastConfirmedAvailableDate: nowIso,
      priceHistory: [{ price: Number(propData.price), date: new Date().toISOString().split("T")[0] }],
      // Qatar-specific specification fields
      completionYear: propData.completionYear !== undefined ? Number(propData.completionYear) : undefined,
      metroStation: propData.metroStation,
      metroWalkingMinutes: propData.metroWalkingMinutes !== undefined ? Number(propData.metroWalkingMinutes) : undefined,
      utilitiesIncluded: propData.utilitiesIncluded,
      parkingType: propData.parkingType,
      parkingSpaces: propData.parkingSpaces !== undefined ? Number(propData.parkingSpaces) : undefined,
      tenureType: propData.tenureType
    };

    // Duplicate detection (informational only - never blocks creation): look for other
    // currently-PUBLISHED listings from the same organization (or the same agent, when no
    // orgId applies) that appear to describe the same unit - same district, same bedroom
    // count, and price within +/-5%. Computed against the list as it stood before this new
    // property is added, so the new listing never matches against itself.
    const dupScopeIsOrg = !!newProp.orgId;
    const dupPriceTolerance = newProp.price * 0.05;
    const possibleDuplicates = db.properties
      .filter(
        p =>
          p.listingStatus === ListingStatus.PUBLISHED &&
          (dupScopeIsOrg ? p.orgId === newProp.orgId : p.agentId === newProp.agentId) &&
          p.district === newProp.district &&
          p.bedrooms === newProp.bedrooms &&
          Math.abs(p.price - newProp.price) <= dupPriceTolerance
      )
      .map(p => ({ id: p.id, title: p.title, price: p.price, district: p.district }));

    db.properties.unshift(newProp);
    writeDb(db);

    logAudit(
      actorId,
      actorName,
      actorRole,
      "CREATE_PROPERTY",
      id,
      "Property",
      { title: newProp.title, price: newProp.price }
    );

    // FIX 9: confirm the listing went live (or was saved as a draft) - there was previously
    // no notification at all for a brand-new listing.
    if (actor?.email) {
      const isPublished = newProp.listingStatus === ListingStatus.PUBLISHED;
      sendMockEmail(
        actor.email,
        `[Nerou Finder] Listing ${isPublished ? "Published" : "Saved as Draft"}: ${newProp.title}`,
        generateNotificationEmailHtml(
          isPublished ? "Listing Published" : "Listing Saved as Draft",
          actor.fullName,
          `<p>Your listing <strong>${newProp.title}</strong> (ID: ${newProp.listingId}) ${isPublished ? "is now live." : "was saved as a draft and is not yet public."}</p>`
        ),
        "listing_published"
      );
    }

    return res.json(possibleDuplicates.length > 0 ? { ...newProp, possibleDuplicates } : newProp);
  }
});

// Confirm a listing is still available - resets the staleness clock and, if this listing
// was auto-paused purely for going stale (see checkPropertyStalenessAndReminders below),
// reactivates it back to its prior live status. Callable by the property's own agent, or an
// org admin (AGENCY_ADMIN/DEVELOPER_ADMIN) belonging to the property's own orgId.
app.patch("/api/properties/:id/confirm-available", authMiddleware, (req, res) => {
  const db = readDb();
  const property = db.properties.find(p => p.id === req.params.id);
  if (!property) return res.status(404).json({ error: "Property not found." });

  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const isOwnAgent = actor.id === property.agentId;
  const isOrgAdmin =
    !!property.orgId &&
    actor.orgId === property.orgId &&
    (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);

  if (!isOwnAgent && !isOrgAdmin) {
    return res.status(403).json({ error: "You are not authorized to confirm availability for this listing." });
  }

  const nowIso = new Date().toISOString();
  property.lastConfirmedAvailableDate = nowIso;
  property.staleReminderSentDate = undefined;

  // If this listing was auto-paused purely for going stale (not a manual pause for some
  // other reason), reactivate it back to whatever live status it held before the sweep
  // paused it, rather than leaving the agent to manually re-publish.
  if (property.listingStatus === ListingStatus.PAUSED && property.staleAutoPausedFromStatus) {
    property.listingStatus = property.staleAutoPausedFromStatus;
    property.staleAutoPausedFromStatus = undefined;
  }

  writeDb(db);

  logAudit(actor.id, actor.fullName, actor.role, "CONFIRM_PROPERTY_AVAILABLE", property.id, "Property", { title: property.title });

  res.json(property);
});

// FIX 1: agent-facing listing status control (Active/Sold/Rented/Unavailable/Draft). Never
// accepts SUSPENDED or PENDING_REVIEW - those remain admin-only (see /api/admin/properties/verify
// and /api/admin/properties/:id/flag). History is preserved - this never deletes the listing,
// only changes its status, so it stays fully visible in the agent's own dashboard/history.
const AGENT_SETTABLE_STATUSES = [ListingStatus.DRAFT, ListingStatus.PUBLISHED, ListingStatus.SOLD, ListingStatus.RENTED, ListingStatus.PAUSED];
app.patch("/api/properties/:id/status", authMiddleware, (req, res) => {
  const db = readDb();
  const property = db.properties.find(p => p.id === req.params.id);
  if (!property) return res.status(404).json({ error: "Property not found." });

  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const isOwnAgent = actor.id === property.agentId;
  const isOrgAdmin =
    !!property.orgId &&
    actor.orgId === property.orgId &&
    (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!isOwnAgent && !isOrgAdmin) {
    return res.status(403).json({ error: "You are not authorized to change the status of this listing." });
  }

  const { status } = req.body as { status?: ListingStatus };
  if (!status || !AGENT_SETTABLE_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${AGENT_SETTABLE_STATUSES.join(", ")}` });
  }

  // Same Qatar-regulation gate as creation: an INDEPENDENT_AGENT without an approved Agency
  // Authorization Letter cannot (re)publish a listing.
  if (status === ListingStatus.PUBLISHED && actor.role === UserRole.AGENT && getEffectiveAgentType(actor) === AgentType.INDEPENDENT_AGENT) {
    if (!db.verificationDocuments) db.verificationDocuments = [];
    const authLetter = db.verificationDocuments.find(
      d => d.userId === actor.id && d.documentType === DocumentType.AGENCY_AUTHORIZATION_LETTER
    );
    if (!authLetter || authLetter.status !== DocumentStatus.APPROVED) {
      const currentState = !authLetter ? "NOT_SUBMITTED" : authLetter.status;
      return res.status(403).json({
        error: `You must have your Agency Authorization Letter approved before publishing listings. Current status: ${currentState}.`
      });
    }
  }

  const previousStatus = property.listingStatus;
  property.listingStatus = status;
  property.statusChangedDate = new Date().toISOString();
  if (status === ListingStatus.PUBLISHED) {
    property.verificationStatus = VerificationStatus.APPROVED;
  }
  writeDb(db);

  logAudit(actor.id, actor.fullName, actor.role, "UPDATE_PROPERTY_STATUS", property.id, "Property", { from: previousStatus, to: status });

  // FIX 9: notify the agent's own record of the change (useful for agency-admin-triggered
  // changes on an agent's listing) and, for the more consequential Sold/Rented transitions,
  // give it its own recognizable subject line.
  const owningAgent = db.users.find(u => u.id === property.agentId);
  if (owningAgent?.email && previousStatus !== status) {
    const title = status === ListingStatus.SOLD || status === ListingStatus.RENTED
      ? `Listing Marked ${status === ListingStatus.SOLD ? "Sold" : "Rented"}`
      : "Listing Status Changed";
    sendMockEmail(
      owningAgent.email,
      `[Nerou Finder] ${title}: ${property.title}`,
      generateNotificationEmailHtml(
        title,
        owningAgent.fullName,
        `<p>Your listing <strong>${property.title}</strong> (ID: ${property.listingId}) changed status from <strong>${previousStatus}</strong> to <strong>${status}</strong>.</p>`
      ),
      "listing_status_changed"
    );
  }

  // Notify buyers who favorited this listing when it changes status - fire-and-forget, errors
  // are caught internally by notifyFavoritedBuyers.
  if (previousStatus !== status) {
    notifyFavoritedBuyers(
      property.id,
      `[Nerou Finder] Status update on a property you saved: ${property.title}`,
      "Status Update on a Saved Property",
      `<p><strong>${property.title}</strong>, which you saved, is now <strong>${status}</strong>.</p>`,
      `"${property.title}" is now ${status}.`,
      "saved_property_status_change"
    );
  }

  res.json(property);
});

// Scoped (non-admin) listing delete: callable by the property's own agent, or an org admin
// (AGENCY_ADMIN/DEVELOPER_ADMIN) belonging to the property's own orgId - same ownership
// pattern as PATCH /api/properties/:id/status and /confirm-available above. A platform admin
// still has the separate DELETE /api/admin/properties/:id for moderation-driven removal.
app.delete("/api/properties/:id", authMiddleware, (req, res) => {
  const db = readDb();
  const idx = db.properties.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "Property not found." });
  const property = db.properties[idx];

  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const isOwnAgent = actor.id === property.agentId;
  const isOrgAdmin =
    !!property.orgId &&
    actor.orgId === property.orgId &&
    (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!isOwnAgent && !isOrgAdmin) {
    return res.status(403).json({ error: "You are not authorized to delete this listing." });
  }

  db.properties.splice(idx, 1);
  // the other offer of the same unit (for sale / for rent) stays, but is no longer linked to one that is gone
  for (const other of db.properties) if (other.twinId === property.id) other.twinId = undefined;
  writeDb(db);

  logAudit(actor.id, actor.fullName, actor.role, "DELETE_PROPERTY", property.id, "Property", { title: property.title });

  res.json({ success: true });
});

// Emails AND live-notifies every buyer who favorited this property (via SavedProperty) - used
// for price changes and off-market/status changes, the two events a buyer with a saved
// property actually cares about. Best-effort: a lookup failure here must never fail the
// property update itself. `plainBody` is a short plain-text summary for the in-app
// notification, separate from `bodyHtml`'s richer formatted email content.
async function notifyFavoritedBuyers(propertyId: string, subject: string, title: string, bodyHtml: string, plainBody: string, type: string) {
  try {
    const saves = await prisma.savedProperty.findMany({ where: { propertyId } });
    if (saves.length === 0) return;
    const db = readDb();
    let changed = false;
    for (const save of saves) {
      const buyer = db.users.find(u => u.id === save.userId);
      if (buyer?.email) {
        sendMockEmail(buyer.email, subject, generateNotificationEmailHtml(title, buyer.fullName, bodyHtml), type);
      }
      if (buyer) {
        notifyUser(db, buyer.id, { type, title, body: plainBody, link: propertyId });
        changed = true;
      }
    }
    if (changed) writeDb(db);
  } catch (err) {
    console.error(`Failed to notify favorited buyers for property ${propertyId}:`, err);
  }
}

async function checkAndIncrementSavedSearches(property: Property) {
  try {
    const list = await prisma.savedSearch.findMany();
    for (const item of list) {
      let filters;
      try {
        filters = JSON.parse(item.filters);
      } catch (e) {
        continue;
      }

      let matches = true;

      if (filters.searchQuery) {
        const q = filters.searchQuery.toLowerCase();
        const inTitle = property.title.toLowerCase().includes(q) || (property.titleAr && property.titleAr.toLowerCase().includes(q));
        const inDesc = property.description.toLowerCase().includes(q) || (property.descriptionAr && property.descriptionAr.toLowerCase().includes(q));
        if (!inTitle && !inDesc) matches = false;
      }

      if (filters.selectedMunicipality) {
        const db = readDb();
        const muni = db.locations?.find(l => l.id === filters.selectedMunicipality);
        if (muni) {
          const mName = muni.name.toLowerCase();
          const mNameAr = muni.nameAr.toLowerCase();
          const pCity = property.city.toLowerCase();
          if (pCity !== mName && pCity !== mNameAr) {
            matches = false;
          }
        }
      }

      if (filters.selectedArea) {
        const db = readDb();
        // an area also means the districts under it (The Pearl: Porto Arabia, Viva Bahriya...)
        const places = withDescendants(db.locations || [], filters.selectedArea);
        if (places.length > 0) {
          const wanted = places.flatMap(l => [l.name.toLowerCase(), (l.nameAr || "").toLowerCase()]);
          if (!wanted.includes(property.district.toLowerCase())) {
            matches = false;
          }
        }
      }

      if (filters.propType && property.propertyType !== filters.propType) {
        matches = false;
      }

      if (filters.transType && property.transactionType !== filters.transType) {
        matches = false;
      }

      if (filters.minPrice && property.price < Number(filters.minPrice)) {
        matches = false;
      }

      if (filters.maxPrice && property.price > Number(filters.maxPrice)) {
        matches = false;
      }

      if (filters.beds && property.bedrooms < Number(filters.beds)) {
        matches = false;
      }

      if (filters.baths && property.bathrooms < Number(filters.baths)) {
        matches = false;
      }

      if (filters.minArea && property.area < Number(filters.minArea)) {
        matches = false;
      }

      if (filters.furnished && property.furnished !== filters.furnished) {
        matches = false;
      }

      if (matches) {
        await prisma.savedSearch.update({
          where: { id: item.id },
          data: {
            newMatchesCount: {
              increment: 1
            }
          }
        });

        // Email the buyer, not just the in-app counter - previously a new match only ever
        // showed up as a badge they'd have to notice by returning to the app.
        const db = readDb();
        const buyer = db.users.find(u => u.id === item.userId);
        if (buyer?.email) {
          sendMockEmail(
            buyer.email,
            `[Nerou Finder] New match for your saved search: ${property.title}`,
            generateNotificationEmailHtml(
              "New Match for Your Saved Search",
              buyer.fullName,
              `<p>A new listing matches one of your saved searches: <strong>${property.title}</strong> - ${property.price.toLocaleString()} ${property.currency} in ${property.district}, ${property.city}.</p>`
            ),
            "saved_search_match"
          );
        }
        if (buyer) {
          notifyUser(db, buyer.id, {
            type: "saved_search_match",
            title: "New Match for Your Saved Search",
            body: `A new listing matches your saved search: "${property.title}".`,
            link: property.id
          });
          writeDb(db);
        }
      }
    }
  } catch (err) {
    console.error("Failed to increment saved search counters:", err);
  }
}

// Admin Approval/Rejection of Property Listing
app.post("/api/admin/properties/verify", async (req, res) => {
  const { propertyId, status } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  const idx = db.properties.findIndex(p => p.id === propertyId);
  if (idx === -1) return res.status(404).json({ error: "Property not found" });

  // Qatar regulation gate: this is the real point a listing goes live (agents never send
  // listingStatus directly - admin approval is what flips it to PUBLISHED). Block publication
  // if the property's own agent is an INDEPENDENT_AGENT without an APPROVED Agency
  // Authorization Letter, even if the property itself otherwise checks out.
  if (status === VerificationStatus.APPROVED) {
    const propertyAgent = db.users.find(u => u.id === db.properties[idx].agentId);
    if (propertyAgent && propertyAgent.role === UserRole.AGENT && getEffectiveAgentType(propertyAgent) === AgentType.INDEPENDENT_AGENT) {
      if (!db.verificationDocuments) db.verificationDocuments = [];
      const authLetter = db.verificationDocuments.find(
        d => d.userId === propertyAgent.id && d.documentType === DocumentType.AGENCY_AUTHORIZATION_LETTER
      );
      if (!authLetter || authLetter.status !== DocumentStatus.APPROVED) {
        const currentState = !authLetter ? "NOT_SUBMITTED" : authLetter.status;
        return res.status(403).json({
          error: `This listing's agent has not had their Agency Authorization Letter approved (current status: ${currentState}). The listing cannot be published until that is resolved.`
        });
      }
    }
  }

  db.properties[idx].verificationStatus = status;
  if (status === VerificationStatus.APPROVED) {
    db.properties[idx].listingStatus = ListingStatus.PUBLISHED;
    db.properties[idx].lastVerifiedDate = new Date().toISOString();
    await checkAndIncrementSavedSearches(db.properties[idx]);
  } else if (status === VerificationStatus.REJECTED) {
    db.properties[idx].listingStatus = ListingStatus.SUSPENDED;
  }


  writeDb(db);

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    status === VerificationStatus.APPROVED ? "APPROVE_PROPERTY" : "REJECT_PROPERTY",
    propertyId,
    "Property",
    { status }
  );

  res.json({ success: true, property: db.properties[idx] });
});

// FIX 3: after-the-fact admin moderation - flag a live listing "under review" without
// unpublishing it (suspending via /verify above already fully unpublishes; this is the
// lighter-weight alternative). Pass reason: undefined/omitted to clear an existing flag.
app.post("/api/admin/properties/:id/flag", (req, res) => {
  const { id } = req.params;
  const { reason } = req.body as { reason?: string };
  const db = readDb();
  const idx = db.properties.findIndex(p => p.id === id);
  if (idx === -1) return res.status(404).json({ error: "Property not found" });

  const prop = db.properties[idx];
  if (reason) {
    prop.flaggedForReview = true;
    prop.flagReason = reason;
    prop.flaggedDate = new Date().toISOString();
  } else {
    prop.flaggedForReview = false;
    prop.flagReason = undefined;
    prop.flaggedDate = undefined;
  }
  writeDb(db);

  const authReq = req as AuthenticatedRequest;
  logAudit(
    authReq.user?.id || "unknown",
    authReq.user?.fullName || "Admin",
    (authReq.user?.role as UserRole) || UserRole.PLATFORM_ADMIN,
    reason ? "FLAG_PROPERTY" : "UNFLAG_PROPERTY",
    id,
    "Property",
    { reason }
  );

  res.json({ success: true, property: prop });
});

// Delete a Property (Platform Admin action)
app.delete("/api/admin/properties/:id", (req, res) => {
  const { id } = req.params;
  const db = readDb();
  const idx = db.properties.findIndex(p => p.id === id);
  if (idx === -1) return res.status(404).json({ error: "Property not found" });

  const [removed] = db.properties.splice(idx, 1);
  writeDb(db);

  const authReq = req as AuthenticatedRequest;
  logAudit(
    authReq.user?.id || "unknown",
    authReq.user?.fullName || "Admin",
    (authReq.user?.role as UserRole) || UserRole.PLATFORM_ADMIN,
    "DELETE_PROPERTY",
    id,
    "Property",
    { title: removed.title }
  );

  res.json({ success: true });
});

// Lead Capture (Visitor submits inquiry or triggers Call/WhatsApp event)
app.post("/api/leads", publicWriteRateLimiter, (req, res) => {
  const db = readDb();
  const {
    propertyId,
    projectId,
    visitorName,
    visitorPhone,
    visitorWhatsapp,
    visitorEmail,
    preferredLanguage,
    message,
    contactMethod,
    source,
    campaign,
    utmSource
  } = req.body;

  // Format-validate contact fields when provided (not required - WhatsApp/call-initiated
  // leads may only carry a phone, and some carry neither beyond the contact action itself).
  if (visitorEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(visitorEmail)) {
    return res.status(400).json({ error: "visitorEmail must be a valid email address." });
  }

  // Identify the responsible agent/organization so this lead correctly counts toward their
  // dashboard AND toward review eligibility (a reviewer must have a Lead whose orgId/agentId
  // matches the profile they're reviewing - see POST /api/reviews). Previously this only ever
  // looked at propertyId, so every project-based inquiry (ProjectsView.tsx posts projectId,
  // never propertyId) silently fell through to hardcoded seed defaults ("user-agent-1"/
  // "org-agency-1") instead of the real developer - misattributing the lead to an unrelated
  // account and breaking eligibility for the actual developer being contacted.
  let agentId: string | undefined;
  let orgId: string | undefined;
  if (propertyId) {
    const prop = db.properties.find(p => p.id === propertyId);
    if (prop) {
      agentId = prop.agentId;
      orgId = prop.orgId;
    }
  } else if (projectId) {
    const project = db.projects.find(p => p.id === projectId);
    if (project) {
      if (project.isPlatformDeveloper && project.developerId) {
        orgId = project.developerId;
        const developerAdmin = db.users.find(u => u.orgId === project.developerId && u.role === UserRole.DEVELOPER_ADMIN);
        agentId = developerAdmin?.id;
      } else {
        // Off-platform developer - there's no developer account to route this to, so the lead
        // goes to whichever agent/agency actually submitted (and is responsible for) this
        // project entry, same as any other listing lead.
        orgId = project.createdByOrgId;
        agentId = project.createdByUserId;
      }
    }
  }

  const id = `lead-${Date.now()}`;
  const newLead: Lead = {
    id,
    propertyId,
    projectId,
    visitorName,
    visitorPhone: visitorPhone || "Not specified",
    visitorWhatsapp,
    visitorEmail,
    preferredLanguage,
    message: message || `User initiated ${contactMethod} callback request.`,
    contactMethod,
    status: LeadStatus.NEW,
    agentId,
    orgId,
    createdDate: new Date().toISOString(),
    updatedDate: new Date().toISOString(),
    // In-app Lead Notification Center: every new lead starts unread for its owning
    // agent/org so NotificationBell's unread-count endpoint has something to count.
    readByRecipient: false,
    attribution: {
      source: source || "Direct Website",
      campaign: campaign || "Organic discovery",
      utmSource: utmSource || "web",
      // where this visit began (page path, site name, channel): kept only while the admin has the switch on
      ...(flagOn("attribution_capture") ? { touch: cleanTouch(req.body.touch) } : {})
    }
  };

  db.leads.unshift(newLead);

  // FIX 6: real ad-lead attribution - if the visitor arrived via a campaign's shareable
  // link (?campaignId=... captured once in App.tsx and threaded through to lead creation),
  // credit that campaign's lead count. `campaign` here is the raw client-supplied value
  // (before the "Organic discovery" display fallback above), so it only matches a real id.
  if (campaign) {
    const matchedCampaign = db.campaigns.find(c => c.id === campaign);
    if (matchedCampaign) {
      matchedCampaign.metrics.leads = (matchedCampaign.metrics.leads || 0) + 1;
    }
  }

  writeDb(db);

  // If a viewing request was submitted in the inquiry
  const viewingRequested = !!(req.body.preferredDate && req.body.preferredTimeSlot);
  if (viewingRequested) {
    const viewingId = `view-${Date.now()}`;
    db.viewings.unshift({
      id: viewingId,
      leadId: id,
      propertyId: propertyId || "",
      agentId,
      preferredDate: req.body.preferredDate,
      preferredTimeSlot: req.body.preferredTimeSlot,
      status: "REQUESTED",
      notes: req.body.viewingNotes,
      createdDate: new Date().toISOString()
    });
    writeDb(db);
  }

  // Trigger outbound mock email log for lead inquiry
  const agentObj = db.users.find(u => u.id === agentId);
  const orgObj = db.organizations.find(o => o.id === orgId);

  // FIX 9: dedicated viewing-request notification, distinct from the general "inquiry"
  // email below - a viewing request is a more time-sensitive, actionable event.
  if (viewingRequested && agentObj?.email) {
    sendMockEmail(
      agentObj.email,
      `[Nerou Finder] New Viewing Request: ${visitorName}`,
      generateNotificationEmailHtml(
        "New Viewing Request",
        agentObj.fullName,
        `<p><strong>${visitorName}</strong> requested a viewing on <strong>${req.body.preferredDate}</strong> at <strong>${req.body.preferredTimeSlot}</strong>. Contact: ${visitorPhone || "Not specified"}${visitorEmail ? ` / ${visitorEmail}` : ""}.</p>`
      ),
      "viewing_requested"
    );
  }
  const targetEmail = agentObj?.email || orgObj?.email || ADMIN_NOTIFICATION_EMAIL;
  const propObj = db.properties.find(p => p.id === propertyId);
  const propTitle = propObj ? propObj.title : "Exclusive Property Asset";
  const propPrice = propObj ? propObj.price : 0;
  
  const inquiryEmailHtml = generateInquiryEmailHtml(
    visitorName,
    visitorPhone || "Not specified",
    visitorEmail || "Not specified",
    propTitle,
    propPrice,
    propertyId || "General Portal Form"
  );
  sendMockEmail(targetEmail, `[Nerou Finder] New Property Inquiry - ${propTitle}`, inquiryEmailHtml, "inquiry");

  // Confirmation back to the buyer/visitor themself, if they left an email - previously only
  // the agent/org side was ever told an inquiry (or viewing request) happened; the person who
  // submitted it had no record it was received at all until someone got back to them.
  if (visitorEmail) {
    sendMockEmail(
      visitorEmail,
      viewingRequested ? "[Nerou Finder] Viewing Request Received" : "[Nerou Finder] Inquiry Received",
      generateNotificationEmailHtml(
        viewingRequested ? "Viewing Request Received" : "Inquiry Received",
        visitorName,
        viewingRequested
          ? `<p>We've received your viewing request for <strong>${propTitle}</strong> on <strong>${req.body.preferredDate}</strong> at <strong>${req.body.preferredTimeSlot}</strong>. The listing agent will confirm shortly.</p>`
          : `<p>We've received your inquiry about <strong>${propTitle}</strong>. The listing agent will get back to you shortly.</p>`
      ),
      viewingRequested ? "viewing_request_confirmation" : "inquiry_confirmation"
    );
  }

  if (agentObj) {
    notifyUser(db, agentObj.id, {
      type: viewingRequested ? "viewing_requested" : "inquiry",
      title: viewingRequested ? "New Viewing Request" : "New Property Inquiry",
      body: `${visitorName} ${viewingRequested ? "requested a viewing for" : "inquired about"} ${propTitle}.`,
      link: newLead.id
    });
    writeDb(db);
    // and on their WhatsApp, if they use the number: not awaited, the inquiry is already saved
    void whatsappBot.forwardLead(agentObj.id, {
      title: (preferredLanguage === "ar" && propObj?.titleAr) || propTitle,
      name: String(visitorName || ""),
      phone: String(visitorWhatsapp || visitorPhone || ""),
      message: String(message || ""),
      viewing: viewingRequested ? `${req.body.preferredDate} ${req.body.preferredTimeSlot}` : undefined
    });
  }

  res.json({ success: true, lead: newLead });
});

// Retrieve Leads for Agent or Agency Workspace. Leads carry visitor PII (name, phone,
// email, message) - this must never be reachable without auth, and every caller other
// than a platform admin is hard-scoped to their own agentId/org, regardless of what
// agentId/orgId query params they pass (previously this endpoint had no auth at all and
// trusted those params outright, leaking every lead in the system to anonymous callers).
app.get("/api/leads", authMiddleware, (req, res) => {
  const db = readDb();
  const authReq = req as AuthenticatedRequest;
  const actor = authReq.user;
  if (!actor) return res.status(401).json({ error: "Access token missing or invalid." });

  const isPlatformAdmin = actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN;
  let leads = isPlatformAdmin ? db.leads.filter(l => !l.addedManually) : db.leads;

  if (isPlatformAdmin) {
    const { agentId, orgId } = req.query;
    if (agentId) leads = leads.filter(l => l.agentId === agentId);
    if (orgId) leads = leads.filter(l => l.orgId === orgId);
  } else {
    const dbUser = db.users.find(u => u.id === actor.id);
    const isOrgAdmin = !!dbUser?.orgId && (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
    leads = isOrgAdmin
      ? leads.filter(l => l.orgId === dbUser!.orgId)
      : leads.filter(l => l.agentId === actor.id);
  }

  res.json(leads);
});

// In-app Lead Notification Center: unread-lead count for NotificationBell's polling. Scoped
// identically to GET /api/leads above (own leads for an agent, org-wide for agency/developer
// admins, everything - optionally filtered - for a platform admin) so a caller never learns
// about leads they couldn't otherwise see via GET /api/leads. A lead with no readByRecipient
// at all (created before this field existed) counts as read, not unread - see the field's
// comment in src/types.ts.
app.get("/api/leads/unread-count", authMiddleware, (req, res) => {
  const db = readDb();
  const authReq = req as AuthenticatedRequest;
  const actor = authReq.user;
  if (!actor) return res.status(401).json({ error: "Access token missing or invalid." });

  const isPlatformAdmin = actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN;
  let leads = isPlatformAdmin ? db.leads.filter(l => !l.addedManually) : db.leads;

  if (isPlatformAdmin) {
    const { agentId, orgId } = req.query;
    if (agentId) leads = leads.filter(l => l.agentId === agentId);
    if (orgId) leads = leads.filter(l => l.orgId === orgId);
  } else {
    const dbUser = db.users.find(u => u.id === actor.id);
    const isOrgAdmin = !!dbUser?.orgId && (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
    leads = isOrgAdmin
      ? leads.filter(l => l.orgId === dbUser!.orgId)
      : leads.filter(l => l.agentId === actor.id);
  }

  const count = leads.filter(l => l.readByRecipient === false).length;
  res.json({ count });
});

// -----------------------------------------------------------------------------
// GENERIC IN-APP NOTIFICATIONS (real-time, see notifyUser() and the WebSocket setup above)
// -----------------------------------------------------------------------------
// Distinct from GET /api/leads/unread-count above - this covers every notification type
// notifyUser() is called for (reviews, saved searches/properties, referrals, support tickets),
// not just leads, and is what powers a live-updating bell for any user, agent or buyer alike.
app.get("/api/notifications", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const mine = (db.notifications || [])
    .filter(n => n.userId === authReq.user!.id)
    .sort((a, b) => new Date(b.createdDate).getTime() - new Date(a.createdDate).getTime())
    .slice(0, 50);
  res.json(mine);
});

app.get("/api/notifications/unread-count", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const count = (db.notifications || []).filter(n => n.userId === authReq.user!.id && !n.read).length;
  res.json({ count });
});

app.post("/api/notifications/:id/read", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const notif = (db.notifications || []).find(n => n.id === req.params.id);
  if (!notif) return res.status(404).json({ error: "Notification not found." });
  if (notif.userId !== authReq.user!.id) return res.status(403).json({ error: "Not authorized to modify this notification." });
  notif.read = true;
  writeDb(db);
  res.json({ success: true });
});

app.post("/api/notifications/read-all", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  for (const n of db.notifications || []) {
    if (n.userId === authReq.user!.id) n.read = true;
  }
  writeDb(db);
  res.json({ success: true });
});

// Update Lead Status
app.post("/api/leads/status", authMiddleware, (req, res) => {
  const { leadId, status, lostReason } = req.body;
  const db = readDb();
  const idx = db.leads.findIndex(l => l.id === leadId);
  if (idx === -1) return res.status(404).json({ error: "Lead not found" });
  if (!Object.values(LeadStatus).includes(status)) return res.status(400).json({ error: "Unknown lead status." });

  const authReq = req as AuthenticatedRequest;
  const actorId = authReq.user?.id || "unknown";
  const actorName = authReq.user?.fullName || "Agent";
  const actorRole = authReq.user?.role || UserRole.AGENT;

  const lead = db.leads[idx];
  // Until now any signed-in user could move any lead by guessing its id. Only the lead's own
  // agent, the admin of its organisation, or a platform admin may.
  if (!canManageLead(db, { id: actorId, role: actorRole }, lead)) {
    return res.status(403).json({ error: "You are not authorized to change this lead." });
  }
  const previousStatus = lead.status;
  applyLeadStatus(lead, status, actorName, lostReason);
  writeDb(db);

  logAudit(
    actorId,
    actorName,
    actorRole,
    "UPDATE_LEAD_STATUS",
    leadId,
    "Lead",
    { status }
  );

  // FIX 9: notify the responsible agent of the status change (skip when the agent themself
  // is the one making the change - no need to notify yourself).
  const owningAgent = db.users.find(u => u.id === lead.agentId);
  if (owningAgent?.email && owningAgent.id !== actorId && previousStatus !== status) {
    sendMockEmail(
      owningAgent.email,
      `[Nerou Finder] Lead Status Changed: ${lead.visitorName}`,
      generateNotificationEmailHtml(
        "Lead Status Changed",
        owningAgent.fullName,
        `<p>The lead <strong>${lead.visitorName}</strong> changed status from <strong>${previousStatus}</strong> to <strong>${status}</strong>.</p>`
      ),
      "lead_status_changed"
    );
  }
  if (owningAgent && owningAgent.id !== actorId && previousStatus !== status) {
    notifyUser(db, owningAgent.id, {
      type: "lead_status_changed",
      title: "Lead Status Changed",
      body: `${lead.visitorName} is now ${status}.`,
      link: lead.id
    });
  }

  // Tell the buyer/visitor once an agent has actually reached out - the single status change
  // that matters most to the person who submitted the inquiry in the first place. Other
  // internal-workflow statuses (ASSIGNED, NEGOTIATION, etc.) stay agent/org-facing only.
  if (lead.visitorEmail && !lead.addedManually && previousStatus !== status && status === LeadStatus.CONTACTED) {
    sendMockEmail(
      lead.visitorEmail,
      "[Nerou Finder] An agent has contacted you",
      generateNotificationEmailHtml(
        "Your Inquiry Was Answered",
        lead.visitorName,
        `<p>Good news - the listing agent has reached out regarding your inquiry. If you haven't heard from them yet, they'll be in touch shortly at ${lead.visitorPhone || "the contact details you provided"}.</p>`
      ),
      "inquiry_contacted"
    );
    // The visitor may also happen to be a logged-in REGISTERED buyer (visitorEmail matching a
    // real account) - if so, push it live too, not just by email.
    const buyerAccount = db.users.find(u => u.email.toLowerCase() === lead.visitorEmail!.toLowerCase());
    if (buyerAccount) {
      notifyUser(db, buyerAccount.id, {
        type: "inquiry_contacted",
        title: "Your Inquiry Was Answered",
        body: "The listing agent has reached out regarding your inquiry.",
        link: lead.id
      });
    }
  }

  writeDb(db);
  res.json({ success: true, lead: db.leads[idx] });
});

// FIX 2: timestamped notes on a lead - persisted, visible on its detail view.
app.post("/api/leads/:id/notes", authMiddleware, (req, res) => {
  const { id } = req.params;
  const { text } = req.body as { text?: string };
  if (!text || !text.trim()) return res.status(400).json({ error: "text is required." });

  const db = readDb();
  const lead = db.leads.find(l => l.id === id);
  if (!lead) return res.status(404).json({ error: "Lead not found" });

  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const isOwnAgent = actor.id === lead.agentId;
  const isOrgAdmin = !!lead.orgId && actor.orgId === lead.orgId && (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!isOwnAgent && !isOrgAdmin) {
    return res.status(403).json({ error: "You are not authorized to add notes to this lead." });
  }

  if (!lead.notes) lead.notes = [];
  const note = {
    id: `note-${Date.now()}`,
    text: text.trim(),
    authorId: actor.id,
    authorName: actor.fullName,
    createdDate: new Date().toISOString()
  };
  lead.notes.unshift(note);
  lead.updatedDate = new Date().toISOString(); // a note is activity: it resets the "untouched" reminder clock
  writeDb(db);

  logAudit(actor.id, actor.fullName, actor.role, "ADD_LEAD_NOTE", id, "Lead", { text: note.text });

  res.json({ success: true, lead });
});

// FIX 2: soft-close/reopen a lead - preserves history, never deletes it.
app.patch("/api/leads/:id/archive", authMiddleware, (req, res) => {
  const { id } = req.params;
  const { isArchived } = req.body as { isArchived?: boolean };

  const db = readDb();
  const lead = db.leads.find(l => l.id === id);
  if (!lead) return res.status(404).json({ error: "Lead not found" });

  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const isOwnAgent = actor.id === lead.agentId;
  const isOrgAdmin = !!lead.orgId && actor.orgId === lead.orgId && (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!isOwnAgent && !isOrgAdmin) {
    return res.status(403).json({ error: "You are not authorized to archive this lead." });
  }

  lead.isArchived = !!isArchived;
  writeDb(db);

  logAudit(actor.id, actor.fullName, actor.role, isArchived ? "ARCHIVE_LEAD" : "UNARCHIVE_LEAD", id, "Lead", {});

  res.json({ success: true, lead });
});

// In-app Lead Notification Center: mark a single lead as opened/viewed by its owning
// agent/org (or a platform admin) - fire-and-forget from the client the moment a lead's
// row/card is opened. Ownership check mirrors POST /api/leads/:id/archive exactly.
app.patch("/api/leads/:id/read", authMiddleware, (req, res) => {
  const { id } = req.params;

  const db = readDb();
  const lead = db.leads.find(l => l.id === id);
  if (!lead) return res.status(404).json({ error: "Lead not found" });

  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const isPlatformAdmin = actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN;
  const isOwnAgent = actor.id === lead.agentId;
  const isOrgAdmin = !!lead.orgId && actor.orgId === lead.orgId && (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!isOwnAgent && !isOrgAdmin && !isPlatformAdmin) {
    return res.status(403).json({ error: "You are not authorized to mark this lead as read." });
  }

  lead.readByRecipient = true;
  writeDb(db);

  res.json({ success: true, lead });
});

// Manually Reassign Lead to a Specific Agent (Agency Admin action, independent of automatic routing policy)
app.patch("/api/leads/:id/assign", authMiddleware, requireRole([UserRole.AGENCY_ADMIN]), (req, res) => {
  const { id } = req.params;
  const { agentId } = req.body;
  if (!agentId) return res.status(400).json({ error: "agentId is required." });

  const db = readDb();
  const leadIdx = db.leads.findIndex(l => l.id === id);
  if (leadIdx === -1) return res.status(404).json({ error: "Lead not found" });

  const authReq = req as AuthenticatedRequest;
  const actorId = authReq.user?.id || "unknown";
  const actor = db.users.find(u => u.id === actorId);
  if (!actor?.orgId) return res.status(403).json({ error: "No organization associated with this account." });

  const lead = db.leads[leadIdx];
  if (lead.orgId !== actor.orgId) {
    return res.status(403).json({ error: "You may only reassign leads belonging to your own organization." });
  }

  const targetAgent = db.users.find(u => u.id === agentId);
  if (!targetAgent || targetAgent.role !== UserRole.AGENT || targetAgent.orgId !== actor.orgId) {
    return res.status(400).json({ error: "Target agent must be a member of your organization." });
  }

  db.leads[leadIdx].agentId = agentId;
  db.leads[leadIdx].status = lead.status === LeadStatus.NEW ? LeadStatus.ASSIGNED : lead.status;
  db.leads[leadIdx].updatedDate = new Date().toISOString();
  writeDb(db);

  logAudit(
    actorId,
    actor.fullName || "Agency Admin",
    UserRole.AGENCY_ADMIN,
    "REASSIGN_LEAD",
    id,
    "Lead",
    { agentId, previousAgentId: lead.agentId }
  );

  // FIX 9: notify the newly-assigned agent.
  if (targetAgent.email) {
    sendMockEmail(
      targetAgent.email,
      `[Nerou Finder] New Lead Assigned: ${lead.visitorName}`,
      generateNotificationEmailHtml(
        "New Lead Assigned To You",
        targetAgent.fullName,
        `<p>A lead, <strong>${lead.visitorName}</strong>, has been assigned to you. Contact: ${lead.visitorPhone}${lead.visitorEmail ? ` / ${lead.visitorEmail}` : ""}.</p>`
      ),
      "lead_assigned"
    );
  }
  notifyUser(db, targetAgent.id, {
    type: "lead_assigned",
    title: "New Lead Assigned To You",
    body: `A lead, ${lead.visitorName}, has been assigned to you.`,
    link: lead.id
  });
  writeDb(db);

  res.json({ success: true, lead: db.leads[leadIdx] });
});

// Delete a Lead (Platform Admin action)
app.delete("/api/admin/leads/:id", (req, res) => {
  const { id } = req.params;
  const db = readDb();
  const idx = db.leads.findIndex(l => l.id === id);
  if (idx === -1) return res.status(404).json({ error: "Lead not found" });

  const [removed] = db.leads.splice(idx, 1);
  writeDb(db);

  const authReq = req as AuthenticatedRequest;
  logAudit(
    authReq.user?.id || "unknown",
    authReq.user?.fullName || "Admin",
    (authReq.user?.role as UserRole) || UserRole.PLATFORM_ADMIN,
    "DELETE_LEAD",
    id,
    "Lead",
    { visitorName: removed.visitorName }
  );

  res.json({ success: true });
});

// Projects API (Developers)
app.get("/api/projects", (req, res) => {
  const db = readDb();
  res.json(db.projects);
});

// Only listing-capable roles may ever create a Project. Previously this endpoint had no role
// restriction at all, and `developerId: projData.developerId || actorId` let any authenticated
// caller create a "project" claiming any developerId they wanted (or silently act as if they
// themselves were the developer). Mirrors LISTING_CREATOR_ROLES used by POST /api/properties.
const PROJECT_CREATOR_ROLES = [UserRole.AGENT, UserRole.AGENCY_ADMIN, UserRole.DEVELOPER_ADMIN, UserRole.PLATFORM_ADMIN];

app.post("/api/projects", authMiddleware, (req, res) => {
  const db = readDb();
  const projData = req.body;

  const authReq = req as AuthenticatedRequest;
  const actorId = authReq.user?.id || "unknown";
  const actorName = authReq.user?.fullName || "Developer";
  const actorRole = (authReq.user?.role as UserRole) || UserRole.DEVELOPER_ADMIN;
  const actor = db.users.find(u => u.id === actorId);

  if (!PROJECT_CREATOR_ROLES.includes(actorRole)) {
    return res.status(403).json({ error: "Your account type is not permitted to create developer projects." });
  }

  const REQUIRED_CREATE_FIELDS = ["name", "description", "city", "district"];
  const missing = REQUIRED_CREATE_FIELDS.filter(f => !projData[f] || (typeof projData[f] === "string" && !projData[f].trim()));
  if (missing.length > 0) {
    return res.status(400).json({ error: `Missing required field(s): ${missing.join(", ")}` });
  }

  // Resolve developerId/isPlatformDeveloper/developerName server-side only - never trust the
  // client for any of these. This is the actual security fix: a non-DEVELOPER_ADMIN/
  // non-PLATFORM_ADMIN caller can never set isPlatformDeveloper true or attach to a real
  // developerId they don't own, regardless of what the request body claims.
  let developerId: string | undefined;
  let isPlatformDeveloper = false;
  let developerName: string;
  let developerNameAr: string | undefined;

  if (actorRole === UserRole.DEVELOPER_ADMIN) {
    if (!actor?.orgId) {
      return res.status(403).json({ error: "Your account is not linked to a developer organization." });
    }
    const org = db.organizations.find(o => o.id === actor.orgId && o.type === OrganizationType.DEVELOPER);
    if (!org) {
      return res.status(403).json({ error: "Your account is not linked to a developer organization." });
    }
    developerId = org.id;
    isPlatformDeveloper = true;
    developerName = org.name;
    developerNameAr = projData.developerNameAr || org.nameAr || org.name;
  } else if (actorRole === UserRole.PLATFORM_ADMIN) {
    // A platform admin may still explicitly attribute a project to an existing platform
    // developer org (e.g. support/back-office entry on the developer's behalf) - but only to
    // an org that genuinely exists and is a DEVELOPER org, never an arbitrary id.
    const org = projData.developerId ? db.organizations.find(o => o.id === projData.developerId && o.type === OrganizationType.DEVELOPER) : undefined;
    if (org) {
      developerId = org.id;
      isPlatformDeveloper = true;
      developerName = projData.developerName || org.name;
      developerNameAr = projData.developerNameAr || org.nameAr || developerName;
    } else {
      if (!projData.developerName || !String(projData.developerName).trim()) {
        return res.status(400).json({ error: "developerName is required when not attaching to an existing platform developer." });
      }
      developerId = undefined;
      isPlatformDeveloper = false;
      developerName = projData.developerName;
      developerNameAr = projData.developerNameAr;
    }
  } else {
    // AGENT / AGENCY_ADMIN representing a real-world developer that has no platform account.
    // There is no account here to protect from impersonation, so no authorization gate applies
    // - but a plain developerName is required since there's no org to resolve one from.
    if (!projData.developerName || !String(projData.developerName).trim()) {
      return res.status(400).json({ error: "developerName is required (the real-world developer's name)." });
    }
    developerId = undefined;
    isPlatformDeveloper = false;
    developerName = projData.developerName;
    developerNameAr = projData.developerNameAr;
  }

  // Soft duplicate-project guard for the isPlatformDeveloper:false path only - the whole point
  // of that path is multiple agents/agencies independently entering the *same* real-world,
  // off-platform development. Without this, each one would silently create its own duplicate
  // Project row instead of grouping under one project with multiple "Represented by" listings.
  // Matches the existing informational duplicate-listing check's normalization approach.
  if (!isPlatformDeveloper) {
    const normName = normalizeForDuplicateMatch(projData.name);
    const normNameAr = normalizeForDuplicateMatch(projData.nameAr);
    const normDistrict = normalizeForDuplicateMatch(projData.district);
    const existingMatch = db.projects.find(p => {
      if (normalizeForDuplicateMatch(p.district) !== normDistrict) return false;
      const pName = normalizeForDuplicateMatch(p.name);
      const pNameAr = normalizeForDuplicateMatch(p.nameAr);
      return (normName && pName === normName) || (normNameAr && pNameAr && pNameAr === normNameAr);
    });
    if (existingMatch) {
      return res.status(409).json({
        error: "A project with this name and district already exists. Attach your listing to the existing project instead of creating a duplicate.",
        existingProject: { id: existingMatch.id, name: existingMatch.name, nameAr: existingMatch.nameAr, district: existingMatch.district }
      });
    }
  }

  const id = `proj-${Date.now()}`;
  const newProject: Project = {
    id,
    developerId,
    developerName,
    developerNameAr,
    isPlatformDeveloper,
    createdByUserId: actorId,
    createdByOrgId: actor?.orgId || undefined,
    name: projData.name,
    nameAr: projData.nameAr || projData.name,
    description: projData.description,
    city: projData.city,
    district: projData.district,
    status: projData.status || "PLANNING",
    deliveryDate: projData.deliveryDate,
    images: projData.images || ["https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80"],
    // FIX 5: PDF brochure - Project.data is persisted as an opaque JSON blob (see
    // server-db.ts's prisma.project.upsert), so this needs no schema migration - it's
    // simply included in the object that already gets serialized wholesale.
    brochureUrl: projData.brochureUrl || undefined,
    createdDate: new Date().toISOString(),
    authorizedAgentIds: [],
    authorizedOrgIds: [],
    representationRequests: []
  };

  db.projects.unshift(newProject);
  writeDb(db);

  logAudit(
    actorId,
    actorName,
    actorRole,
    "CREATE_PROJECT",
    id,
    "Project",
    { name: newProject.name, isPlatformDeveloper }
  );

  res.json(newProject);
});

// An AGENT/AGENCY_ADMIN requests authorization to represent (attach Property listings to) a
// platform-developer's Project. Only meaningful when the target project is isPlatformDeveloper
// - there's no account to ask permission from otherwise.
app.post("/api/projects/:id/representation-requests", authMiddleware, (req, res) => {
  const db = readDb();
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ error: "Project not found." });
  if (!project.isPlatformDeveloper) {
    return res.status(400).json({ error: "This project has no platform developer account to request representation from." });
  }

  const authReq = req as AuthenticatedRequest;
  const actorId = authReq.user?.id || "unknown";
  const actorRole = (authReq.user?.role as UserRole) || UserRole.AGENT;
  if (actorRole !== UserRole.AGENT && actorRole !== UserRole.AGENCY_ADMIN) {
    return res.status(403).json({ error: "Only agents or agency admins may request representation of a developer project." });
  }
  const actor = db.users.find(u => u.id === actorId);
  if (!actor) return res.status(404).json({ error: "User not found." });

  if (!project.representationRequests) project.representationRequests = [];

  // Already authorized - nothing to request.
  const alreadyAuthorized = project.authorizedAgentIds?.includes(actorId) || (actor.orgId && project.authorizedOrgIds?.includes(actor.orgId));
  if (alreadyAuthorized) {
    return res.status(400).json({ error: "You are already an authorized representative of this project." });
  }
  const existingPending = project.representationRequests.find(r => r.requesterUserId === actorId && r.status === "PENDING");
  if (existingPending) {
    return res.status(400).json({ error: "You already have a pending representation request for this project.", request: existingPending });
  }

  const newRequest: RepresentationRequest = {
    id: `rep-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
    requesterUserId: actorId,
    requesterOrgId: actor.orgId,
    requesterName: actor.fullName,
    status: "PENDING",
    requestedDate: new Date().toISOString()
  };
  project.representationRequests.unshift(newRequest);
  writeDb(db);

  logAudit(actorId, actor.fullName, actorRole, "REQUEST_PROJECT_REPRESENTATION", project.id, "Project", { requestId: newRequest.id });

  res.json({ success: true, request: newRequest });
});

// The project's own developer org admin (or a platform admin) lists/approves/rejects
// representation requests. Ownership check mirrors PATCH /api/leads/:id/read's style.
app.get("/api/projects/:id/representation-requests", authMiddleware, (req, res) => {
  const db = readDb();
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ error: "Project not found." });

  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const isPlatformAdmin = actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN;
  const isOwnCreator = actor.id === project.createdByUserId;
  const isOwnOrgAdmin = !!project.developerId && actor.orgId === project.developerId && actor.role === UserRole.DEVELOPER_ADMIN;
  if (!isOwnCreator && !isOwnOrgAdmin && !isPlatformAdmin) {
    return res.status(403).json({ error: "You are not authorized to view this project's representation requests." });
  }

  res.json(project.representationRequests || []);
});

app.patch("/api/projects/:id/representation-requests/:requestId", authMiddleware, (req, res) => {
  const db = readDb();
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ error: "Project not found." });

  const { status } = req.body;
  if (status !== "APPROVED" && status !== "REJECTED") {
    return res.status(400).json({ error: "status must be APPROVED or REJECTED." });
  }

  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const isPlatformAdmin = actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN;
  const isOwnCreator = actor.id === project.createdByUserId;
  const isOwnOrgAdmin = !!project.developerId && actor.orgId === project.developerId && actor.role === UserRole.DEVELOPER_ADMIN;
  if (!isOwnCreator && !isOwnOrgAdmin && !isPlatformAdmin) {
    return res.status(403).json({ error: "You are not authorized to act on this project's representation requests." });
  }

  const request = (project.representationRequests || []).find(r => r.id === req.params.requestId);
  if (!request) return res.status(404).json({ error: "Representation request not found." });
  if (request.status !== "PENDING") {
    return res.status(400).json({ error: `This request was already ${request.status.toLowerCase()}.` });
  }

  request.status = status;

  if (status === "APPROVED") {
    if (!project.authorizedAgentIds) project.authorizedAgentIds = [];
    if (!project.authorizedAgentIds.includes(request.requesterUserId)) {
      project.authorizedAgentIds.push(request.requesterUserId);
    }
    if (request.requesterOrgId) {
      if (!project.authorizedOrgIds) project.authorizedOrgIds = [];
      if (!project.authorizedOrgIds.includes(request.requesterOrgId)) {
        project.authorizedOrgIds.push(request.requesterOrgId);
      }
    }
  }

  writeDb(db);

  logAudit(
    actor.id,
    actor.fullName,
    actor.role,
    status === "APPROVED" ? "APPROVE_PROJECT_REPRESENTATION" : "REJECT_PROJECT_REPRESENTATION",
    project.id,
    "Project",
    { requestId: request.id, requesterUserId: request.requesterUserId }
  );

  // Notify the requester of the outcome.
  const requester = db.users.find(u => u.id === request.requesterUserId);
  if (requester?.email) {
    sendMockEmail(
      requester.email,
      `[Nerou Finder] Representation Request ${status === "APPROVED" ? "Approved" : "Rejected"}: ${project.name}`,
      generateNotificationEmailHtml(
        status === "APPROVED" ? "Representation Request Approved" : "Representation Request Rejected",
        requester.fullName,
        `<p>Your request to represent <strong>${project.name}</strong> has been ${status === "APPROVED" ? "approved. You may now attach listings to this project." : "rejected."}</p>`
      ),
      "project_representation_decision"
    );
  }

  res.json({ success: true, project });
});


// Viewings list
// FIX 7: was previously unauthenticated (any request returned every viewing platform-wide,
// or any agent's viewings by simply guessing an agentId). Admin roles may see everything
// (optionally filtered by ?agentId=); everyone else may only see their own.
app.get("/api/viewings", authMiddleware, (req, res) => {
  const db = readDb();
  const authReq = req as AuthenticatedRequest;
  const actor = authReq.user;
  if (!actor) return res.status(401).json({ error: "Access token missing or invalid." });
  const isAdmin = actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN;

  const { agentId } = req.query;
  let viewings = scopedViewings(db, actor);
  if (isAdmin && agentId) viewings = viewings.filter(v => v.agentId === agentId);
  res.json(viewings);
});

app.post("/api/viewings/status", authMiddleware, (req, res) => {
  const { viewingId, status } = req.body;
  const db = readDb();
  const idx = db.viewings.findIndex(v => v.id === viewingId);
  if (idx === -1) return res.status(404).json({ error: "Viewing not found" });
  if (!(VIEWING_STATUSES as readonly string[]).includes(status)) return res.status(400).json({ error: "Unknown viewing status." });

  const authReq = req as AuthenticatedRequest;
  const actorId = authReq.user?.id || "unknown";
  const actorName = authReq.user?.fullName || "Agent";
  const actorRole = authReq.user?.role || UserRole.AGENT;

  const viewing = db.viewings[idx];
  // Same rule as the lead: its own agent, its organisation's admin, or a platform admin.
  const viewingLead = db.leads.find(l => l.id === viewing.leadId);
  const mayChange =
    viewing.agentId === actorId ||
    (isPlatformAdminRole(actorRole) && !viewingLead?.addedManually) ||
    (!!viewingLead && canManageLead(db, { id: actorId, role: actorRole }, viewingLead));
  if (!mayChange) return res.status(403).json({ error: "You are not authorized to change this viewing." });
  const previousStatus = viewing.status;
  viewing.status = status;
  // Confirming a viewing moves an early-stage lead to "viewing scheduled" by itself.
  if (
    viewingLead &&
    status === "CONFIRMED" &&
    [LeadStatus.NEW, LeadStatus.ASSIGNED, LeadStatus.CONTACTED, LeadStatus.VIEWING_REQUESTED].includes(viewingLead.status)
  ) {
    applyLeadStatus(viewingLead, LeadStatus.VIEWING_SCHEDULED, actorName);
  }
  writeDb(db);

  logAudit(
    actorId,
    actorName,
    actorRole,
    "UPDATE_VIEWING_STATUS",
    viewingId,
    "Viewing",
    { status }
  );

  // FIX 9: notify the visitor who requested the viewing, if they left an email.
  const relatedLead = db.leads.find(l => l.id === viewing.leadId);
  if (relatedLead?.visitorEmail && !relatedLead.addedManually && previousStatus !== status) {
    sendMockEmail(
      relatedLead.visitorEmail,
      "[Nerou Finder] Your Viewing Request Status Changed",
      generateNotificationEmailHtml(
        "Viewing Request Update",
        relatedLead.visitorName,
        `<p>Your viewing request for ${viewing.preferredDate} at ${viewing.preferredTimeSlot} is now <strong>${status}</strong>.</p>`
      ),
      "viewing_status_changed"
    );
    const buyerAccount = db.users.find(u => u.email.toLowerCase() === relatedLead.visitorEmail!.toLowerCase());
    if (buyerAccount) {
      notifyUser(db, buyerAccount.id, {
        type: "viewing_status_changed",
        title: "Viewing Request Update",
        body: `Your viewing request is now ${status}.`,
        link: viewing.propertyId
      });
      writeDb(db);
    }
  }

  res.json({ success: true, viewing: db.viewings[idx] });
});

// =============================================================================
// SALES DESK (CRM): follow-ups, viewing schedule, deals & commissions, reports, reminders
// =============================================================================
// The lead inbox and pipeline stages already existed (POST /api/leads/status, notes, archive,
// assign). This adds the working layer on top: a follow-up date per client, a calendar of
// viewings the agent can schedule, a ledger of closed deals with the agent's own commission,
// CSV reports of all of it, and automatic reminder emails.

type CrmDb = ReturnType<typeof readDb>;
type CrmActor = { id: string; role: string };

function isPlatformAdminRole(role: string): boolean {
  return role === UserRole.PLATFORM_ADMIN || role === UserRole.SUPER_ADMIN;
}

/** The organisation an agency/developer admin runs (undefined for everyone else). */
function adminOrgIdOf(db: CrmDb, actor: CrmActor): string | undefined {
  if (actor.role !== UserRole.AGENCY_ADMIN && actor.role !== UserRole.DEVELOPER_ADMIN) return undefined;
  return db.users.find(u => u.id === actor.id)?.orgId;
}

/** May this person work (move, schedule, follow up) this lead? Its own agent, the admin of the
 *  organisation it belongs to, or a platform admin. */
function canManageLead(db: CrmDb, actor: CrmActor, lead: Lead): boolean {
  if (isPlatformAdminRole(actor.role)) return !lead.addedManually; // hand-added clients are the broker's private records
  if (lead.agentId && lead.agentId === actor.id) return true;
  const orgId = adminOrgIdOf(db, actor);
  return !!orgId && lead.orgId === orgId;
}

/** Same visibility rule as GET /api/leads: own leads for an agent, the whole organisation for
 *  its admin, everything for a platform admin. */
function scopedLeads(db: CrmDb, actor: CrmActor): Lead[] {
  if (isPlatformAdminRole(actor.role)) return db.leads.filter(l => !l.addedManually);
  const orgId = adminOrgIdOf(db, actor);
  return orgId ? db.leads.filter(l => l.orgId === orgId) : db.leads.filter(l => l.agentId === actor.id);
}

function scopedViewings(db: CrmDb, actor: CrmActor): ViewingRequest[] {
  if (isPlatformAdminRole(actor.role)) {
    const privateLeadIds = new Set(db.leads.filter(l => l.addedManually).map(l => l.id));
    return db.viewings.filter(v => !privateLeadIds.has(v.leadId));
  }
  const orgId = adminOrgIdOf(db, actor);
  if (!orgId) return db.viewings.filter(v => v.agentId === actor.id);
  const orgAgentIds = new Set(db.users.filter(u => u.orgId === orgId).map(u => u.id));
  return db.viewings.filter(v => orgAgentIds.has(v.agentId));
}

function scopedDeals(db: CrmDb, actor: CrmActor): Deal[] {
  const deals = db.deals || [];
  if (isPlatformAdminRole(actor.role)) return []; // an agent's commission ledger is theirs alone
  const orgId = adminOrgIdOf(db, actor);
  return orgId ? deals.filter(d => d.orgId === orgId) : deals.filter(d => d.agentId === actor.id);
}

function canManageDeal(db: CrmDb, actor: CrmActor, deal: Deal): boolean {
  if (deal.agentId === actor.id) return true;
  const orgId = adminOrgIdOf(db, actor);
  return !!orgId && deal.orgId === orgId;
}

/** Move a lead to a pipeline stage, keeping the timeline. A won/lost lead has no next follow-up. */
function applyLeadStatus(lead: Lead, status: LeadStatus, byName: string, lostReason?: string) {
  const now = new Date().toISOString();
  lead.status = status;
  lead.updatedDate = now;
  if (!lead.stageHistory) lead.stageHistory = [];
  lead.stageHistory.push({ status, date: now, byName });
  if (isClosedStatus(status)) lead.nextFollowUpDate = undefined;
  if (status === LeadStatus.LOST) lead.lostReason = lostReason ? lostReason.trim().slice(0, 300) : lead.lostReason;
  if (status !== LeadStatus.LOST) lead.lostReason = undefined;
}

/** "YYYY-MM-DD" that is a real calendar date. */
function isValidDateString(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function money(n: number): string {
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

// One call gives the Sales Desk screen everything it shows - already limited to what this
// person may see (own records for an agent, the whole organisation for its admin).
app.get("/api/crm/overview", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const titleOf = (propertyId?: string) => (propertyId ? db.properties.find(p => p.id === propertyId)?.title : undefined) || "";
  const agentName = (id?: string) => db.users.find(u => u.id === id)?.fullName || "";

  const leads = scopedLeads(db, actor)
    .filter(l => !l.isArchived && !isAnonymousClickLead(l))
    .map(l => ({ ...l, propertyTitle: titleOf(l.propertyId), agentName: agentName(l.agentId) }));
  const viewings = scopedViewings(db, actor).map(v => {
    const lead = db.leads.find(l => l.id === v.leadId);
    return {
      ...v,
      propertyTitle: titleOf(v.propertyId),
      agentName: agentName(v.agentId),
      visitorName: lead?.visitorName || "",
      visitorPhone: lead?.visitorPhone || "",
      visitorWhatsapp: lead?.visitorWhatsapp || ""
    };
  });
  const me = db.users.find(u => u.id === actor.id);
  const orgId = adminOrgIdOf(db, actor);
  const team = orgId
    ? db.users.filter(u => u.orgId === orgId).map(u => ({ id: u.id, fullName: u.fullName }))
    : [];

  const properties = db.properties
    .filter(p => (orgId ? p.orgId === orgId : p.agentId === actor.id))
    .slice(0, 300)
    .map(p => ({ id: p.id, title: p.title }));

  res.json({
    leads,
    viewings,
    deals: scopedDeals(db, actor).map(d => ({ ...d, agentName: agentName(d.agentId) })),
    settings: { followUpRemindersEnabled: me?.followUpRemindersEnabled !== false },
    isOrgAdmin: !!orgId,
    canEditDeals: actor.role === UserRole.AGENT || !!orgId,
    team,
    properties,
    reminderEmail: me?.email || "",
    tasks: scopedTasks(db, actor).map(t => ({
      ...t,
      agentName: agentName(t.agentId),
      leadName: t.leadId ? db.leads.find(l => l.id === t.leadId)?.visitorName || "" : "",
      dealTitle: t.dealId ? (db.deals || []).find(d => d.id === t.dealId)?.propertyTitle || "" : ""
    }))
  });
});

app.patch("/api/crm/settings", authMiddleware, (req, res) => {
  const { followUpRemindersEnabled } = req.body as { followUpRemindersEnabled?: unknown };
  if (typeof followUpRemindersEnabled !== "boolean") {
    return res.status(400).json({ error: "followUpRemindersEnabled must be true or false." });
  }
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const me = db.users.find(u => u.id === actor.id);
  if (!me) return res.status(404).json({ error: "User not found." });
  me.followUpRemindersEnabled = followUpRemindersEnabled;
  writeDb(db);
  res.json({ success: true, settings: { followUpRemindersEnabled } });
});

// Set (or clear, with null) when the agent plans to contact this client next. A bare date means
// 08:00 in Qatar that day.
app.patch("/api/leads/:id/follow-up", authMiddleware, (req, res) => {
  const { nextFollowUpDate } = req.body as { nextFollowUpDate?: string | null };
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const lead = db.leads.find(l => l.id === req.params.id);
  if (!lead) return res.status(404).json({ error: "Lead not found" });
  if (!canManageLead(db, actor, lead)) return res.status(403).json({ error: "You are not authorized to change this lead." });

  if (nextFollowUpDate === null) {
    lead.nextFollowUpDate = undefined;
  } else if (isValidDateString(nextFollowUpDate)) {
    lead.nextFollowUpDate = `${nextFollowUpDate}T05:00:00.000Z`; // 08:00 Qatar (UTC+3)
  } else if (typeof nextFollowUpDate === "string" && !Number.isNaN(Date.parse(nextFollowUpDate)) && /^\d{4}-\d{2}-\d{2}T/.test(nextFollowUpDate)) {
    lead.nextFollowUpDate = new Date(nextFollowUpDate).toISOString();
  } else {
    return res.status(400).json({ error: "nextFollowUpDate must be a date (YYYY-MM-DD) or null." });
  }
  // A new date re-arms the reminders for this lead.
  lead.lastReminderAt = undefined;
  lead.reminderCount = 0;
  lead.updatedDate = new Date().toISOString();
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "SET_LEAD_FOLLOW_UP", lead.id, "Lead", { nextFollowUpDate: lead.nextFollowUpDate || null });
  res.json({ success: true, lead });
});

// ---------------------------------------------------------------------------------------------
// Clients registered by hand (calls, walk-ins, referrals, social media, an existing client list)
// ---------------------------------------------------------------------------------------------
// A broker's clients do not all arrive through the platform. These routes let them put ANY client
// into the same pipeline, follow-ups, viewings and deals. They are the broker's private records:
// see Lead.addedManually in src/types.ts for what that means (hidden from platform admins, never
// counted in platform statistics, never used for review eligibility, never emailed by us).
const MANUAL_START_STAGES: LeadStatus[] = [LeadStatus.NEW, LeadStatus.CONTACTED, LeadStatus.VIEWING_SCHEDULED, LeadStatus.NEGOTIATION];

/** Who the new client belongs to: the caller (an agent) or, for an organisation admin, a member of
 *  their organisation (default: themselves). */
function resolveClientOwner(db: CrmDb, actor: CrmActor, wantedAgentId?: unknown): { agentId: string; orgId?: string } | { error: string; status: number } {
  const me = db.users.find(u => u.id === actor.id);
  if (!me) return { error: "User not found.", status: 404 };
  const orgId = adminOrgIdOf(db, actor);
  if (actor.role !== UserRole.AGENT && !orgId) return { error: "Only agents and agency/developer admins can add clients.", status: 403 };
  if (orgId && typeof wantedAgentId === "string" && wantedAgentId && wantedAgentId !== me.id) {
    const owner = db.users.find(u => u.id === wantedAgentId);
    if (!owner || owner.orgId !== orgId) return { error: "agentId must be a member of your organisation.", status: 400 };
    return { agentId: owner.id, orgId: owner.orgId };
  }
  return { agentId: me.id, orgId: me.orgId };
}

function findDuplicateClient(db: CrmDb, agentId: string, input: ClientInput): Lead | undefined {
  const keys = [phoneKey(input.phone), phoneKey(input.whatsapp)].filter(Boolean);
  if (keys.length === 0) return undefined;
  return db.leads.find(l => l.agentId === agentId && [phoneKey(l.visitorPhone), phoneKey(l.visitorWhatsapp)].some(k => k && keys.includes(k)));
}

function buildManualLead(owner: { agentId: string; orgId?: string }, input: ClientInput, byName: string, extra: { propertyId?: string; status?: LeadStatus } = {}): Lead {
  const now = new Date().toISOString();
  const status = extra.status || LeadStatus.NEW;
  const noteId = `note-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
  return {
    id: `lead-man-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    propertyId: extra.propertyId,
    visitorName: input.name,
    visitorPhone: input.phone || input.whatsapp || "",
    visitorWhatsapp: input.whatsapp || input.phone,
    visitorEmail: input.email,
    message: input.interest || "",
    contactMethod: input.source === "WHATSAPP" ? "WHATSAPP" : input.source === "PHONE_CALL" ? "CALL" : "INQUIRY",
    status,
    agentId: owner.agentId,
    orgId: owner.orgId,
    createdDate: now,
    updatedDate: now,
    readByRecipient: true,
    addedManually: true,
    source: input.source,
    budget: input.budget,
    interest: input.interest,
    notes: input.notes ? [{ id: noteId, text: input.notes, authorId: owner.agentId, authorName: byName, createdDate: now }] : undefined,
    stageHistory: [{ status, date: now, byName }]
  };
}

/** A listing the owner may attach a client to: their own, or their organisation's. */
function ownerMayUseProperty(db: CrmDb, owner: { agentId: string; orgId?: string }, propertyId: string): boolean {
  const p = db.properties.find(x => x.id === propertyId);
  return !!p && (p.agentId === owner.agentId || (!!owner.orgId && p.orgId === owner.orgId));
}

app.post("/api/crm/clients", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const b = req.body as Record<string, unknown>;
  const owner = resolveClientOwner(db, actor, b.agentId);
  if ("error" in owner) return res.status(owner.status).json({ error: owner.error });

  const checked = validateClientInput(b);
  if (checked.ok === false) return res.status(400).json({ error: checked.error });

  let status = LeadStatus.NEW;
  if (b.status !== undefined && b.status !== null && b.status !== "") {
    if (!MANUAL_START_STAGES.includes(b.status as LeadStatus)) return res.status(400).json({ error: "A new client can start as New, Contacted, Viewing or Negotiation." });
    status = b.status as LeadStatus;
  }
  let propertyId: string | undefined;
  if (typeof b.propertyId === "string" && b.propertyId) {
    if (!ownerMayUseProperty(db, owner, b.propertyId)) return res.status(400).json({ error: "propertyId must be one of your listings." });
    propertyId = b.propertyId;
  }
  if (b.nextFollowUpDate !== undefined && b.nextFollowUpDate !== null && b.nextFollowUpDate !== "" && !isValidDateString(b.nextFollowUpDate)) {
    return res.status(400).json({ error: "nextFollowUpDate must be a date (YYYY-MM-DD)." });
  }

  const dup = findDuplicateClient(db, owner.agentId, checked.value);
  if (dup && b.allowDuplicate !== true) {
    return res.status(409).json({ error: `You already have a client with this number: ${dup.visitorName}.`, duplicate: { id: dup.id, name: dup.visitorName } });
  }

  const lead = buildManualLead(owner, checked.value, (req as AuthenticatedRequest).user!.fullName, { propertyId, status });
  if (isValidDateString(b.nextFollowUpDate)) lead.nextFollowUpDate = `${b.nextFollowUpDate}T05:00:00.000Z`;
  db.leads.unshift(lead);
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "ADD_CLIENT", lead.id, "Lead", { source: lead.source });
  res.json({ success: true, lead });
});

// Bulk add from a spreadsheet the agent already has. Rows that are invalid or already exist (same
// phone) are skipped and reported, never silently dropped.
app.post("/api/crm/clients/import", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const body = req.body as { clients?: unknown; agentId?: unknown };
  const owner = resolveClientOwner(db, actor, body.agentId);
  if ("error" in owner) return res.status(owner.status).json({ error: owner.error });
  if (!Array.isArray(body.clients) || body.clients.length === 0) return res.status(400).json({ error: "clients must be a non-empty list." });
  if (body.clients.length > 500) return res.status(400).json({ error: "You can import up to 500 clients at a time." });

  const byName = (req as AuthenticatedRequest).user!.fullName;
  const created: Lead[] = [];
  const skipped: { row: number; name: string; reason: string }[] = [];
  const seen = new Set<string>();
  body.clients.forEach((raw, i) => {
    const row = i + 2; // the file's row number, counting its header as row 1
    if (!raw || typeof raw !== "object") return skipped.push({ row, name: "", reason: "Not a client row." });
    const checked = validateClientInput(raw as Record<string, unknown>);
    const name = String((raw as any).name ?? "").slice(0, 120);
    if (checked.ok === false) return skipped.push({ row, name, reason: checked.error });
    const keys = [phoneKey(checked.value.phone), phoneKey(checked.value.whatsapp)].filter(Boolean);
    if (keys.some(k => seen.has(k))) return skipped.push({ row, name, reason: "Same number appears earlier in the file." });
    if (findDuplicateClient(db, owner.agentId, checked.value)) return skipped.push({ row, name, reason: "Already in your clients." });
    keys.forEach(k => seen.add(k));
    created.push(buildManualLead(owner, checked.value, byName));
  });
  if (created.length > 0) {
    db.leads.unshift(...created);
    writeDb(db);
    logAudit(actor.id, byName, actor.role, "IMPORT_CLIENTS", owner.agentId, "Lead", { created: created.length, skipped: skipped.length });
  }
  res.json({ success: true, created: created.length, skipped });
});

// Edit the details of a client the agent registered. (A platform inquiry's contact details are
// what the visitor submitted, so those stay as they are.)
app.patch("/api/crm/clients/:id", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const lead = db.leads.find(l => l.id === req.params.id);
  if (!lead || !lead.addedManually || !canManageLead(db, actor, lead)) return res.status(404).json({ error: "Client not found" });
  const b = req.body as Record<string, unknown>;

  const checked = validateClientInput({
    name: lead.visitorName, phone: lead.visitorPhone, whatsapp: lead.visitorWhatsapp, email: lead.visitorEmail,
    source: lead.source, interest: lead.interest, budget: lead.budget, ...b
  });
  if (checked.ok === false) return res.status(400).json({ error: checked.error });
  if (b.propertyId !== undefined) {
    if (b.propertyId === null || b.propertyId === "") lead.propertyId = undefined;
    else if (typeof b.propertyId === "string" && ownerMayUseProperty(db, { agentId: lead.agentId || "", orgId: lead.orgId }, b.propertyId)) lead.propertyId = b.propertyId;
    else return res.status(400).json({ error: "propertyId must be one of the listings." });
  }
  const v = checked.value;
  lead.visitorName = v.name;
  lead.visitorPhone = v.phone || v.whatsapp || "";
  lead.visitorWhatsapp = v.whatsapp || v.phone;
  lead.visitorEmail = v.email;
  lead.source = v.source;
  lead.interest = v.interest;
  lead.budget = v.budget;
  lead.message = v.interest || "";
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "UPDATE_CLIENT", lead.id, "Lead", {});
  res.json({ success: true, lead });
});

// Delete a client the agent registered (their own data, so they can erase it): the client, its
// viewings, and the link from any deal (the deal itself stays in the ledger).
app.delete("/api/crm/clients/:id", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const idx = db.leads.findIndex(l => l.id === req.params.id);
  const lead = idx >= 0 ? db.leads[idx] : undefined;
  if (!lead || !lead.addedManually || !canManageLead(db, actor, lead)) return res.status(404).json({ error: "Client not found" });
  db.leads.splice(idx, 1);
  db.viewings = db.viewings.filter(v => v.leadId !== lead.id);
  for (const d of db.deals || []) if (d.leadId === lead.id) d.leadId = undefined;
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "DELETE_CLIENT", lead.id, "Lead", {});
  res.json({ success: true });
});

// ---------------------------------------------------------------------------------------------
// Viewing schedule
// ---------------------------------------------------------------------------------------------
const VIEWING_STATUSES = ["REQUESTED", "CONFIRMED", "RESCHEDULED", "COMPLETED", "CANCELLED"] as const;

function viewingEmailBody(v: { preferredDate: string; preferredTimeSlot: string }, propertyTitle: string, intro: string): string {
  return `<p>${intro}</p>
    <p><strong>${escapeHtml(propertyTitle || "Property viewing")}</strong><br/>
    ${escapeHtml(v.preferredDate)} &middot; ${escapeHtml(v.preferredTimeSlot)}</p>`;
}

// The agent puts a viewing in their calendar for one of their leads.
app.post("/api/viewings", authMiddleware, (req, res) => {
  const { leadId, preferredDate, preferredTimeSlot, notes } = req.body as {
    leadId?: string; preferredDate?: string; preferredTimeSlot?: string; notes?: string;
  };
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const lead = db.leads.find(l => l.id === leadId);
  if (!lead) return res.status(404).json({ error: "Lead not found" });
  if (!canManageLead(db, actor, lead)) return res.status(403).json({ error: "You are not authorized to schedule a viewing for this lead." });
  if (!isValidDateString(preferredDate)) return res.status(400).json({ error: "preferredDate must be a date (YYYY-MM-DD)." });
  if (typeof preferredTimeSlot !== "string" || !preferredTimeSlot.trim() || preferredTimeSlot.length > 40) {
    return res.status(400).json({ error: "preferredTimeSlot is required (up to 40 characters)." });
  }
  if (!lead.agentId) return res.status(400).json({ error: "This lead has no responsible agent yet - assign it first." });

  const viewing: ViewingRequest = {
    id: `view-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    leadId: lead.id,
    propertyId: lead.propertyId || "",
    agentId: lead.agentId,
    preferredDate,
    preferredTimeSlot: preferredTimeSlot.trim(),
    status: "CONFIRMED",
    notes: typeof notes === "string" && notes.trim() ? notes.trim().slice(0, 500) : undefined,
    createdDate: new Date().toISOString(),
    scheduledByAgent: true
  };
  db.viewings.unshift(viewing);
  if (!isClosedStatus(lead.status) && lead.status !== LeadStatus.NEGOTIATION && lead.status !== LeadStatus.VIEWING_SCHEDULED) {
    applyLeadStatus(lead, LeadStatus.VIEWING_SCHEDULED, (req as AuthenticatedRequest).user!.fullName);
  }
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "SCHEDULE_VIEWING", viewing.id, "Viewing", { leadId: lead.id, preferredDate, preferredTimeSlot: viewing.preferredTimeSlot });

  if (lead.visitorEmail && !lead.addedManually) {
    const title = db.properties.find(p => p.id === lead.propertyId)?.title || "";
    sendMockEmail(
      lead.visitorEmail,
      "[Nerou Finder] Your viewing is confirmed",
      generateNotificationEmailHtml("Viewing Confirmed", lead.visitorName, viewingEmailBody(viewing, title, "Your property viewing has been scheduled:")),
      "viewing_scheduled"
    );
  }
  res.json({ success: true, viewing, lead });
});

// Change a viewing's date/time/notes (reschedule). The client is told, and the day-before
// reminder is re-armed for the new slot.
app.patch("/api/viewings/:id", authMiddleware, (req, res) => {
  const { preferredDate, preferredTimeSlot, notes } = req.body as { preferredDate?: string; preferredTimeSlot?: string; notes?: string };
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const viewing = db.viewings.find(v => v.id === req.params.id);
  if (!viewing) return res.status(404).json({ error: "Viewing not found" });
  const lead = db.leads.find(l => l.id === viewing.leadId);
  const owns = viewing.agentId === actor.id || (isPlatformAdminRole(actor.role) && !lead?.addedManually) || (!!lead && canManageLead(db, actor, lead));
  if (!owns) return res.status(403).json({ error: "You are not authorized to change this viewing." });

  let moved = false;
  if (preferredDate !== undefined) {
    if (!isValidDateString(preferredDate)) return res.status(400).json({ error: "preferredDate must be a date (YYYY-MM-DD)." });
    if (preferredDate !== viewing.preferredDate) moved = true;
    viewing.preferredDate = preferredDate;
  }
  if (preferredTimeSlot !== undefined) {
    if (typeof preferredTimeSlot !== "string" || !preferredTimeSlot.trim() || preferredTimeSlot.length > 40) {
      return res.status(400).json({ error: "preferredTimeSlot must be 1-40 characters." });
    }
    if (preferredTimeSlot.trim() !== viewing.preferredTimeSlot) moved = true;
    viewing.preferredTimeSlot = preferredTimeSlot.trim();
  }
  if (notes !== undefined) viewing.notes = typeof notes === "string" && notes.trim() ? notes.trim().slice(0, 500) : undefined;
  if (moved) {
    viewing.status = "CONFIRMED";
    viewing.reminderSentFor = undefined;
  }
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "UPDATE_VIEWING", viewing.id, "Viewing", { preferredDate: viewing.preferredDate, preferredTimeSlot: viewing.preferredTimeSlot });

  if (moved && lead?.visitorEmail && !lead.addedManually) {
    const title = db.properties.find(p => p.id === viewing.propertyId)?.title || "";
    sendMockEmail(
      lead.visitorEmail,
      "[Nerou Finder] Your viewing was rescheduled",
      generateNotificationEmailHtml("Viewing Rescheduled", lead.visitorName, viewingEmailBody(viewing, title, "Your viewing has a new date and time:")),
      "viewing_rescheduled"
    );
  }
  res.json({ success: true, viewing });
});

// ---------------------------------------------------------------------------------------------
// Deals & commissions (the agent's own books)
// ---------------------------------------------------------------------------------------------
function readMoney(v: unknown, max: number): number | undefined | "invalid" {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : "invalid";
}

app.get("/api/deals", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  res.json(scopedDeals(db, actor));
});

app.post("/api/deals", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const orgId = adminOrgIdOf(db, actor);
  if (actor.role !== UserRole.AGENT && !orgId) {
    return res.status(403).json({ error: "Only agents and agency/developer admins can record deals." });
  }
  const b = req.body as Record<string, unknown>;

  const dealType = b.dealType;
  if (dealType !== "SALE" && dealType !== "RENT") return res.status(400).json({ error: "dealType must be SALE or RENT." });
  const dealValue = readMoney(b.dealValue, 1e11);
  if (dealValue === undefined || dealValue === "invalid" || dealValue <= 0) {
    return res.status(400).json({ error: "dealValue must be a positive number." });
  }
  const commissionRate = readMoney(b.commissionRate, 100);
  if (commissionRate === "invalid") return res.status(400).json({ error: "commissionRate must be between 0 and 100." });
  const commissionAmountIn = readMoney(b.commissionAmount, dealValue);
  if (commissionAmountIn === "invalid") return res.status(400).json({ error: "commissionAmount must be between 0 and the deal value." });
  const closedDate = b.closedDate === undefined || b.closedDate === "" ? qatarDate(Date.now()) : b.closedDate;
  if (!isValidDateString(closedDate)) return res.status(400).json({ error: "closedDate must be a date (YYYY-MM-DD)." });

  // A rental can carry the date its contract ends: that is what the renewal reminders count from.
  let contractEndDate: string | undefined;
  if (b.contractEndDate !== undefined && b.contractEndDate !== null && b.contractEndDate !== "") {
    if (dealType !== "RENT") return res.status(400).json({ error: "Only a rental has a contract end date." });
    if (!isValidDateString(b.contractEndDate)) return res.status(400).json({ error: "contractEndDate must be a date (YYYY-MM-DD)." });
    if (b.contractEndDate <= closedDate) return res.status(400).json({ error: "The contract must end after the closing date." });
    contractEndDate = b.contractEndDate;
  }
  // The deal this one renews (the old contract is then marked renewed and stops reminding).
  let renewedDeal: Deal | undefined;
  if (b.renewsDealId !== undefined && b.renewsDealId !== null && b.renewsDealId !== "") {
    renewedDeal = (db.deals || []).find(d => d.id === b.renewsDealId);
    if (!renewedDeal || !canManageDeal(db, actor, renewedDeal)) return res.status(404).json({ error: "The deal to renew was not found." });
  }

  // Linked to a lead: fill in client/listing from it, and mark it won.
  let lead: Lead | undefined;
  if (b.leadId !== undefined && b.leadId !== null && b.leadId !== "") {
    lead = db.leads.find(l => l.id === b.leadId);
    if (!lead) return res.status(404).json({ error: "Lead not found" });
    if (!canManageLead(db, actor, lead)) return res.status(403).json({ error: "You are not authorized to record a deal for this lead." });
  }

  // Who earned it: the caller, or (for an organisation admin) one of their own agents.
  let agentId = actor.id;
  if (orgId) {
    const wanted = (typeof b.agentId === "string" && b.agentId) || lead?.agentId || actor.id;
    const wantedUser = db.users.find(u => u.id === wanted);
    if (!wantedUser || wantedUser.orgId !== orgId) return res.status(400).json({ error: "agentId must be a member of your organisation." });
    agentId = wantedUser.id;
  }
  const owner = db.users.find(u => u.id === agentId)!;

  const propertyId = (typeof b.propertyId === "string" && b.propertyId) || lead?.propertyId || undefined;
  const propertyTitle = String(b.propertyTitle || (propertyId ? db.properties.find(p => p.id === propertyId)?.title : "") || "").trim().slice(0, 200);
  const clientName = String(b.clientName || lead?.visitorName || "").trim().slice(0, 200);
  if (!propertyTitle) return res.status(400).json({ error: "propertyTitle is required." });
  if (!clientName) return res.status(400).json({ error: "clientName is required." });

  const commissionAmount = commissionAmountIn !== undefined
    ? commissionAmountIn
    : commissionRate !== undefined ? computeCommission(dealValue, commissionRate) : 0;
  const received = b.commissionStatus === "RECEIVED";
  const now = new Date().toISOString();
  const deal: Deal = {
    id: `deal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    agentId,
    orgId: owner.orgId,
    leadId: lead?.id,
    propertyId,
    propertyTitle,
    clientName,
    dealType,
    dealValue,
    currency: "QAR",
    commissionRate,
    commissionAmount,
    commissionStatus: received ? "RECEIVED" : "EXPECTED",
    commissionReceivedDate: received ? closedDate : undefined,
    status: "CLOSED",
    closedDate,
    notes: typeof b.notes === "string" && b.notes.trim() ? b.notes.trim().slice(0, 1000) : undefined,
    createdDate: now,
    updatedDate: now,
    contractEndDate,
    renewalStatus: contractEndDate ? "PENDING" : undefined,
    renewalRemindersSent: contractEndDate ? [] : undefined,
    renewsDealId: renewedDeal?.id
  };
  if (!db.deals) db.deals = [];
  db.deals.unshift(deal);
  if (renewedDeal) {
    renewedDeal.renewalStatus = "RENEWED";
    renewedDeal.updatedDate = now;
  }
  if (lead && lead.status !== LeadStatus.CONVERTED) applyLeadStatus(lead, LeadStatus.CONVERTED, "Deal recorded");
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "CREATE_DEAL", deal.id, "Deal", { dealType, dealValue, commissionAmount });
  res.json({ success: true, deal });
});

app.patch("/api/deals/:id", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const deal = (db.deals || []).find(d => d.id === req.params.id);
  if (!deal || !canManageDeal(db, actor, deal)) return res.status(404).json({ error: "Deal not found" }); // 404 for strangers too
  const b = req.body as Record<string, unknown>;

  if (b.dealType !== undefined) {
    if (b.dealType !== "SALE" && b.dealType !== "RENT") return res.status(400).json({ error: "dealType must be SALE or RENT." });
    deal.dealType = b.dealType;
    if (b.dealType === "SALE") { // a sale has no contract to renew
      deal.contractEndDate = undefined;
      deal.renewalStatus = undefined;
      deal.renewalRemindersSent = undefined;
    }
  }
  if (b.dealValue !== undefined) {
    const v = readMoney(b.dealValue, 1e11);
    if (v === undefined || v === "invalid" || v <= 0) return res.status(400).json({ error: "dealValue must be a positive number." });
    deal.dealValue = v;
  }
  if (b.commissionRate !== undefined) {
    const r = readMoney(b.commissionRate, 100);
    if (r === "invalid") return res.status(400).json({ error: "commissionRate must be between 0 and 100." });
    deal.commissionRate = r;
  }
  if (b.commissionAmount !== undefined) {
    const a = readMoney(b.commissionAmount, deal.dealValue);
    if (a === "invalid" || a === undefined) return res.status(400).json({ error: "commissionAmount must be between 0 and the deal value." });
    deal.commissionAmount = a;
  } else if ((b.dealValue !== undefined || b.commissionRate !== undefined) && deal.commissionRate !== undefined) {
    deal.commissionAmount = computeCommission(deal.dealValue, deal.commissionRate);
  }
  if (b.closedDate !== undefined) {
    if (!isValidDateString(b.closedDate)) return res.status(400).json({ error: "closedDate must be a date (YYYY-MM-DD)." });
    deal.closedDate = b.closedDate;
  }
  if (b.status !== undefined) {
    if (b.status !== "CLOSED" && b.status !== "CANCELLED") return res.status(400).json({ error: "status must be CLOSED or CANCELLED." });
    deal.status = b.status;
  }
  if (b.commissionStatus !== undefined) {
    if (b.commissionStatus !== "EXPECTED" && b.commissionStatus !== "RECEIVED") return res.status(400).json({ error: "commissionStatus must be EXPECTED or RECEIVED." });
    deal.commissionStatus = b.commissionStatus;
    deal.commissionReceivedDate = b.commissionStatus === "RECEIVED" ? (deal.commissionReceivedDate || qatarDate(Date.now())) : undefined;
  }
  if (b.contractEndDate !== undefined) {
    if (b.contractEndDate === null || b.contractEndDate === "") {
      deal.contractEndDate = undefined;
      deal.renewalStatus = undefined;
      deal.renewalRemindersSent = undefined;
    } else {
      if (deal.dealType !== "RENT") return res.status(400).json({ error: "Only a rental has a contract end date." });
      if (!isValidDateString(b.contractEndDate)) return res.status(400).json({ error: "contractEndDate must be a date (YYYY-MM-DD)." });
      if (b.contractEndDate <= deal.closedDate) return res.status(400).json({ error: "The contract must end after the closing date." });
      if (b.contractEndDate !== deal.contractEndDate) deal.renewalRemindersSent = []; // a new end date re-arms the reminders
      deal.contractEndDate = b.contractEndDate;
      deal.renewalStatus = deal.renewalStatus || "PENDING";
    }
  }
  if (b.renewalStatus !== undefined) {
    if (!["PENDING", "RENEWED", "NOT_RENEWING"].includes(String(b.renewalStatus))) return res.status(400).json({ error: "renewalStatus must be PENDING, RENEWED or NOT_RENEWING." });
    if (!deal.contractEndDate) return res.status(400).json({ error: "This deal has no contract end date." });
    deal.renewalStatus = b.renewalStatus as RenewalStatus;
  }
  if (b.propertyTitle !== undefined) deal.propertyTitle = String(b.propertyTitle).trim().slice(0, 200) || deal.propertyTitle;
  if (b.clientName !== undefined) deal.clientName = String(b.clientName).trim().slice(0, 200) || deal.clientName;
  if (b.notes !== undefined) deal.notes = typeof b.notes === "string" && b.notes.trim() ? b.notes.trim().slice(0, 1000) : undefined;
  deal.updatedDate = new Date().toISOString();
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "UPDATE_DEAL", deal.id, "Deal", { status: deal.status, commissionStatus: deal.commissionStatus });
  res.json({ success: true, deal });
});

app.delete("/api/deals/:id", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const idx = (db.deals || []).findIndex(d => d.id === req.params.id);
  if (idx === -1 || !canManageDeal(db, actor, db.deals![idx])) return res.status(404).json({ error: "Deal not found" });
  const [removed] = db.deals!.splice(idx, 1);
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "DELETE_DEAL", removed.id, "Deal", { dealValue: removed.dealValue });
  res.json({ success: true });
});

// ---------------------------------------------------------------------------------------------
// Tasks: to-dos the agent schedules for themselves, reminded by email
// ---------------------------------------------------------------------------------------------
// Anything that is not tied to a client's follow-up date: call an owner, collect a cheque, shoot a
// listing, renew a licence. A task has a Qatar date and time, can be linked to a client or a deal,
// can be snoozed ("remind me later"), and is emailed in the same digest as the follow-ups.
const TASK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const SNOOZE_KINDS: SnoozeKind[] = ["1h", "tomorrow", "3d", "week"];

function scopedTasks(db: CrmDb, actor: CrmActor): Task[] {
  const tasks = db.tasks || [];
  if (isPlatformAdminRole(actor.role)) return []; // an agent's to-do list is theirs alone
  const orgId = adminOrgIdOf(db, actor);
  return orgId ? tasks.filter(t => t.orgId === orgId) : tasks.filter(t => t.agentId === actor.id);
}

function canManageTask(db: CrmDb, actor: CrmActor, task: Task): boolean {
  if (task.agentId === actor.id) return true;
  const orgId = adminOrgIdOf(db, actor);
  return !!orgId && task.orgId === orgId;
}

app.post("/api/tasks", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const b = req.body as Record<string, unknown>;
  const owner = resolveClientOwner(db, actor, b.agentId);
  if ("error" in owner) return res.status(owner.status).json({ error: owner.error });

  const title = typeof b.title === "string" ? b.title.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  if (!title) return res.status(400).json({ error: "A task needs a title." });
  if (!isValidDateString(b.dueDate)) return res.status(400).json({ error: "dueDate must be a date (YYYY-MM-DD)." });
  const dueTime = b.dueTime === undefined || b.dueTime === null || b.dueTime === "" ? "09:00" : b.dueTime;
  if (typeof dueTime !== "string" || !TASK_TIME.test(dueTime)) return res.status(400).json({ error: "dueTime must be a time (HH:MM)." });

  let leadId: string | undefined;
  if (b.leadId !== undefined && b.leadId !== null && b.leadId !== "") {
    const lead = db.leads.find(l => l.id === b.leadId);
    if (!lead || !canManageLead(db, actor, lead)) return res.status(404).json({ error: "Client not found" });
    leadId = lead.id;
  }
  let dealId: string | undefined;
  if (b.dealId !== undefined && b.dealId !== null && b.dealId !== "") {
    const deal = (db.deals || []).find(d => d.id === b.dealId);
    if (!deal || !canManageDeal(db, actor, deal)) return res.status(404).json({ error: "Deal not found" });
    dealId = deal.id;
  }

  const now = new Date().toISOString();
  const task: Task = {
    id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    agentId: owner.agentId,
    orgId: owner.orgId,
    title,
    notes: typeof b.notes === "string" && b.notes.trim() ? b.notes.trim().slice(0, 1000) : undefined,
    dueAt: qatarDueAt(b.dueDate, dueTime),
    leadId,
    dealId,
    status: "OPEN",
    createdDate: now,
    updatedDate: now
  };
  if (!db.tasks) db.tasks = [];
  db.tasks.unshift(task);
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "CREATE_TASK", task.id, "Task", {});
  res.json({ success: true, task });
});

app.patch("/api/tasks/:id", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const task = (db.tasks || []).find(t => t.id === req.params.id);
  if (!task || !canManageTask(db, actor, task)) return res.status(404).json({ error: "Task not found" }); // strangers get 404 too
  const b = req.body as Record<string, unknown>;
  const now = Date.now();

  if (b.title !== undefined) {
    const title = typeof b.title === "string" ? b.title.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    if (!title) return res.status(400).json({ error: "A task needs a title." });
    task.title = title;
  }
  if (b.notes !== undefined) task.notes = typeof b.notes === "string" && b.notes.trim() ? b.notes.trim().slice(0, 1000) : undefined;

  // A new date or time starts the reminder cycle again (and cancels any snooze).
  if (b.dueDate !== undefined || b.dueTime !== undefined) {
    const date = b.dueDate !== undefined ? b.dueDate : qatarDate(Date.parse(task.dueAt));
    const time = b.dueTime !== undefined ? b.dueTime : qatarTime(Date.parse(task.dueAt));
    if (!isValidDateString(date)) return res.status(400).json({ error: "dueDate must be a date (YYYY-MM-DD)." });
    if (typeof time !== "string" || !TASK_TIME.test(time)) return res.status(400).json({ error: "dueTime must be a time (HH:MM)." });
    task.dueAt = qatarDueAt(date, time);
    task.snoozedUntil = undefined;
    task.lastReminderAt = undefined;
    task.reminderCount = 0;
  }

  if (b.snooze !== undefined) {
    if (!SNOOZE_KINDS.includes(b.snooze as SnoozeKind)) return res.status(400).json({ error: "snooze must be 1h, tomorrow, 3d or week." });
    if (task.status !== "OPEN") return res.status(400).json({ error: "Only an open task can be snoozed." });
    task.snoozedUntil = snoozeTarget(b.snooze as SnoozeKind, now);
    task.reminderCount = 0;
  }

  if (b.status !== undefined) {
    if (b.status !== "OPEN" && b.status !== "DONE") return res.status(400).json({ error: "status must be OPEN or DONE." });
    if (b.status === "DONE" && task.status !== "DONE") {
      task.status = "DONE";
      task.doneAt = new Date(now).toISOString();
    } else if (b.status === "OPEN" && task.status !== "OPEN") {
      task.status = "OPEN";
      task.doneAt = undefined;
      task.snoozedUntil = undefined;
      task.lastReminderAt = undefined;
      task.reminderCount = 0;
    }
  }
  task.updatedDate = new Date(now).toISOString();
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "UPDATE_TASK", task.id, "Task", { status: task.status });
  res.json({ success: true, task });
});

app.delete("/api/tasks/:id", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const idx = (db.tasks || []).findIndex(t => t.id === req.params.id);
  if (idx === -1 || !canManageTask(db, actor, db.tasks![idx])) return res.status(404).json({ error: "Task not found" });
  const [removed] = db.tasks!.splice(idx, 1);
  writeDb(db);
  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "DELETE_TASK", removed.id, "Task", {});
  res.json({ success: true });
});

// ---------------------------------------------------------------------------------------------
// Reports (CSV that opens in Excel, Arabic included)
// ---------------------------------------------------------------------------------------------
const STAGE_LABELS: Record<string, string> = {
  NEW: "New / جديد",
  ASSIGNED: "Assigned / مُسند",
  CONTACTED: "Contacted / تم التواصل",
  VIEWING_REQUESTED: "Viewing requested / طلب معاينة",
  VIEWING_SCHEDULED: "Viewing scheduled / معاينة محددة",
  NEGOTIATION: "Negotiation / تفاوض",
  CONVERTED: "Won / تمت الصفقة",
  LOST: "Lost / خسارة"
};

app.get("/api/crm/export", authMiddleware, (req, res) => {
  const kind = String(req.query.kind || "");
  const from = req.query.from ? String(req.query.from) : undefined;
  const to = req.query.to ? String(req.query.to) : undefined;
  if ((from && !isValidDateString(from)) || (to && !isValidDateString(to))) {
    return res.status(400).json({ error: "from/to must be dates (YYYY-MM-DD)." });
  }
  const inRange = (date: string | undefined) => {
    const d = (date || "").slice(0, 10);
    return (!from || d >= from) && (!to || d <= to);
  };

  const db = readDb();
  const actor = (req as AuthenticatedRequest).user!;
  const titleOf = (propertyId?: string) => (propertyId ? db.properties.find(p => p.id === propertyId)?.title : "") || "";
  const agentName = (id?: string) => db.users.find(u => u.id === id)?.fullName || "";
  let headers: string[];
  let rows: unknown[][];

  if (kind === "leads") {
    headers = ["Created / التاريخ", "Client / العميل", "Phone / الهاتف", "WhatsApp / واتساب", "Email / البريد", "Property / العقار",
      "Source / المصدر", "Stage / المرحلة", "Next follow-up / المتابعة القادمة", "Last update / آخر تحديث", "Agent / الوكيل", "Lost reason / سبب الخسارة", "Budget (QAR) / الميزانية", "Interest / الاهتمام", "Message / الرسالة"];
    rows = scopedLeads(db, actor).filter(l => inRange(l.createdDate) && !isAnonymousClickLead(l)).map(l => [
      l.createdDate.slice(0, 10), l.visitorName, l.visitorPhone, l.visitorWhatsapp, l.visitorEmail, titleOf(l.propertyId),
      l.addedManually ? `${LEAD_SOURCE_TEXT[l.source || "OTHER"].en} / ${LEAD_SOURCE_TEXT[l.source || "OTHER"].ar}` : "Nerou Finder / المنصة", STAGE_LABELS[l.status] || l.status, l.nextFollowUpDate ? qatarDate(Date.parse(l.nextFollowUpDate)) : "",
      l.updatedDate.slice(0, 10), agentName(l.agentId), l.lostReason, l.budget ?? "", l.interest, l.message
    ]);
  } else if (kind === "deals") {
    headers = ["Closed / تاريخ الإغلاق", "Property / العقار", "Client / العميل", "Type / النوع", "Deal value (QAR) / قيمة الصفقة",
      "Commission % / نسبة العمولة", "Commission (QAR) / العمولة", "Commission status / حالة العمولة", "Received on / تاريخ الاستلام",
      "Status / الحالة", "Agent / الوكيل", "Contract ends / نهاية العقد", "Renewal / التجديد", "Notes / ملاحظات"];
    rows = scopedDeals(db, actor).filter(d => inRange(d.closedDate)).map(d => [
      d.closedDate, d.propertyTitle, d.clientName, d.dealType === "SALE" ? "Sale / بيع" : "Rent / إيجار", d.dealValue,
      d.commissionRate ?? "", d.commissionAmount, d.commissionStatus === "RECEIVED" ? "Received / مستلمة" : "Expected / متوقعة",
      d.commissionReceivedDate || "", d.status === "CANCELLED" ? "Cancelled / ملغاة" : "Closed / مغلقة", agentName(d.agentId), d.contractEndDate || "",
      d.contractEndDate ? ({ PENDING: "Pending / قيد المتابعة", RENEWED: "Renewed / تم التجديد", NOT_RENEWING: "Not renewing / لن يجدد" } as Record<string, string>)[d.renewalStatus || "PENDING"] : "", d.notes
    ]);
  } else if (kind === "viewings") {
    headers = ["Date / التاريخ", "Time / الوقت", "Property / العقار", "Client / العميل", "Phone / الهاتف", "Status / الحالة", "Agent / الوكيل", "Notes / ملاحظات"];
    rows = scopedViewings(db, actor).filter(v => inRange(v.preferredDate)).map(v => {
      const lead = db.leads.find(l => l.id === v.leadId);
      return [v.preferredDate, v.preferredTimeSlot, titleOf(v.propertyId), lead?.visitorName, lead?.visitorPhone, v.status, agentName(v.agentId), v.notes];
    });
  } else if (kind === "tasks") {
    headers = ["Due / الموعد", "Task / المهمة", "Status / الحالة", "Client / العميل", "Notes / ملاحظات", "Agent / الوكيل"];
    rows = scopedTasks(db, actor).filter(t => inRange(qatarDate(Date.parse(t.dueAt)))).map(t => [
      `${qatarDate(Date.parse(t.dueAt))} ${qatarTime(Date.parse(t.dueAt))}`, t.title, t.status === "DONE" ? "Done / تمت" : "Open / مفتوحة",
      t.leadId ? db.leads.find(l => l.id === t.leadId)?.visitorName : "", t.notes, agentName(t.agentId)
    ]);
  } else if (kind === "monthly") {
    headers = ["Month / الشهر", "Deals closed / الصفقات", "Sales value (QAR) / قيمة المبيعات", "Rentals value (QAR) / قيمة الإيجارات",
      "Commission total (QAR) / إجمالي العمولة", "Received (QAR) / المستلمة", "Expected (QAR) / المتوقعة"];
    rows = monthlySummary(scopedDeals(db, actor).filter(d => inRange(d.closedDate))).map(r => [
      r.month, r.deals, r.saleValue, r.rentValue, r.commissionTotal, r.commissionReceived, r.commissionExpected
    ]);
  } else {
    return res.status(400).json({ error: "kind must be leads, deals, viewings, tasks or monthly." });
  }

  logAudit(actor.id, (req as AuthenticatedRequest).user!.fullName, actor.role, "EXPORT_CRM", kind, "Export", { kind, from, to, rows: rows.length });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="nerou-${kind}-${qatarDate(Date.now())}.csv"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(toCsv(headers, rows));
});

// ---------------------------------------------------------------------------------------------
// Automatic reminders
// ---------------------------------------------------------------------------------------------
const REMINDER_REASON_TEXT: Record<ReminderReason, string> = {
  follow_up_due: "Follow-up due today / موعد المتابعة اليوم",
  follow_up_overdue: "Follow-up overdue / تأخرت المتابعة",
  unanswered: "Waiting for a reply for over a day / ينتظر الرد منذ أكثر من يوم",
  no_activity: "No activity for 3+ days / لا نشاط منذ 3 أيام أو أكثر"
};

/**
 * Hourly sweep behind the follow-up, task, lease-renewal and viewing reminder emails. One email
 * per agent listing everything due (not one per client), at most once per item per reason (see
 * leadsDueForReminder / tasksDueForReminder / renewalsDueForReminder),
 * nothing overnight (Qatar time), and nothing to agents who turned reminders off. `now` is a
 * parameter so tests can run it at any moment, and `onlyAgentIds` limits a run to some agents.
 */
export function runCrmReminders(now: number = Date.now(), opts: { ignoreQuietHours?: boolean; onlyAgentIds?: string[] } = {}) {
  const result = { leads: 0, tasks: 0, renewals: 0, viewings: 0, emails: 0 };
  if (!opts.ignoreQuietHours && isQuietHourInQatar(now)) return result;
  const db = readDb();
  const nowIso = new Date(now).toISOString();
  const appUrl = process.env.APP_URL || "https://neroufinder.com";
  let changed = false;

  // 1) Everything due for an agent - clients to follow up, scheduled tasks, lease renewals -
  //    goes into ONE email and one in-app notice per category.
  type Bundle = { leads: DueLead[]; tasks: TaskDue[]; renewals: RenewalDue[] };
  const bundles = new Map<string, Bundle>();
  const bundleOf = (agentId: string): Bundle => {
    let b = bundles.get(agentId);
    if (!b) { b = { leads: [], tasks: [], renewals: [] }; bundles.set(agentId, b); }
    return b;
  };
  const inScope = (agentId?: string) => !!agentId && (!opts.onlyAgentIds || opts.onlyAgentIds.includes(agentId));
  for (const due of leadsDueForReminder(db.leads, now)) if (inScope(due.lead.agentId)) bundleOf(due.lead.agentId!).leads.push(due);
  for (const due of tasksDueForReminder(db.tasks || [], now)) if (inScope(due.task.agentId)) bundleOf(due.task.agentId).tasks.push(due);
  for (const due of renewalsDueForReminder(db.deals || [], qatarDate(now))) if (inScope(due.deal.agentId)) bundleOf(due.deal.agentId).renewals.push(due);

  const cell = "padding:8px 6px;border-bottom:1px solid #eee;";
  for (const [agentId, b] of bundles) {
    const agent = db.users.find(u => u.id === agentId);
    if (!agent) continue;

    for (const { lead, reason } of b.leads) {
      lead.lastReminderAt = nowIso;
      if (reason !== "follow_up_due") lead.reminderCount = (lead.reminderCount ?? 0) + 1;
      result.leads += 1;
      changed = true;
    }
    for (const { task } of b.tasks) {
      task.lastReminderAt = nowIso;
      task.reminderCount = (task.reminderCount ?? 0) + 1;
      result.tasks += 1;
      changed = true;
    }
    for (const { deal, thresholds } of b.renewals) {
      deal.renewalRemindersSent = [...(deal.renewalRemindersSent || []), ...thresholds];
      result.renewals += 1;
      changed = true;
    }

    if (b.leads.length > 0) {
      notifyUser(db, agent.id, {
        type: "followup_reminder",
        title: b.leads.length === 1 ? "A client needs a follow-up" : `${b.leads.length} clients need a follow-up`,
        body: b.leads.slice(0, 3).map(i => i.lead.visitorName).join(", "),
        link: b.leads[0].lead.id
      });
    }
    if (b.tasks.length > 0) {
      notifyUser(db, agent.id, {
        type: "task_reminder",
        title: b.tasks.length === 1 ? "A task is due" : `${b.tasks.length} tasks are due`,
        body: b.tasks.slice(0, 3).map(i => i.task.title).join(", "),
        link: b.tasks[0].task.id
      });
    }
    if (b.renewals.length > 0) {
      notifyUser(db, agent.id, {
        type: "lease_renewal",
        title: b.renewals.length === 1 ? "A lease is coming up for renewal" : `${b.renewals.length} leases are coming up for renewal`,
        body: b.renewals.slice(0, 3).map(i => i.deal.clientName).join(", "),
        link: b.renewals[0].deal.id
      });
    }

    if (agent.email && agent.followUpRemindersEnabled !== false) {
      const sections: string[] = [];
      if (b.renewals.length > 0) {
        sections.push(`<h3 style="margin:18px 0 6px;color:#1a1918;font-size:14px;">Lease renewals / تجديد العقود</h3>
          <p style="margin:0 0 6px;color:#666;font-size:12px;">A renewal is a new commission - call before they look elsewhere.</p>
          <table style="width:100%;border-collapse:collapse;">${b.renewals.map(({ deal, daysLeft }) => `<tr>
            <td style="${cell}"><strong>${escapeHtml(deal.clientName)}</strong><br/><span style="color:#666;font-size:12px;">${escapeHtml(deal.propertyTitle)}</span></td>
            <td style="${cell}font-size:12px;">${daysLeft >= 0 ? `Contract ends ${escapeHtml(deal.contractEndDate || "")} (${daysLeft} day${daysLeft === 1 ? "" : "s"})` : `Contract ended ${-daysLeft} day${daysLeft === -1 ? "" : "s"} ago`}</td>
          </tr>`).join("")}</table>`);
      }
      if (b.tasks.length > 0) {
        sections.push(`<h3 style="margin:18px 0 6px;color:#1a1918;font-size:14px;">Tasks / المهام</h3>
          <table style="width:100%;border-collapse:collapse;">${b.tasks.map(({ task, reason }) => {
            const at = taskReminderTime(task);
            const client = task.leadId ? db.leads.find(l => l.id === task.leadId)?.visitorName : undefined;
            return `<tr>
              <td style="${cell}"><strong>${escapeHtml(task.title)}</strong>${client ? `<br/><span style="color:#666;font-size:12px;">${escapeHtml(client)}</span>` : ""}${task.notes ? `<br/><span style="color:#666;font-size:12px;">${escapeHtml(task.notes)}</span>` : ""}</td>
              <td style="${cell}font-size:12px;">${escapeHtml(qatarDate(at))} ${escapeHtml(qatarTime(at))}${reason === "overdue" ? " &middot; <span style=\"color:#b42318;\">still open / لم تُنجز</span>" : ""}</td>
            </tr>`;
          }).join("")}</table>`);
      }
      if (b.leads.length > 0) {
        sections.push(`<h3 style="margin:18px 0 6px;color:#1a1918;font-size:14px;">Clients to follow up / عملاء للمتابعة</h3>
          <table style="width:100%;border-collapse:collapse;">${b.leads.map(({ lead, reason }) => {
            const wa = (lead.visitorWhatsapp || lead.visitorPhone || "").replace(/[^0-9]/g, "");
            const title = db.properties.find(p => p.id === lead.propertyId)?.title || "";
            return `<tr>
              <td style="${cell}"><strong>${escapeHtml(lead.visitorName)}</strong>${title ? `<br/><span style="color:#666;font-size:12px;">${escapeHtml(title)}</span>` : ""}</td>
              <td style="${cell}font-size:12px;">${escapeHtml(REMINDER_REASON_TEXT[reason])}</td>
              <td style="${cell}font-size:12px;">${wa ? `<a href="https://wa.me/${wa}">${escapeHtml(lead.visitorPhone || wa)}</a>` : escapeHtml(lead.visitorPhone || "")}</td>
            </tr>`;
          }).join("")}</table>`);
      }
      const parts = [
        b.leads.length ? `${b.leads.length} client${b.leads.length === 1 ? "" : "s"}` : "",
        b.tasks.length ? `${b.tasks.length} task${b.tasks.length === 1 ? "" : "s"}` : "",
        b.renewals.length ? `${b.renewals.length} lease renewal${b.renewals.length === 1 ? "" : "s"}` : ""
      ].filter(Boolean);
      sendMockEmail(
        agent.email,
        `[Nerou Finder] Your reminders: ${parts.join(", ")}`,
        generateNotificationEmailHtml(
          "Your reminders / تذكيراتك",
          agent.fullName,
          `<p>Here is what needs you:</p>${sections.join("")}
           <p style="margin-top:18px;"><a href="${escapeHtml(appUrl)}" style="color:#bf9b30;font-weight:bold;">Open your Sales Desk</a></p>
           <p style="color:#888;font-size:11px;">You can turn these reminders off in the Sales Desk settings.</p>`
        ),
        "crm_followup_reminder"
      );
      result.emails += 1;
    }
  }

  // 2) Viewings today / tomorrow
  for (const v of viewingsDueForReminder(db.viewings, now)) {
    if (!inScope(v.agentId)) continue;
    const lead = db.leads.find(l => l.id === v.leadId);
    const agent = db.users.find(u => u.id === v.agentId);
    const title = db.properties.find(p => p.id === v.propertyId)?.title || "";
    v.reminderSentFor = viewingReminderKey(v);
    result.viewings += 1;
    changed = true;
    if (agent) {
      notifyUser(db, agent.id, {
        type: "viewing_reminder",
        title: "Viewing coming up",
        body: `${lead?.visitorName || "Client"} - ${v.preferredDate} ${v.preferredTimeSlot}`,
        link: v.id
      });
      if (agent.email && agent.followUpRemindersEnabled !== false) {
        sendMockEmail(
          agent.email,
          `[Nerou Finder] Viewing reminder: ${lead?.visitorName || "client"} on ${v.preferredDate}`,
          generateNotificationEmailHtml("Viewing reminder / تذكير بمعاينة", agent.fullName,
            viewingEmailBody(v, title, `You have a viewing with <strong>${escapeHtml(lead?.visitorName || "your client")}</strong>:`)),
          "crm_viewing_reminder_agent"
        );
        result.emails += 1;
      }
    }
    if (lead?.visitorEmail && !lead.addedManually) {
      sendMockEmail(
        lead.visitorEmail,
        "[Nerou Finder] Reminder: your property viewing",
        generateNotificationEmailHtml("Viewing Reminder", lead.visitorName, viewingEmailBody(v, title, "A reminder of your upcoming property viewing:")),
        "crm_viewing_reminder_client"
      );
      result.emails += 1;
    }
  }

  if (changed) writeDb(db);
  return result;
}

// ---------------------------------------------------------------------------------------------
// Platform sales pipeline (admin only, /api/admin/* is already limited to PLATFORM_ADMIN)
//
// The people and companies the Nerou team wants to sign up as subscribers. Entirely separate
// from the agents' Sales Desk: nothing here is ever visible to agents, and nothing in an agent's
// private client list is visible here.
// ---------------------------------------------------------------------------------------------

function platformAdmins(db: DatabaseState) {
  return db.users.filter(u => u.role === UserRole.PLATFORM_ADMIN);
}

/** If this prospect has already registered on the site (same email or phone), say so. */
function prospectSignup(db: DatabaseState, p: Prospect) {
  const email = p.email?.toLowerCase();
  const keys = [phoneKey(p.phone), phoneKey(p.whatsapp)].filter(Boolean);
  const u = db.users.find(x =>
    x.role !== UserRole.PLATFORM_ADMIN && x.role !== UserRole.SUPER_ADMIN &&
    ((email && x.email?.toLowerCase() === email) || (keys.length > 0 && [phoneKey(x.phone), phoneKey(x.whatsapp)].some(k => k && keys.includes(k)))));
  if (!u) return undefined;
  const org = u.orgId ? db.organizations.find(o => o.id === u.orgId) : undefined;
  const sub = org ?? u;
  const plan = db.subscriptionPlans.find(pl => pl.id === sub.subscriptionPlanId);
  return {
    userId: u.id,
    name: u.fullName,
    role: u.role,
    applicationStatus: u.applicationStatus || "ACTIVE",
    verificationStatus: org?.verificationStatus || u.verificationStatus,
    subscriptionStatus: sub.subscriptionStatus || null,
    planName: plan?.name || null,
    registeredAt: u.createdDate
  };
}

function prospectView(db: DatabaseState, p: Prospect) {
  // the private file reference never leaves the server: contracts are opened through the admin-only download route
  const contracts = (p.contracts || []).map(({ fileRef: _fileRef, ...c }) => c);
  return { ...p, contracts, ownerName: db.users.find(u => u.id === p.ownerId)?.fullName || "—", signedUp: prospectSignup(db, p) || null };
}

function addProspectActivity(p: Prospect, by: string, type: ProspectActivity["type"], text: string, now = new Date()) {
  p.activity = [...(p.activity || []), { id: `pa-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`, at: now.toISOString(), by, type, text: text.slice(0, 1000) }].slice(-200);
}

// ---------------------------------------------------------------------------------------------
// "Request a plan": the public form on the Plans page. Prices are not shown to visitors; a visitor sends
// their details, the request lands in the sales pipeline as a new prospect (source: Website) with a
// follow-up for today, every platform admin is told by email and in the app, and the team replies with
// the plan and price that suits them.
// ---------------------------------------------------------------------------------------------
app.post("/api/plan-requests", publicWriteRateLimiter, (req, res) => {
  const checked = validatePlanRequest(req.body || {});
  if (checked.ok === false) return res.status(400).json({ error: checked.error });
  if (!("value" in checked)) return res.json({ success: true }); // a bot filled the hidden field: pretend it worked

  const v = checked.value;
  const db = readDb();
  if (!db.prospects) db.prospects = [];
  const plan = v.planId ? db.subscriptionPlans.find(p => p.id === v.planId) : undefined;
  const admins = platformAdmins(db);
  const now = new Date();
  const today = qatarDate(now.getTime());
  const actor = { id: "website", name: "Website request" };
  const history = describePlanRequest(v, plan?.name);

  const value: ProspectInput = {
    name: v.name, company: v.company, kind: v.kind, email: v.email, phone: v.phone, source: "WEBSITE",
    interestedPlanId: v.planId, expectedMonthly: plan && plan.priceMonthly > 0 ? plan.priceMonthly : undefined,
    nextFollowUp: today, followUpNote: "Answer the new subscription request",
    notes: v.message
  };

  // the same person asking again (same email or number) updates their existing card instead of adding a second one
  const existing = findDuplicateProspect(db.prospects, value);
  let prospect: Prospect;
  if (existing) {
    prospect = existing;
    addProspectActivity(prospect, actor.name, "note", history, now);
    if (prospect.stage === "LOST") {
      prospect.stage = "NEW";
      delete prospect.lostReason;
      addProspectActivity(prospect, actor.name, "stage", `${STAGE_TEXT.LOST.en} → ${STAGE_TEXT.NEW.en} (they asked again).`, now);
    }
    if (prospect.stage !== "WON") {
      prospect.nextFollowUp = today;
      prospect.followUpNote = "Answer the new subscription request";
      prospect.lastReminderAt = undefined;
    }
    if (v.planId) prospect.interestedPlanId = v.planId;
    prospect.updatedAt = now.toISOString();
  } else {
    // the admin with the fewest prospects still open takes it
    const open = (id: string) => db.prospects!.filter(p => p.ownerId === id && isOpenProspect(p)).length;
    const owner = [...admins].sort((a, b) => open(a.id) - open(b.id))[0];
    prospect = buildProspect(db, value, actor, { stage: "NEW", ownerId: owner?.id }, now);
    addProspectActivity(prospect, actor.name, "note", history, now);
    db.prospects.unshift(prospect);
  }

  const title = v.company || v.name;
  for (const admin of admins) {
    notifyUser(db, admin.id, {
      type: "plan_request",
      title: "New subscription request",
      body: `${title}${plan ? ` - ${plan.name}` : ""}`,
      link: prospect.id
    });
  }
  writeDb(db);
  logAudit("public", "Website visitor", "VISITOR", "PLAN_REQUEST", prospect.id, "Prospect", { plan: plan?.id || null });

  const appUrl = process.env.APP_URL || "https://neroufinder.com";
  const rows = [
    ["Name", v.name], ["Company", v.company || "-"], ["Email", v.email], ["Phone", v.phone],
    ["Plan asked about", plan?.name || "Not sure - needs advice"], ["Agents", v.agents ? String(v.agents) : "-"], ["Message", v.message || "-"]
  ].map(([k, val]) => `<tr><td style="padding:6px 10px;color:#666;font-size:12px;">${escapeHtml(k)}</td><td style="padding:6px 10px;font-size:13px;"><strong>${escapeHtml(val)}</strong></td></tr>`).join("");
  for (const admin of admins) {
    const to = reminderAddress(admin);
    if (!to) continue;
    sendMockEmail(
      to,
      `[Nerou Finder] New subscription request: ${title}`,
      generateNotificationEmailHtml(
        "New subscription request / طلب اشتراك جديد",
        admin.fullName,
        `<p>Someone asked for a plan on the website. Reply with the plan and price that suits them.</p><table style="border-collapse:collapse;">${rows}</table>
         <p style="margin-top:16px;"><a href="${escapeHtml(appUrl)}" style="color:#bf9b30;font-weight:bold;">Open the sales pipeline</a> - the request is there as a new prospect.</p>`
      ),
      "plan_request_admin"
    );
  }
  // a short receipt for the person who asked
  sendMockEmail(
    v.email,
    "[Nerou Finder] We received your request",
    generateNotificationEmailHtml(
      "We received your request",
      v.name,
      `<p>Thank you for your interest in Nerou Finder. Our team will contact you shortly to confirm the plan that suits you and to complete your subscription.</p>
       <p style="color:#888;font-size:12px;">Nerou Technology Services Trading - info@neroutechnologyservices.com</p>`
    ),
    "plan_request_receipt"
  );

  res.json({ success: true });
});

app.get("/api/admin/prospects", (req, res) => {
  const db = readDb();
  const me = db.users.find(u => u.id === getAuditActor(req).id);
  const prospects = [...(db.prospects || [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({
    prospects: prospects.map(p => prospectView(db, p)),
    owners: platformAdmins(db).map(u => ({ id: u.id, fullName: u.fullName })),
    plans: db.subscriptionPlans.map(pl => ({ id: pl.id, name: pl.name, priceMonthly: pl.priceMonthly })),
    stats: prospectStats(prospects, Date.now()),
    contractStats: contractStats(prospects, Date.now()),
    reminderEmail: { custom: me?.prospectReminderEmail || "", login: me?.email || "" }
  });
});

// Where this admin's sales-pipeline emails go (the daily follow-up digest, and new subscription requests).
// Empty = the email they sign in with. Each admin sets their own.
export function reminderAddress(u: { email?: string; prospectReminderEmail?: string }): string {
  return (u.prospectReminderEmail || u.email || "").trim();
}
app.patch("/api/admin/prospects/reminder-email", (req, res) => {
  const actor = getAuditActor(req);
  const raw = (req.body as { email?: unknown } | undefined)?.email;
  if (typeof raw !== "string") return res.status(400).json({ error: "email must be text (leave it empty to use your sign-in email)." });
  const email = raw.trim().toLowerCase();
  if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return res.status(400).json({ error: "That email address doesn't look right." });
  const db = readDb();
  const me = db.users.find(u => u.id === actor.id);
  if (!me) return res.status(404).json({ error: "User not found." });
  if (email) me.prospectReminderEmail = email; else delete me.prospectReminderEmail;
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "SET_PROSPECT_REMINDER_EMAIL", actor.id, "User", { custom: !!email });
  res.json({ reminderEmail: { custom: me.prospectReminderEmail || "", login: me.email || "" } });
});

function resolveProspectOwner(db: DatabaseState, requested: unknown, fallback: string): string {
  return typeof requested === "string" && platformAdmins(db).some(u => u.id === requested) ? requested : fallback;
}

function buildProspect(db: DatabaseState, value: ProspectInput, actor: { id: string; name: string }, extra: { stage?: unknown; ownerId?: unknown }, now = new Date()): Prospect {
  const stage = PROSPECT_STAGES.includes(extra.stage as ProspectStage) && extra.stage !== "LOST" ? (extra.stage as ProspectStage) : "NEW";
  const p: Prospect = {
    id: `prospect-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    ...value,
    stage,
    ownerId: resolveProspectOwner(db, extra.ownerId, actor.id),
    activity: [],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    createdBy: actor.name,
    wonAt: stage === "WON" ? now.toISOString() : undefined
  };
  addProspectActivity(p, actor.name, "created", "Added to the pipeline.", now);
  return p;
}

app.post("/api/admin/prospects", (req, res) => {
  const actor = getAuditActor(req);
  const checked = validateProspectInput(req.body || {});
  if (checked.ok === false) return res.status(400).json({ error: checked.error });
  const db = readDb();
  if (!db.prospects) db.prospects = [];
  const dup = findDuplicateProspect(db.prospects, checked.value);
  if (dup && req.body?.allowDuplicate !== true) {
    return res.status(409).json({ error: `${dup.name} is already in the pipeline with the same contact details.`, duplicateId: dup.id });
  }
  const p = buildProspect(db, checked.value, actor, { stage: req.body?.stage, ownerId: req.body?.ownerId });
  db.prospects.unshift(p);
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "CREATE_PROSPECT", p.id, "Prospect", { name: p.name });
  res.status(201).json({ prospect: prospectView(db, p) });
});

app.patch("/api/admin/prospects/:id", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  const p = (db.prospects || []).find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: "Prospect not found." });
  const body = (req.body || {}) as Record<string, unknown>;
  const now = new Date();

  // details: validate the merged record so a half edit can never leave it unreachable
  const detailKeys = ["name", "company", "kind", "email", "phone", "whatsapp", "source", "interestedPlanId", "expectedMonthly", "nextFollowUp", "followUpNote", "notes"];
  if (detailKeys.some(k => k in body)) {
    const merged: Record<string, unknown> = {};
    for (const k of detailKeys) merged[k] = k in body ? body[k] : (p as any)[k];
    const checked = validateProspectInput(merged);
    if (checked.ok === false) return res.status(400).json({ error: checked.error });
    const dup = findDuplicateProspect(db.prospects || [], checked.value, p.id);
    if (dup && body.allowDuplicate !== true) return res.status(409).json({ error: `${dup.name} is already in the pipeline with the same contact details.`, duplicateId: dup.id });
    const followUpChanged = checked.value.nextFollowUp !== p.nextFollowUp;
    const detailsChanged = JSON.stringify([checked.value.name, checked.value.company, checked.value.kind, checked.value.email, checked.value.phone, checked.value.whatsapp, checked.value.source, checked.value.interestedPlanId, checked.value.expectedMonthly, checked.value.notes])
      !== JSON.stringify([p.name, p.company, p.kind, p.email, p.phone, p.whatsapp, p.source, p.interestedPlanId, p.expectedMonthly, p.notes]);
    Object.assign(p, checked.value);
    if (!("nextFollowUp" in checked.value) || !checked.value.nextFollowUp) { delete p.nextFollowUp; }
    if (!checked.value.followUpNote) delete p.followUpNote;
    if (followUpChanged) {
      p.lastReminderAt = undefined;
      addProspectActivity(p, actor.name, "followup", checked.value.nextFollowUp ? `Follow-up set for ${checked.value.nextFollowUp}${checked.value.followUpNote ? `: ${checked.value.followUpNote}` : ""}.` : "Follow-up cleared.", now);
    }
    if (detailsChanged) addProspectActivity(p, actor.name, "edit", "Details updated.", now);
  }

  if ("ownerId" in body) {
    const owner = platformAdmins(db).find(u => u.id === body.ownerId);
    if (!owner) return res.status(400).json({ error: "That owner is not a platform admin." });
    if (owner.id !== p.ownerId) { p.ownerId = owner.id; addProspectActivity(p, actor.name, "edit", `Assigned to ${owner.fullName}.`, now); }
  }

  if ("stage" in body && body.stage !== p.stage) {
    if (!PROSPECT_STAGES.includes(body.stage as ProspectStage)) return res.status(400).json({ error: "Unknown stage." });
    const stage = body.stage as ProspectStage;
    const reason = typeof body.lostReason === "string" ? body.lostReason.trim().slice(0, 300) : "";
    if (stage === "LOST" && !reason) return res.status(400).json({ error: "Say why we lost them (a short reason)." });
    const from = p.stage;
    p.stage = stage;
    if (stage === "LOST") p.lostReason = reason; else delete p.lostReason;
    if (stage === "WON") p.wonAt = now.toISOString(); else delete p.wonAt;
    if (stage === "WON" || stage === "LOST") { delete p.nextFollowUp; delete p.followUpNote; }
    p.reminderCount = 0;
    addProspectActivity(p, actor.name, "stage", `${STAGE_TEXT[from].en} → ${STAGE_TEXT[stage].en}${stage === "LOST" ? ` (${reason})` : ""}.`, now);
  }

  p.updatedAt = now.toISOString();
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "UPDATE_PROSPECT", p.id, "Prospect", { stage: p.stage });
  res.json({ prospect: prospectView(db, p) });
});

// Log a call / message / meeting / note, optionally booking the next follow-up in the same step.
app.post("/api/admin/prospects/:id/activity", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  const p = (db.prospects || []).find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: "Prospect not found." });
  const { type, text, nextFollowUp, followUpNote } = (req.body || {}) as Record<string, unknown>;
  const kinds = ["note", "call", "whatsapp", "email", "meeting"];
  if (typeof type !== "string" || !kinds.includes(type)) return res.status(400).json({ error: "type must be note, call, whatsapp, email or meeting." });
  const body = typeof text === "string" ? text.trim() : "";
  if (!body) return res.status(400).json({ error: "Write what happened." });
  if (nextFollowUp !== undefined && nextFollowUp !== null && nextFollowUp !== "" && !(typeof nextFollowUp === "string" && /^\d{4}-\d{2}-\d{2}$/.test(nextFollowUp))) {
    return res.status(400).json({ error: "The follow-up date must look like 2026-12-31." });
  }
  const now = new Date();
  addProspectActivity(p, actor.name, type as ProspectActivity["type"], body, now);
  if (type !== "note") p.lastContactAt = now.toISOString();
  p.reminderCount = 0;
  if (typeof nextFollowUp === "string" && nextFollowUp) {
    p.nextFollowUp = nextFollowUp;
    p.followUpNote = typeof followUpNote === "string" && followUpNote.trim() ? followUpNote.trim().slice(0, 300) : undefined;
    p.lastReminderAt = undefined;
    addProspectActivity(p, actor.name, "followup", `Follow-up set for ${nextFollowUp}${p.followUpNote ? `: ${p.followUpNote}` : ""}.`, now);
  }
  // The stage is only ever changed by the person: logging a call does not move the card, so a prospect
  // put back in "New" stays there.
  p.updatedAt = now.toISOString();
  writeDb(db);
  res.json({ prospect: prospectView(db, p) });
});

app.delete("/api/admin/prospects/:id", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  const idx = (db.prospects || []).findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "Prospect not found." });
  const [gone] = db.prospects!.splice(idx, 1);
  for (const c of gone.contracts || []) deletePrivateDocFile(c.fileRef); // their signed papers go with them
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "DELETE_PROSPECT", gone.id, "Prospect", { name: gone.name });
  res.json({ success: true });
});

// ---------------------------------------------------------------------------------------------
// Signed contracts kept against a client (platform admin only; /api/admin is already behind that check).
// The scan goes to the same private folder as verification documents - never served statically, content-sniffed,
// opened only through the download route below.
// ---------------------------------------------------------------------------------------------

// multer hands the file name over as latin1; Arabic names need turning back into UTF-8 before they are shown.
function cleanUploadName(name: string): string {
  let n = name;
  try { n = Buffer.from(name, "latin1").toString("utf8"); if (n.includes("�")) n = name; } catch { n = name; }
  const printable = Array.from(n).map(ch => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch)).join("");
  return printable.replace(/[<>:"/\\|?*]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "contract";
}

app.post("/api/admin/prospects/:id/contracts", uploadRateLimiter, (req, res) => {
  const actor = getAuditActor(req);
  privateDocUpload.single("file")(req, res, (err: any) => {
    const file = (req as any).file as Express.Multer.File | undefined;
    const filePath = file ? path.join(privateDocsDir, file.filename) : "";
    const drop = () => { if (filePath) { try { fs.unlinkSync(filePath); } catch {} } };
    if (err) return res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "The file is larger than 10 MB." : (err.message || "File upload failed.") });
    if (!file) return res.status(400).json({ error: "Choose the signed contract file (PDF or a clear photo/scan)." });

    const db = readDb();
    const p = (db.prospects || []).find(x => x.id === req.params.id);
    if (!p) { drop(); return res.status(404).json({ error: "Client not found." }); }
    if ((p.contracts || []).length >= MAX_CONTRACTS_PER_CLIENT) { drop(); return res.status(400).json({ error: `At most ${MAX_CONTRACTS_PER_CLIENT} contracts per client.` }); }

    // the declared Content-Type is attacker controlled, the leading bytes are not
    const head = Buffer.alloc(12);
    const fd = fs.openSync(filePath, "r");
    fs.readSync(fd, head, 0, 12, 0);
    fs.closeSync(fd);
    if (!fileMatchesDeclaredType(head, file.mimetype)) { drop(); return res.status(400).json({ error: "The file does not match its declared file type." }); }

    const checked = validateContractInput((req.body || {}) as Record<string, unknown>);
    if (checked.ok === false) { drop(); return res.status(400).json({ error: checked.error }); }

    const now = new Date();
    const contract: ProspectContract = {
      id: `ct-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
      ...checked.value,
      fileRef: PRIVATE_DOCS_PREFIX + file.filename,
      fileName: cleanUploadName(file.originalname),
      mimeType: file.mimetype,
      size: file.size,
      uploadedBy: actor.name,
      uploadedAt: now.toISOString()
    };
    p.contracts = [...(p.contracts || []), contract];
    addProspectActivity(p, actor.name, "edit", `Contract attached: ${contract.title}.`, now);
    p.updatedAt = now.toISOString();
    writeDb(db);
    logAudit(actor.id, actor.name, actor.role, "ATTACH_CONTRACT", p.id, "Prospect", { contract: contract.id, title: contract.title });
    res.status(201).json({ prospect: prospectView(db, p) });
  });
});

function findContract(db: DatabaseState, prospectId: string, contractId: string) {
  const p = (db.prospects || []).find(x => x.id === prospectId);
  const c = p?.contracts?.find(x => x.id === contractId);
  return p && c ? { p, c } : null;
}

app.get("/api/admin/prospects/:id/contracts/:cid/file", (req, res) => {
  const found = findContract(readDb(), req.params.id, req.params.cid);
  if (!found) return res.status(404).json({ error: "Contract not found." });
  const filePath = privateDocPath(found.c.fileRef);
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: "The file for this contract is no longer available." });
  res.setHeader("Content-Type", PRIVATE_DOC_MIME_BY_EXT[path.extname(filePath).toLowerCase()] || "application/octet-stream");
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("Cache-Control", "private, no-store");
  res.sendFile(filePath);
});

// Fix the details of a contract already on file (a renewal moves the end date, a typo in the title) without re-uploading.
app.patch("/api/admin/prospects/:id/contracts/:cid", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  const found = findContract(db, req.params.id, req.params.cid);
  if (!found) return res.status(404).json({ error: "Contract not found." });
  const body = (req.body || {}) as Record<string, unknown>;
  const keys = ["title", "kind", "planId", "signedDate", "startDate", "endDate", "monthlyValue", "notes"] as const;
  const merged: Record<string, unknown> = {};
  for (const k of keys) merged[k] = k in body ? body[k] : (found.c as any)[k];
  const checked = validateContractInput(merged);
  if (checked.ok === false) return res.status(400).json({ error: checked.error });
  for (const k of keys) delete (found.c as any)[k];
  Object.assign(found.c, checked.value);
  const now = new Date();
  addProspectActivity(found.p, actor.name, "edit", `Contract updated: ${found.c.title}.`, now);
  found.p.updatedAt = now.toISOString();
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "UPDATE_CONTRACT", found.p.id, "Prospect", { contract: found.c.id });
  res.json({ prospect: prospectView(db, found.p) });
});

app.delete("/api/admin/prospects/:id/contracts/:cid", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  const found = findContract(db, req.params.id, req.params.cid);
  if (!found) return res.status(404).json({ error: "Contract not found." });
  deletePrivateDocFile(found.c.fileRef);
  found.p.contracts = (found.p.contracts || []).filter(x => x.id !== found.c.id);
  const now = new Date();
  addProspectActivity(found.p, actor.name, "edit", `Contract removed: ${found.c.title}.`, now);
  found.p.updatedAt = now.toISOString();
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "DELETE_CONTRACT", found.p.id, "Prospect", { contract: found.c.id, title: found.c.title });
  res.json({ prospect: prospectView(db, found.p) });
});

// Bulk add from a spreadsheet the browser has already parsed into rows.
app.post("/api/admin/prospects/import", (req, res) => {
  const actor = getAuditActor(req);
  const rows = (req.body as any)?.prospects;
  if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ error: "No rows to import." });
  if (rows.length > 1000) return res.status(400).json({ error: "Import up to 1,000 rows at a time." });
  const db = readDb();
  if (!db.prospects) db.prospects = [];
  const added: Prospect[] = [];
  const skipped: { row: number; name: string; reason: string }[] = [];
  const stamp = Date.now();
  rows.forEach((raw: any, i: number) => {
    const checked = validateProspectInput(raw && typeof raw === "object" ? raw : {});
    const name = typeof raw?.name === "string" ? raw.name : "";
    if (checked.ok === false) { skipped.push({ row: i + 2, name, reason: checked.error }); return; }
    const dup = findDuplicateProspect([...db.prospects!, ...added], checked.value);
    if (dup) { skipped.push({ row: i + 2, name: checked.value.name, reason: `Already in the pipeline as ${dup.name}.` }); return; }
    const p = buildProspect(db, checked.value, actor, { stage: "NEW", ownerId: (req.body as any)?.ownerId }, new Date(stamp + i));
    addProspectActivity(p, actor.name, "note", "Imported from a file.", new Date(stamp + i));
    added.push(p);
  });
  db.prospects.unshift(...added);
  if (added.length > 0) writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "IMPORT_PROSPECTS", "bulk", "Prospect", { added: added.length, skipped: skipped.length });
  res.json({ added: added.length, skipped });
});

// "Email me my reminders now" - same digest as the hourly one, for the signed-in admin only.
app.post("/api/admin/prospects/send-reminders", (req, res) => {
  const actor = getAuditActor(req);
  const result = runProspectReminders(Date.now(), { ignoreQuietHours: true, onlyOwnerIds: [actor.id] });
  res.json(result);
});

const PROSPECT_REASON_TEXT: Record<string, string> = {
  due: "Follow-up due today",
  overdue: "Follow-up overdue",
  stale: "Nobody has touched this for over a week"
};

/**
 * One email a day per admin listing the prospects they should follow up with: follow-ups due or
 * overdue, plus prospects gone quiet. Like the Sales Desk sweep it never sends 21:00-07:00 Qatar
 * time, and each prospect is flagged when reminded so a restart can't double-send.
 */
export function runProspectReminders(now: number = Date.now(), opts: { ignoreQuietHours?: boolean; onlyOwnerIds?: string[] } = {}) {
  const result = { prospects: 0, emails: 0 };
  if (!opts.ignoreQuietHours && isQuietHourInQatar(now)) return result;
  const db = readDb();
  const appUrl = process.env.APP_URL || "https://neroufinder.com";
  const nowIso = new Date(now).toISOString();
  const byOwner = new Map<string, ProspectDue[]>();
  for (const due of prospectsDueForReminder(db.prospects || [], now)) {
    if (opts.onlyOwnerIds && !opts.onlyOwnerIds.includes(due.prospect.ownerId)) continue;
    byOwner.set(due.prospect.ownerId, [...(byOwner.get(due.prospect.ownerId) || []), due]);
  }
  const cell = "padding:8px 6px;border-bottom:1px solid #eee;";
  let changed = false;
  for (const [ownerId, items] of byOwner) {
    const owner = db.users.find(u => u.id === ownerId && u.role === UserRole.PLATFORM_ADMIN);
    if (!owner) continue;
    const rank = { overdue: 0, due: 1, stale: 2 } as Record<string, number>;
    items.sort((a, b) => rank[a.reason] - rank[b.reason]);
    for (const { prospect, reason } of items) {
      prospect.lastReminderAt = nowIso;
      if (reason === "stale") prospect.reminderCount = (prospect.reminderCount ?? 0) + 1;
      result.prospects += 1;
      changed = true;
    }
    notifyUser(db, owner.id, {
      type: "prospect_reminder",
      title: items.length === 1 ? "A prospect needs a follow-up" : `${items.length} prospects need a follow-up`,
      body: items.slice(0, 3).map(i => i.prospect.name).join(", "),
      link: items[0].prospect.id
    });
    const to = reminderAddress(owner);
    if (to) {
      const rows = items.map(({ prospect: p, reason, daysOverdue }) => {
        const wa = (p.whatsapp || p.phone || "").replace(/[^0-9]/g, "");
        return `<tr>
          <td style="${cell}"><strong>${escapeHtml(p.name)}</strong>${p.company ? `<br/><span style="color:#666;font-size:12px;">${escapeHtml(p.company)}</span>` : ""}<br/><span style="color:#666;font-size:12px;">${escapeHtml(STAGE_TEXT[p.stage].en)}${p.expectedMonthly ? ` &middot; ${escapeHtml(p.expectedMonthly)} QAR/mo` : ""}</span></td>
          <td style="${cell}font-size:12px;">${reason === "overdue" ? `<span style="color:#b42318;">${escapeHtml(PROSPECT_REASON_TEXT[reason])} (${daysOverdue} day${daysOverdue === 1 ? "" : "s"})</span>` : escapeHtml(PROSPECT_REASON_TEXT[reason])}${p.followUpNote ? `<br/><span style="color:#666;">${escapeHtml(p.followUpNote)}</span>` : ""}</td>
          <td style="${cell}font-size:12px;">${wa ? `<a href="https://wa.me/${wa}">${escapeHtml(p.whatsapp || p.phone || wa)}</a>` : escapeHtml(p.phone || "")}${p.email ? `<br/><a href="mailto:${escapeHtml(p.email)}">${escapeHtml(p.email)}</a>` : ""}</td>
        </tr>`;
      }).join("");
      sendMockEmail(
        to,
        `[Nerou Finder] Sales pipeline: ${items.length} prospect${items.length === 1 ? "" : "s"} to follow up`,
        generateNotificationEmailHtml(
          "Sales pipeline reminders / تذكيرات خط المبيعات",
          owner.fullName,
          `<p>These prospects need you today:</p><table style="width:100%;border-collapse:collapse;">${rows}</table>
           <p style="margin-top:18px;"><a href="${escapeHtml(appUrl)}" style="color:#bf9b30;font-weight:bold;">Open the sales pipeline</a></p>`
        ),
        "prospect_followup_reminder"
      );
      result.emails += 1;
    }
  }
  if (changed) writeDb(db);
  return result;
}

// Developer Mock Outbound SMTP Log Queue
app.get("/api/admin/emails", (req, res) => {
  let emails: any[] = [];
  if (fs.existsSync(EMAILS_FILE)) {
    try {
      emails = JSON.parse(fs.readFileSync(EMAILS_FILE, "utf-8"));
    } catch (e) {
      emails = [];
    }
  }
  res.json(emails);
});

app.post("/api/admin/emails/clear", (req, res) => {
  try {
    fs.writeFileSync(EMAILS_FILE, JSON.stringify([], null, 2), "utf-8");
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: "Failed to clear mock outbound email logs." });
  }
});

// Subscriptions & Organizations
app.get("/api/organizations", (req, res) => {
  const db = readDb();
  res.json(db.organizations);
});

// Public directory: search/browse Agents, Agencies, and Developers by name/identity - a
// separate lookup from property search (which finds listings, not people/companies). Serves
// both the search-bar "Agents/Agencies/Developers" mode (pass ?q=) and the Browse pages (omit
// ?q=, use ?city=/?minRating=/?limit=&offset= instead). Only ever returns accounts with
// verificationStatus === APPROVED - that single check already excludes PENDING, REJECTED, and
// SUSPENDED accounts (VerificationStatus covers all of those), so an unverified or suspended
// agent/agency/developer can never appear in a public directory result.
app.get("/api/directory", (req, res) => {
  const { type, q, city, minRating, limit, offset } = req.query;
  if (type !== "AGENT" && type !== "AGENCY" && type !== "DEVELOPER") {
    return res.status(400).json({ error: "type must be one of: AGENT, AGENCY, DEVELOPER." });
  }
  const db = readDb();
  const query = typeof q === "string" ? q.trim().toLowerCase() : "";
  const cityFilter = typeof city === "string" ? city.trim().toLowerCase() : "";
  const minRatingNum = minRating !== undefined ? Number(minRating) || 0 : 0;

  // Reviews have no separate "DEVELOPER" target type - an org-level review is always stored
  // as targetType "AGENCY" with targetId = the organization's id, regardless of whether that
  // organization is an AGENCY or a DEVELOPER (eligibility is keyed on orgId, not org type).
  const ratingFor = (targetType: "AGENT" | "AGENCY", targetId: string) => {
    const approved = (db.reviews || []).filter(r => r.targetType === targetType && r.targetId === targetId && r.status === "APPROVED");
    const average = approved.length > 0 ? approved.reduce((sum, r) => sum + r.rating, 0) / approved.length : 0;
    return { average: Math.round(average * 10) / 10, count: approved.length };
  };

  let items: any[];

  if (type === "AGENT") {
    items = db.users
      // verified on their own documents, or vouched for by a verified agency (src/lib/agentVerification.ts)
      .filter(u => u.role === UserRole.AGENT && isAgentVerified(u, db.organizations))
      .filter(u => !query || u.fullName.toLowerCase().includes(query))
      .map(u => {
        const org = u.orgId ? db.organizations.find(o => o.id === u.orgId) : undefined;
        const publishedListings = db.properties.filter(p => p.agentId === u.id && p.listingStatus === ListingStatus.PUBLISHED);
        const cities = Array.from(new Set(publishedListings.map(p => p.city?.toLowerCase()).filter(Boolean)));
        const rating = ratingFor("AGENT", u.id);
        return {
          id: u.id,
          type: "AGENT",
          name: u.fullName,
          photoUrl: realPhoto(u.avatarUrl) || null,
          verifiedBadgeLabel: getVerifiedBadgeLabel(u, org?.name, false),
          verifiedBadgeLabelAr: getVerifiedBadgeLabel(u, org?.name, true),
          listingCount: publishedListings.length,
          averageRating: rating.average,
          reviewCount: rating.count,
          cities
        };
      });
  } else {
    const orgType = type === "AGENCY" ? OrganizationType.AGENCY : OrganizationType.DEVELOPER;
    items = db.organizations
      .filter(o => o.type === orgType && o.verificationStatus === VerificationStatus.APPROVED)
      .filter(o => !query || o.name.toLowerCase().includes(query))
      .map(o => {
        const publishedListings = db.properties.filter(p => p.orgId === o.id && p.listingStatus === ListingStatus.PUBLISHED);
        const cities = Array.from(new Set(publishedListings.map(p => p.city?.toLowerCase()).filter(Boolean)));
        const rating = ratingFor("AGENCY", o.id);
        const base = {
          id: o.id,
          type,
          name: o.name,
          photoUrl: realPhoto(o.logoUrl) || null,
          verifiedBadgeLabel: type === "AGENCY" ? "✓ Verified Agency" : "✓ Verified Developer",
          verifiedBadgeLabelAr: type === "AGENCY" ? "✓ مكتب موثّق" : "✓ مطور موثّق",
          averageRating: rating.average,
          reviewCount: rating.count,
          cities
        };
        if (type === "AGENCY") {
          return {
            ...base,
            // the agents a visitor will find on the agency's page: the same rule, so the number on the card matches the list
            teamSize: db.users.filter(u => u.orgId === o.id && u.role === UserRole.AGENT && isPublicAgent(u, db)).length,
            listingCount: publishedListings.length
          };
        }
        return {
          ...base,
          activeProjectCount: db.projects.filter(p => p.developerId === o.id && p.status !== "COMPLETED").length,
          listingCount: publishedListings.length
        };
      });
  }

  if (cityFilter) items = items.filter((item: any) => item.cities.includes(cityFilter));
  if (minRatingNum > 0) items = items.filter((item: any) => item.averageRating >= minRatingNum);
  items.sort((a: any, b: any) => b.averageRating - a.averageRating || a.name.localeCompare(b.name));

  const total = items.length;
  const limitNum = limit !== undefined ? Math.max(0, Number(limit)) || 20 : items.length;
  const offsetNum = offset !== undefined ? Math.max(0, Number(offset)) || 0 : 0;
  const page = items.slice(offsetNum, offsetNum + limitNum);

  res.json({ type, items: page, total, limit: limitNum, offset: offsetNum });
});

// Upgrade SaaS Plan (Subscribing)
app.post("/api/organizations/upgrade", authMiddleware, (req, res) => {
  const { orgId, planId } = req.body;
  const db = readDb();
  const idx = db.organizations.findIndex(o => o.id === orgId);
  if (idx === -1) return res.status(404).json({ error: "Organization not found" });

  const authReq = req as AuthenticatedRequest;
  const actorId = authReq.user?.id || "unknown";
  const actorName = authReq.user?.fullName || "Agency Admin";
  const actorRole = authReq.user?.role || UserRole.AGENCY_ADMIN;

  // Ownership gate: without this, any authenticated user could upgrade any organization's
  // subscription for free by just supplying its orgId - mirrors the PATCH /:id auth pattern.
  const actor = db.users.find(u => u.id === actorId);
  const isAdmin = actorRole === UserRole.PLATFORM_ADMIN || actorRole === UserRole.SUPER_ADMIN;
  const isOrgAdmin = actor?.orgId === orgId && (actorRole === UserRole.AGENCY_ADMIN || actorRole === UserRole.DEVELOPER_ADMIN);
  if (!isAdmin && !isOrgAdmin) {
    return res.status(403).json({ error: "Only an organization admin may upgrade this organization's subscription." });
  }

  // Update subscription
  db.organizations[idx].subscriptionPlanId = planId;
  // Expire in 1 year
  const expDate = new Date();
  expDate.setFullYear(expDate.getFullYear() + 1);
  db.organizations[idx].subscriptionExpiry = expDate.toISOString();
  
  writeDb(db);

  logAudit(
    actorId,
    actorName,
    actorRole,
    "UPGRADE_SUBSCRIPTION",
    orgId,
    "Organization",
    { planId }
  );


  res.json({ success: true, organization: db.organizations[idx] });
});

// Update an organization's own profile fields (logo, name, contact details). Org admin
// for this org, or a platform admin, only - mirrors the /routing endpoint's auth pattern.
app.patch("/api/organizations/:id", authMiddleware, (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  const isAdmin = actor?.role === UserRole.PLATFORM_ADMIN || actor?.role === UserRole.SUPER_ADMIN;
  const isOrgAdmin = actor?.orgId === id && (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!actor || (!isAdmin && !isOrgAdmin)) {
    return res.status(403).json({ error: "Only an organization admin may update this organization's profile." });
  }

  const orgIdx = db.organizations.findIndex(o => o.id === id);
  if (orgIdx === -1) return res.status(404).json({ error: "Organization not found." });

  // Whitelist: public profile fields only. Subscription, verification, and type fields
  // all have their own dedicated admin endpoints and must not be changed here.
  const { name, nameAr, logoUrl, phone, whatsapp, website } = req.body;
  const existing = db.organizations[orgIdx] as any;
  if (name !== undefined) existing.name = name;
  if (nameAr !== undefined) existing.nameAr = nameAr;
  if (logoUrl !== undefined) existing.logoUrl = logoUrl;
  if (phone !== undefined) existing.phone = phone;
  if (whatsapp !== undefined) existing.whatsapp = whatsapp;
  if (website !== undefined) existing.website = website;

  writeDb(db);
  logAudit(actor.id, actor.fullName, actor.role, "UPDATE_ORGANIZATION_PROFILE", id, "Organization", { name, phone, whatsapp });

  res.json({ success: true, organization: db.organizations[orgIdx] });
});

// -----------------------------------------------------------------------------
// ORGANIZATION TEAM INVITATIONS & LEAD ROUTING POLICY
// -----------------------------------------------------------------------------

// Creates (or reuses an existing PENDING) team invitation for `email` under `orgId`, and sends
// the invite email - the single source of truth for this logic, shared by the manual
// POST /api/organizations/:id/invite endpoint below and the Partner Feed Import agent
// auto-invitation flow (see syncFeedSource) so a newly-discovered feed agent always goes
// through the exact same real accept-a-real-invitation path as any other invited agent,
// never a parallel account-creation shortcut. Callers are responsible for writeDb()/logAudit()
// themselves afterward.
function createOrgInvitation(db: DatabaseState, orgId: string, email: string, invitedRole: UserRole, appUrl: string): Invitation {
  if (!db.invitations) db.invitations = [];
  const org = db.organizations.find(o => o.id === orgId);
  const token = crypto.randomBytes(24).toString("hex");
  const now = new Date();
  const expiresDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  // Reuse an existing pending invite for the same email+org rather than duplicating rows
  let invitation = db.invitations.find(inv => inv.email === email && inv.orgId === orgId && inv.status === "PENDING");
  if (invitation) {
    invitation.token = token;
    invitation.expiresDate = expiresDate;
    invitation.createdDate = now.toISOString();
  } else {
    invitation = {
      id: `inv-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      email,
      orgId,
      invitedRole,
      token,
      status: "PENDING",
      createdDate: now.toISOString(),
      expiresDate
    };
    db.invitations.push(invitation);
  }

  const orgName = org?.name || "your organization";
  const inviteLink = `${appUrl}/?token=${token}`;
  const html = `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
    <h2 style="color: #1a1918;">You're invited to join ${orgName} on Nerou Finder</h2>
    <p>Click the link below to create your account and join the team:</p>
    <p><a href="${inviteLink}" style="color: #bf9b30;">${inviteLink}</a></p>
    <p>This invitation expires in 7 days.</p>
  </div>`;
  sendMockEmail(email, `[Nerou Finder] You're invited to join ${orgName}`, html, "org_invitation");

  return invitation;
}

// Public: look up an invitation by its token (used by the signup page before the user has an account)
app.get("/api/invitations/:token", (req, res) => {
  const { token } = req.params;
  const db = readDb();
  if (!db.invitations) db.invitations = [];
  const invitation = db.invitations.find(inv => inv.token === token);
  if (!invitation) return res.status(404).json({ error: "Invitation not found." });
  if (invitation.status !== "PENDING") {
    return res.status(410).json({ error: "This invitation has already been used or revoked." });
  }
  if (new Date(invitation.expiresDate) < new Date()) {
    invitation.status = "EXPIRED";
    writeDb(db);
    return res.status(410).json({ error: "This invitation has expired." });
  }
  res.json({ invitation });
});

// List an organization's invitations (org admin or platform admin only)
app.get("/api/organizations/:id/invitations", authMiddleware, (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  const isAdmin = actor?.role === UserRole.PLATFORM_ADMIN || actor?.role === UserRole.SUPER_ADMIN;
  if (!actor || (!isAdmin && actor.orgId !== id)) {
    return res.status(403).json({ error: "You do not have access to this organization's invitations." });
  }

  if (!db.invitations) db.invitations = [];
  res.json(db.invitations.filter(inv => inv.orgId === id));
});

// Send a team invitation (org admin or platform admin only)
app.post("/api/organizations/:id/invite", authMiddleware, (req, res) => {
  const { id } = req.params;
  const { email, invitedRole } = req.body;
  if (!email) return res.status(400).json({ error: "email is required." });

  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  const isAdmin = actor?.role === UserRole.PLATFORM_ADMIN || actor?.role === UserRole.SUPER_ADMIN;
  const isOrgAdmin = actor?.orgId === id && (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!actor || (!isAdmin && !isOrgAdmin)) {
    return res.status(403).json({ error: "Only an organization admin may send invitations." });
  }

  const org = db.organizations.find(o => o.id === id);
  if (!org) return res.status(404).json({ error: "Organization not found." });

  if (db.users.some(u => u.email === email)) {
    return res.status(400).json({ error: "A user with this email already exists." });
  }

  const appUrl = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
  const invitation = createOrgInvitation(db, id, email, invitedRole || UserRole.AGENT, appUrl);

  writeDb(db);
  logAudit(actor.id, actor.fullName, actor.role, "SEND_INVITATION", invitation.id, "Invitation", { email, orgId: id });

  res.json({ success: true, invitation });
});

// Cancel an invitation that has not been accepted (org admin or platform admin only) - e.g. it was
// sent to a mistyped email. The same email can then be invited again.
app.delete("/api/organizations/:id/invitations/:invId", authMiddleware, (req, res) => {
  const { id, invId } = req.params;
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  const isAdmin = actor?.role === UserRole.PLATFORM_ADMIN || actor?.role === UserRole.SUPER_ADMIN;
  const isOrgAdmin = actor?.orgId === id && (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!actor || (!isAdmin && !isOrgAdmin)) {
    return res.status(403).json({ error: "Only an organization admin may cancel invitations." });
  }
  if (!db.invitations) db.invitations = [];
  const idx = db.invitations.findIndex(i => i.id === invId && i.orgId === id);
  if (idx === -1) return res.status(404).json({ error: "Invitation not found." });
  if (db.invitations[idx].status === "ACCEPTED") {
    return res.status(409).json({ error: "This invitation was already accepted - the person is on your team now." });
  }
  const [removed] = db.invitations.splice(idx, 1);
  writeDb(db);
  logAudit(actor.id, actor.fullName, actor.role, "CANCEL_INVITATION", invId, "Invitation", { email: removed.email, orgId: id });
  res.json({ success: true });
});

// Update lead routing policy (org admin or platform admin only)
app.patch("/api/organizations/:id/routing", authMiddleware, (req, res) => {
  const { id } = req.params;
  const { policy } = req.body;
  if (!policy) return res.status(400).json({ error: "policy is required." });

  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  const isAdmin = actor?.role === UserRole.PLATFORM_ADMIN || actor?.role === UserRole.SUPER_ADMIN;
  const isOrgAdmin = actor?.orgId === id && (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!actor || (!isAdmin && !isOrgAdmin)) {
    return res.status(403).json({ error: "Only an organization admin may update the routing policy." });
  }

  const orgIdx = db.organizations.findIndex(o => o.id === id);
  if (orgIdx === -1) return res.status(404).json({ error: "Organization not found." });

  db.organizations[orgIdx].leadRoutingPolicy = policy;
  writeDb(db);
  logAudit(actor.id, actor.fullName, actor.role, "UPDATE_LEAD_ROUTING_POLICY", id, "Organization", { policy });

  res.json({ success: true, organization: db.organizations[orgIdx] });
});

// GET all subscription plans
// What a plan costs is shown only inside the platform (to people who are signed in); the public sees what a
// plan includes but not its price - they send a request and the team replies (POST /api/plan-requests).
app.get("/api/plans", (req, res) => {
  const db = readDb();
  const plans = db.subscriptionPlans || [];
  res.json(viewerFromRequest(req) ? plans : plans.map(publicPlan));
});

// CREATE or UPDATE subscription plan
app.post("/api/admin/plans", (req, res) => {
  const { id, name, priceMonthly, priceYearly, propertyLimit, agentLimit, aiLimit, analyticsAccess, featuredListingsLimit } = req.body;
  // -1 is the shared "unlimited" sentinel for the four capacity limits (see plan-trial in
  // DEFAULT_SUB_PLANS and the comment on SubscriptionPlan in src/types.ts) - price fields have
  // no such meaning for a negative value, so they're still held to a strict non-negative floor.
  const LIMIT_FIELDS: Record<string, unknown> = { propertyLimit, agentLimit, aiLimit, featuredListingsLimit };
  const PRICE_FIELDS: Record<string, unknown> = { priceMonthly, priceYearly };
  for (const [field, value] of Object.entries(LIMIT_FIELDS)) {
    if (value !== undefined && (Number.isNaN(Number(value)) || Number(value) < -1)) {
      return res.status(400).json({ error: `${field} must be a non-negative number, or -1 for unlimited.` });
    }
  }
  for (const [field, value] of Object.entries(PRICE_FIELDS)) {
    if (value !== undefined && (Number.isNaN(Number(value)) || Number(value) < 0)) {
      return res.status(400).json({ error: `${field} must be a non-negative number.` });
    }
  }
  const actor = getAuditActor(req);
  const db = readDb();
  if (!db.subscriptionPlans) {
    db.subscriptionPlans = [];
  }

  const isEdit = !!id;
  if (isEdit) {
    const idx = db.subscriptionPlans.findIndex(p => p.id === id);
    if (idx !== -1) {
      db.subscriptionPlans[idx] = {
        id,
        name,
        priceMonthly: Number(priceMonthly),
        priceYearly: Number(priceYearly),
        propertyLimit: Number(propertyLimit),
        agentLimit: Number(agentLimit),
        aiLimit: Number(aiLimit),
        analyticsAccess: !!analyticsAccess,
        featuredListingsLimit: Number(featuredListingsLimit)
      };
      writeDb(db);
      logAudit(actor.id, actor.name, actor.role, "EDIT_SUBSCRIPTION_PLAN", id, "SubscriptionPlan", { name });
      return res.json({ success: true, plan: db.subscriptionPlans[idx] });
    }
  }

  // Create new plan
  const newId = id || `plan-${Date.now()}`;
  const newPlan: SubscriptionPlan = {
    id: newId,
    name,
    priceMonthly: Number(priceMonthly),
    priceYearly: Number(priceYearly),
    propertyLimit: Number(propertyLimit),
    agentLimit: Number(agentLimit),
    aiLimit: Number(aiLimit),
    analyticsAccess: !!analyticsAccess,
    featuredListingsLimit: Number(featuredListingsLimit)
  };
  db.subscriptionPlans.push(newPlan);
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "CREATE_SUBSCRIPTION_PLAN", newId, "SubscriptionPlan", { name });
  res.json({ success: true, plan: newPlan });
});

// MANUALLY OVERRIDE ORGANIZATION SUBSCRIPTION
app.post("/api/admin/organizations/subscription", (req, res) => {
  const { orgId, planId, startDate, expiryDate, status, notes, activationMethod } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  const idx = db.organizations.findIndex(o => o.id === orgId);
  if (idx === -1) return res.status(404).json({ error: "Organization not found" });

  db.organizations[idx].subscriptionPlanId = planId;
  db.organizations[idx].subscriptionExpiry = expiryDate;
  db.organizations[idx].subscriptionStartDate = startDate;
  db.organizations[idx].subscriptionStatus = status;
  db.organizations[idx].subscriptionNotes = notes;
  db.organizations[idx].subscriptionActivationMethod = activationMethod;

  // Onboarding pipeline (FIX3): confirming an ACTIVE subscription for an org that's still
  // AWAITING_PAYMENT unblocks its admin to move on to document submission.
  if (status === "ACTIVE") {
    const orgAdmin = db.users.find(u => u.orgId === orgId && (u.role === UserRole.AGENCY_ADMIN || u.role === UserRole.DEVELOPER_ADMIN));
    if (orgAdmin && orgAdmin.applicationStatus === ApplicationStatus.AWAITING_PAYMENT) {
      orgAdmin.applicationStatus = ApplicationStatus.AWAITING_DOCUMENTS;
    }
  }

  notifyAccountUpdated(
    db,
    orgAdminUserIds(db, orgId),
    status === "ACTIVE" ? "Subscription activated" : "Subscription updated",
    status === "ACTIVE"
      ? "Your subscription is active - you can continue to the next onboarding step."
      : `Your subscription status is now ${String(status).replace(/_/g, " ")}.`
  );
  writeDb(db);

  // The company is told its plan is active, and what comes next (the documents). This used to say "Approved & Verified", but a plan
  // being confirmed says nothing about the company's documents, so it no longer claims that: verification has its own email.
  const updatedOrg = db.organizations[idx];
  const planObj = db.subscriptionPlans.find(p => p.id === planId);
  if (status === "ACTIVE") {
    const orgAdmin = db.users.find(u => u.orgId === orgId && (u.role === UserRole.AGENCY_ADMIN || u.role === UserRole.DEVELOPER_ADMIN));
    sendOnboardingEmail(
      updatedOrg.email,
      updatedOrg.name,
      subscriptionActivatedEmail({ planName: planObj?.name || String(planId), expiry: expiryDate, trial: isTrialPlan(planId), needsDocuments: orgAdmin?.applicationStatus === ApplicationStatus.AWAITING_DOCUMENTS }),
      "subscription_approval"
    );
  }

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "MANUAL_MANAGE_SUBSCRIPTION",
    orgId,
    "Organization",
    { planId, status, activationMethod }
  );

  res.json({ success: true, organization: db.organizations[idx] });
});

// MANUALLY CONFIRM/OVERRIDE AN INDEPENDENT AGENT'S SUBSCRIPTION - mirrors the Organization
// subscription endpoint above, for AGENT accounts with no orgId (INDEPENDENT_AGENT).
app.post("/api/admin/users/:id/subscription", (req, res) => {
  const { id } = req.params;
  const { planId, expiryDate, status, notes, activationMethod } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  const idx = db.users.findIndex(u => u.id === id);
  if (idx === -1) return res.status(404).json({ error: "User not found" });

  const user = db.users[idx];
  user.subscriptionPlanId = planId;
  user.subscriptionExpiry = expiryDate;
  user.subscriptionStatus = status;
  user.subscriptionActivationMethod = activationMethod;
  user.subscriptionNotes = notes;

  // Onboarding pipeline (FIX3): confirming an ACTIVE subscription for an agent still
  // AWAITING_PAYMENT unblocks them to move on to document submission.
  if (status === "ACTIVE" && user.applicationStatus === ApplicationStatus.AWAITING_PAYMENT) {
    user.applicationStatus = ApplicationStatus.AWAITING_DOCUMENTS;
  }

  notifyAccountUpdated(
    db,
    [user.id],
    status === "ACTIVE" ? "Subscription activated" : "Subscription updated",
    status === "ACTIVE"
      ? "Your subscription is active - you can continue to the next onboarding step."
      : `Your subscription status is now ${String(status).replace(/_/g, " ")}.`
  );
  writeDb(db);

  // same as for a company: the independent agent is told their plan is active and what comes next (previously silent)
  if (status === "ACTIVE") {
    const agentPlanObj = db.subscriptionPlans.find(p => p.id === planId);
    sendOnboardingEmail(
      user.email,
      user.fullName,
      subscriptionActivatedEmail({ planName: agentPlanObj?.name || String(planId), expiry: expiryDate, trial: isTrialPlan(planId), needsDocuments: user.applicationStatus === ApplicationStatus.AWAITING_DOCUMENTS }),
      "subscription_approval"
    );
  }

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "CONFIRM_AGENT_SUBSCRIPTION",
    id,
    "User",
    { planId, status, activationMethod }
  );

  res.json({ success: true, user: sanitizeUser(user) });
});

// ADD ANOTHER PLATFORM ADMIN (platform admin only, via the /api/admin guard). No password is chosen
// or seen by anyone here: the account is created without one (so it cannot be signed into) and the new
// admin gets an emailed link to set their own. If that link expires, "Forgot password" sends another.
const ADMIN_INVITE_TTL_MS = 24 * 60 * 60 * 1000;

app.post("/api/admin/admins", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  // a token issued earlier is not enough: the person must still be a platform admin now
  if (!db.users.some(u => u.id === actor.id && u.role === UserRole.PLATFORM_ADMIN)) {
    return res.status(403).json({ error: "Forbidden: insufficient permissions." });
  }
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const fullName = typeof req.body?.fullName === "string" ? req.body.fullName.trim().replace(/[<>]/g, "").slice(0, 80) : "";
  if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email) || email.length > 160) return res.status(400).json({ error: "Enter a valid email address." });
  if (fullName.length < 2) return res.status(400).json({ error: "Enter the person's name." });
  if (db.users.some(u => String(u.email || "").toLowerCase() === email)) {
    return res.status(409).json({ error: "This email already has an account. Use a different email." });
  }

  const token = crypto.randomBytes(32).toString("hex");
  const newAdmin = {
    id: `user-admin-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    email,
    fullName,
    phone: "",
    role: UserRole.PLATFORM_ADMIN,
    verificationStatus: VerificationStatus.APPROVED,
    createdDate: new Date().toISOString(),
    emailVerified: true,
    passwordResetToken: token,
    passwordResetExpiresAt: new Date(Date.now() + ADMIN_INVITE_TTL_MS).toISOString()
  };
  const otherAdmins = platformAdmins(db).slice();
  db.users.push(newAdmin as never);
  writeDb(db);

  logAudit(actor.id, actor.name, actor.role, "CREATE_ADMIN", newAdmin.id, "User", { email });

  const appUrl = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
  sendMockEmail(
    email,
    "[Nerou Finder] You have been added as an administrator",
    generateNotificationEmailHtml(
      "Set your administrator password",
      fullName,
      `<p>You have been added as a platform administrator. Click below to choose your own password - this link expires in 24 hours.</p>
       <p><a href="${appUrl}/?resetToken=${token}" style="display: inline-block; padding: 12px 25px; background-color: #bf9b30; color: #000; font-weight: bold; text-decoration: none; border-radius: 6px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.1em;">Set Password</a></p>
       <p>If the link has expired, use "Forgot password" on the sign-in screen. After signing in, turn on two-factor authentication.</p>`
    ),
    "admin_invite"
  );
  // every existing admin is told, so an admin account can never be added quietly
  for (const a of otherAdmins) {
    sendMockEmail(
      a.email,
      "[Nerou Finder] A new administrator was added",
      generateNotificationEmailHtml(
        "New Administrator",
        a.fullName,
        `<p>${escapeHtml(actor.name)} added a new platform administrator: ${escapeHtml(email)}.</p><p>If this was not expected, change your password now and contact support.</p>`
      ),
      "security_admin_added"
    );
  }

  res.status(201).json({ success: true, user: sanitizeUser(newAdmin as never) });
});

// DELETE ONE SUBSCRIBER'S ACCOUNT (platform admin). Removes the account itself, its own listings,
// verification documents, notifications and any invitation sent to its email (so the email can sign
// up again). If it is the last member of an agency/developer company, the empty company goes with it.
// Refused for platform admins, for the admin's own account, and for a company admin whose company
// still has other members (those need to be removed or moved first, so nobody is left orphaned).
app.delete("/api/admin/users/:id", (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const idx = db.users.findIndex(u => u.id === id);
  if (idx === -1) return res.status(404).json({ error: "User not found" });
  const user = db.users[idx];

  if (user.id === authReq.user?.id) return res.status(400).json({ error: "You cannot delete your own account." });
  if (user.role === UserRole.PLATFORM_ADMIN || user.role === UserRole.SUPER_ADMIN) {
    return res.status(403).json({ error: "Platform admin accounts cannot be deleted from here." });
  }

  const orgId = user.orgId;
  const othersInOrg = orgId ? db.users.filter(u => u.orgId === orgId && u.id !== id).length : 0;
  if (orgId && othersInOrg > 0 && (user.role === UserRole.AGENCY_ADMIN || user.role === UserRole.DEVELOPER_ADMIN)) {
    return res.status(409).json({ error: `This account runs a company that still has ${othersInOrg} other member(s). Remove them first.` });
  }

  const before = db.properties.length;
  const removeOrg = !!orgId && othersInOrg === 0;
  db.properties = db.properties.filter(p => p.agentId !== id && !(removeOrg && p.orgId === orgId));
  const listingsRemoved = before - db.properties.length;

  if (db.verificationDocuments) db.verificationDocuments = db.verificationDocuments.filter(d => d.userId !== id && !(removeOrg && d.orgId === orgId));
  if (db.notifications) db.notifications = db.notifications.filter(n => n.userId !== id);
  if (db.invitations) {
    const email = String(user.email || "").toLowerCase();
    db.invitations = db.invitations.filter(i => String(i.email || "").toLowerCase() !== email && !(removeOrg && i.orgId === orgId));
  }
  if (removeOrg) db.organizations = db.organizations.filter(o => o.id !== orgId);
  db.users.splice(idx, 1);
  writeDb(db);

  logAudit(
    authReq.user?.id || "unknown",
    authReq.user?.fullName || "Admin",
    (authReq.user?.role as UserRole) || UserRole.PLATFORM_ADMIN,
    "DELETE_USER",
    id,
    "User",
    { email: user.email, role: user.role, listingsRemoved, organizationRemoved: removeOrg }
  );

  res.json({ success: true, listingsRemoved, organizationRemoved: removeOrg });
});

// Manually nudge a user's onboarding applicationStatus (e.g. PENDING_APPROVAL -> AWAITING_PAYMENT).
// Generic on purpose - used for any manual status transition an admin needs, not just one step.
app.patch("/api/admin/users/:id/application-status", (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  const authReq = req as AuthenticatedRequest;

  const validStatuses: string[] = Object.values(ApplicationStatus);
  if (!status || !validStatuses.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${validStatuses.join(", ")}` });
  }

  const db = readDb();
  const idx = db.users.findIndex(u => u.id === id);
  if (idx === -1) return res.status(404).json({ error: "User not found" });

  const changed = db.users[idx].applicationStatus !== status;
  db.users[idx].applicationStatus = status;
  notifyAccountUpdated(db, [id], "Application status updated", `Your application is now: ${String(status).replace(/_/g, " ")}.`);
  writeDb(db);
  // every step the applicant reaches is also emailed (a repeat of the same status is not)
  if (changed) sendApplicationStatusEmail(db, db.users[idx], status);

  logAudit(
    authReq.user?.id || "admin",
    authReq.user?.fullName || "Admin",
    (authReq.user?.role as UserRole) || UserRole.PLATFORM_ADMIN,
    "UPDATE_APPLICATION_STATUS",
    id,
    "User",
    { status }
  );

  res.json({ success: true, user: sanitizeUser(db.users[idx]) });
});

// "Remind" / "Send a message" on the applications screen: one email saying what is still needed from this applicant, plus the
// admin's own words. The same reminder cannot be sent twice within ten minutes (a double press); a written message always can.
const REMIND_GAP_MS = 10 * 60 * 1000;

app.post("/api/admin/users/:id/remind", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  const user = db.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  if (user.role === UserRole.PLATFORM_ADMIN || user.role === UserRole.SUPER_ADMIN) return res.status(400).json({ error: "This is a platform admin account." });
  const message = typeof req.body?.message === "string" ? req.body.message.trim().slice(0, 1000) : "";

  const context = getVerificationContextForUser(user);
  const mine = context ? (db.verificationDocuments || []).filter(d => (context === "AGENT" ? d.userId === user.id : d.orgId === user.orgId)) : [];
  const stillOnboarding = !!user.applicationStatus && user.applicationStatus !== ApplicationStatus.ACTIVE;
  const owes = stillOnboarding && user.applicationStatus !== ApplicationStatus.PENDING_APPROVAL && user.applicationStatus !== ApplicationStatus.AWAITING_PAYMENT;
  const name = (type: string) => DOC_NAMES[type] || { en: type.replace(/_/g, " "), ar: type.replace(/_/g, " ") };
  const parts = reminderEmail({
    awaitingPayment: user.applicationStatus === ApplicationStatus.AWAITING_PAYMENT,
    missing: context && owes ? getRequiredDocumentTypes(context, user.isExpat).filter(t => !mine.some(d => d.documentType === t)).map(name) : [],
    redo: mine.filter(d => d.status === DocumentStatus.REJECTED || d.status === DocumentStatus.EXPIRED).map(d => ({ ...name(d.documentType), reason: d.rejectionReason })),
    message
  });
  if (!parts) return res.status(400).json({ error: "Nothing is missing from this account. Write a message to send." });
  const last = Date.parse(user.lastAdminReminderAt || "");
  if (!message && Date.now() - last < REMIND_GAP_MS) return res.status(429).json({ error: "A reminder was sent a few minutes ago." });

  user.lastAdminReminderAt = new Date().toISOString();
  notifyAccountUpdated(db, [user.id], "A message from Nerou Finder", message || "Something is still needed to complete your application. Check your email.");
  writeDb(db);
  sendOnboardingEmail(user.email, user.fullName, parts, "admin_reminder");
  logAudit(actor.id, actor.name, actor.role, "REMIND_APPLICANT", user.id, "User", { withMessage: !!message });
  res.json({ success: true, sentTo: user.email });
});

// Admin verification of Agents/Organizations
app.post("/api/admin/verify-org", (req, res) => {
  const { orgId, status } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  const idx = db.organizations.findIndex(o => o.id === orgId);
  if (idx === -1) return res.status(404).json({ error: "Organization not found" });

  db.organizations[idx].verificationStatus = status;
  // A hand approval is the admin's own decision: remember it so the document checklist does not quietly undo it the next time someone
  // opens their Verification page. Any other status set by hand ends it.
  db.organizations[idx].verifiedByAdmin = status === VerificationStatus.APPROVED ? true : undefined;
  notifyAccountUpdated(db, orgAdminUserIds(db, orgId), "Verification updated", `Your organization's verification status is now ${String(status)}.`);
  writeDb(db);
  sendOnboardingEmail(db.organizations[idx].email, db.organizations[idx].name, verificationChangedEmail(String(status), { kind: db.organizations[idx].type === "DEVELOPER" ? "DEVELOPER" : "AGENCY" }), "verification_changed");

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "VERIFY_ORGANIZATION",
    orgId,
    "Organization",
    { status }
  );

  res.json({ success: true, organization: db.organizations[idx] });
});

app.post("/api/admin/verify-user", (req, res) => {
  const { userId, status } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  const idx = db.users.findIndex(u => u.id === userId);
  if (idx === -1) return res.status(404).json({ error: "User not found" });

  db.users[idx].verificationStatus = status;
  db.users[idx].verifiedByAdmin = status === VerificationStatus.APPROVED ? true : undefined;
  notifyAccountUpdated(db, [userId], "Verification updated", `Your account verification status is now ${String(status)}.`);
  writeDb(db);
  sendOnboardingEmail(db.users[idx].email, db.users[idx].fullName, verificationChangedEmail(String(status), { kind: applicantKindOf(db.users[idx]) }), "verification_changed");

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "VERIFY_USER",
    userId,
    "User",
    { status }
  );

  res.json({ success: true, user: sanitizeUser(db.users[idx]) });
});

// -----------------------------------------------------------------------------
// DOCUMENT VERIFICATION SYSTEM
// -----------------------------------------------------------------------------

const ALL_DOCUMENT_TYPES_BY_CONTEXT: Record<VerificationContext, DocumentType[]> = {
  AGENT: [...REQUIRED_DOCUMENTS_BY_CONTEXT.AGENT, DocumentType.PASSPORT],
  AGENCY: REQUIRED_DOCUMENTS_BY_CONTEXT.AGENCY,
  DEVELOPER: REQUIRED_DOCUMENTS_BY_CONTEXT.DEVELOPER
};

function getVerificationContextForUser(user: { role: string }): VerificationContext | null {
  if (user.role === UserRole.AGENT) return "AGENT";
  if (user.role === UserRole.AGENCY_ADMIN) return "AGENCY";
  if (user.role === UserRole.DEVELOPER_ADMIN) return "DEVELOPER";
  return null;
}

function getDocumentOwnerContact(db: DatabaseState, doc: VerificationDocument): { email: string; name: string } | null {
  if (doc.context === "AGENT") {
    const u = db.users.find(u => u.id === doc.userId);
    return u ? { email: u.email, name: u.fullName } : null;
  }
  const o = db.organizations.find(o => o.id === doc.orgId);
  return o ? { email: o.email, name: o.name } : null;
}

// Recomputes the owning User/Organization's overall verificationStatus from its
// document checklist. Only flips between PENDING/APPROVED - a manually-set
// SUSPENDED status (from the existing account-level verify endpoints) is left alone.
function recomputeAccountVerification(db: DatabaseState, context: VerificationContext, userId?: string, orgId?: string): { becameVerified: boolean; becameActive: boolean } {
  const nothing = { becameVerified: false, becameActive: false };
  if (!db.verificationDocuments) db.verificationDocuments = [];
  const isAgent = context === "AGENT";
  const owner: { verificationStatus: VerificationStatus; isExpat?: boolean; verifiedByAdmin?: boolean } | undefined =
    isAgent ? db.users.find(u => u.id === userId) : db.organizations.find(o => o.id === orgId);
  if (!owner) return nothing;
  if (owner.verificationStatus === VerificationStatus.SUSPENDED) return nothing;
  const wasVerified = owner.verificationStatus === VerificationStatus.APPROVED;
  let becameActive = false;

  const required = getRequiredDocumentTypes(context, isAgent ? owner.isExpat : undefined);
  const ownDocs = db.verificationDocuments.filter(d => (isAgent ? d.userId === userId : d.orgId === orgId));
  // approved by hand by an admin: the checklist never takes that back (an admin changes it by setting another status)
  const heldByAdmin = owner.verifiedByAdmin === true && owner.verificationStatus === VerificationStatus.APPROVED;
  const allApproved = heldByAdmin || required.every(type => ownDocs.some(d => d.documentType === type && d.status === DocumentStatus.APPROVED));

  owner.verificationStatus = allApproved ? VerificationStatus.APPROVED : VerificationStatus.PENDING;

  // Onboarding pipeline (FIX3): once all required documents are APPROVED, an applicant sitting
  // at UNDER_VERIFICATION graduates to ACTIVE. Actor resolution mirrors document ownership:
  // the agent themself for AGENT context, or the org's admin user for AGENCY/DEVELOPER context.
  if (allApproved) {
    const actingUser = isAgent
      ? db.users.find(u => u.id === userId)
      : db.users.find(u => u.orgId === orgId && (u.role === UserRole.AGENCY_ADMIN || u.role === UserRole.DEVELOPER_ADMIN));
    if (actingUser && actingUser.applicationStatus === ApplicationStatus.UNDER_VERIFICATION) {
      actingUser.applicationStatus = ApplicationStatus.ACTIVE;
      becameActive = true;
    }
  }
  return { becameVerified: !wasVerified && owner.verificationStatus === VerificationStatus.APPROVED, becameActive };
}

function generateDocumentReviewEmailHtml(name: string, documentType: string, status: string, rejectionReason?: string): string {
  name = escapeHtml(name);
  rejectionReason = rejectionReason ? escapeHtml(rejectionReason) : rejectionReason;
  const statusColor = status === DocumentStatus.APPROVED ? "#059669" : "#dc2626";
  return `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
    <h2 style="color: #1a1918;">Verification Document ${status === DocumentStatus.APPROVED ? "Approved" : "Rejected"}</h2>
    <p>Dear ${name},</p>
    <p>Your submitted document <strong>${documentType.replace(/_/g, " ")}</strong> has been reviewed and marked as
    <strong style="color: ${statusColor};">${status}</strong>.</p>
    ${rejectionReason ? `<p><strong>Reason:</strong> ${rejectionReason}</p><p>Please resubmit a corrected document from your workspace.</p>` : ""}
    <p>&mdash; Nerou Finder Compliance Team</p>
  </div>`;
}

function generateDocumentExpiryEmailHtml(name: string, documentType: string, daysLeft: number, expired: boolean): string {
  name = escapeHtml(name);
  return `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
    <h2 style="color: #1a1918;">${expired ? "Verification Document Expired" : "Verification Document Expiring Soon"}</h2>
    <p>Dear ${name},</p>
    <p>Your document <strong>${documentType.replace(/_/g, " ")}</strong> ${expired ? "has expired and your account verification has been downgraded until it is renewed." : `will expire in ${daysLeft} day(s).`}</p>
    <p>Please upload a renewed document from your workspace as soon as possible to avoid disruption.</p>
    <p>&mdash; Nerou Finder Compliance Team</p>
  </div>`;
}

// Generic lightweight template for the assorted lifecycle notifications added across
// FIX 9 (listing/lead/viewing/profile/security events) - keeps a consistent look without a
// bespoke generator function per event, matching the styling of the other templates above.
function generateNotificationEmailHtml(title: string, name: string, bodyHtml: string): string {
  title = escapeHtml(title);
  name = escapeHtml(name);
  return `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
    <h2 style="color: #1a1918;">${title}</h2>
    <p>Dear ${name},</p>
    ${bodyHtml}
    <p>&mdash; Nerou Finder</p>
  </div>`;
}

// Step 1 of submitting a document: upload the file into PRIVATE storage (no watermark, no
// thumbnail, never served statically). Returns an opaque reference to pass as `fileUrl` to
// POST /api/verification-documents below.
app.post("/api/verification-documents/upload", authMiddleware, uploadRateLimiter, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.user || !getVerificationContextForUser(authReq.user)) {
    return res.status(403).json({ error: "Your account type does not require document verification." });
  }
  privateDocUpload.single("file")(req, res, (err: any) => {
    if (err) return res.status(400).json({ error: err.message || "File upload failed." });
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) return res.status(400).json({ error: "No file uploaded." });

    // Same content-sniffing as the public endpoint: the declared Content-Type is attacker
    // controlled, the leading bytes are not.
    const filePath = path.join(privateDocsDir, file.filename);
    const head = Buffer.alloc(12);
    const fd = fs.openSync(filePath, "r");
    fs.readSync(fd, head, 0, 12, 0);
    fs.closeSync(fd);
    if (!fileMatchesDeclaredType(head, file.mimetype)) {
      try { fs.unlinkSync(filePath); } catch {}
      return res.status(400).json({ error: "The file does not match its declared file type." });
    }
    res.json({ fileRef: PRIVATE_DOCS_PREFIX + file.filename });
  });
});

// The only way to read a verification document: the applicant who owns it (an agent for their
// own documents, an agency/developer admin for their organisation's) or a platform admin.
// Everyone else - including other signed-in users and anonymous callers - is refused.
app.get("/api/verification-documents/:id/file", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const doc = (db.verificationDocuments || []).find(d => d.id === req.params.id);
  if (!doc) return res.status(404).json({ error: "Document not found." });

  let allowed = authReq.user?.role === UserRole.PLATFORM_ADMIN;
  if (!allowed) {
    const actor = db.users.find(u => u.id === authReq.user?.id);
    const ctx = actor ? getVerificationContextForUser(actor) : null;
    if (actor && ctx && ctx === doc.context) {
      allowed = ctx === "AGENT" ? doc.userId === actor.id : !!actor.orgId && doc.orgId === actor.orgId;
    }
  }
  // 404 rather than 403 for non-owners, so document ids can't be probed for existence.
  if (!allowed) return res.status(404).json({ error: "Document not found." });

  const filePath = privateDocPath(doc.fileUrl);
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: "The file for this document is no longer available." });
  }
  res.setHeader("Content-Type", PRIVATE_DOC_MIME_BY_EXT[path.extname(filePath).toLowerCase()] || "application/octet-stream");
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("Cache-Control", "private, no-store");
  res.sendFile(filePath);
});

// Submit or resubmit a verification document (Agent / Agency Admin / Developer Admin)
app.post("/api/verification-documents", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const context = getVerificationContextForUser(actor);
  if (!context) return res.status(403).json({ error: "Your account type does not require document verification." });

  const { documentType, fileUrl, expiryDate, declarationAccepted, declarationVersion } = req.body;
  if (!documentType || !fileUrl) return res.status(400).json({ error: "documentType and fileUrl are required." });
  if (!ALL_DOCUMENT_TYPES_BY_CONTEXT[context].includes(documentType)) {
    return res.status(400).json({ error: `${documentType} is not a valid document type for ${context}.` });
  }
  // Every upload must carry an explicit tick on the accuracy declaration - enforced here, not
  // just by disabling the button in the UI, so it can't be skipped by calling the API directly.
  if (declarationAccepted !== true) {
    return res.status(400).json({ error: "You must accept the declaration that the information in your documents is accurate before submitting." });
  }
  if (declarationVersion !== DOCUMENT_DECLARATION.version) {
    return res.status(400).json({ error: "The declaration wording has been updated. Please reload the page and review it before submitting." });
  }
  // The file must be one this same user uploaded through /api/verification-documents/upload
  // (names start with the uploader's id) and must still exist - so a document can't be pointed
  // at a public URL, someone else's private file, or a path that doesn't exist.
  const privatePath = privateDocPath(fileUrl);
  if (
    !privatePath ||
    !path.basename(privatePath).startsWith(`${String(actor.id).replace(/[^A-Za-z0-9_-]/g, "")}-`) ||
    !fs.existsSync(privatePath)
  ) {
    return res.status(400).json({ error: "Please upload the document file again before submitting." });
  }

  // A past date (often the issue date typed by mistake) would expire the document the moment it was approved.
  if (expiryDate && (!isCalendarDate(expiryDate) || hasExpired(expiryDate))) {
    return res.status(400).json({ error: "The expiry date has already passed. Enter the date this document EXPIRES (not the date it was issued), or leave it empty." });
  }

  if (!db.verificationDocuments) db.verificationDocuments = [];
  const userId = context === "AGENT" ? actor.id : undefined;
  const orgId = context !== "AGENT" ? actor.orgId : undefined;
  if (context !== "AGENT" && !orgId) return res.status(400).json({ error: "No organization associated with this account." });

  const existingIdx = db.verificationDocuments.findIndex(d =>
    d.documentType === documentType && (context === "AGENT" ? d.userId === userId : d.orgId === orgId)
  );

  const now = new Date().toISOString();
  let doc: VerificationDocument;
  if (existingIdx > -1) {
    doc = db.verificationDocuments[existingIdx];
    if (doc.fileUrl !== fileUrl) deletePrivateDocFile(doc.fileUrl); // replaced file is not kept around
    doc.fileUrl = fileUrl;
    doc.status = DocumentStatus.PENDING;
    doc.rejectionReason = undefined;
    doc.expiryDate = expiryDate || undefined;
    doc.submittedDate = now;
    doc.reviewedDate = undefined;
    doc.reviewedBy = undefined;
    doc.reminder30SentDate = undefined;
    doc.reminder7SentDate = undefined;
    doc.declarationAcceptedAt = now;
    doc.declarationVersion = DOCUMENT_DECLARATION.version;
    doc.declarationAcceptedBy = actor.id;
  } else {
    doc = {
      id: `docv-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      context,
      userId,
      orgId,
      documentType,
      fileUrl,
      status: DocumentStatus.PENDING,
      expiryDate: expiryDate || undefined,
      submittedDate: now,
      declarationAcceptedAt: now,
      declarationVersion: DOCUMENT_DECLARATION.version,
      declarationAcceptedBy: actor.id
    };
    db.verificationDocuments.push(doc);
  }

  // Submitting a passport is treated as a self-declaration of expat status, which is
  // what makes PASSPORT part of the AGENT required checklist going forward.
  if (context === "AGENT" && documentType === DocumentType.PASSPORT) {
    actor.isExpat = true;
  }

  // Onboarding pipeline (FIX3): once every required document type has been submitted (PENDING
  // review or later counts - they don't need to be APPROVED yet, just present), an applicant
  // sitting at AWAITING_DOCUMENTS moves on to UNDER_VERIFICATION. `actor` is already the correct
  // party to bump in both cases: the agent themself for AGENT context, or the org admin who is
  // the only one able to submit AGENCY/DEVELOPER documents.
  const requiredForBump = getRequiredDocumentTypes(context, actor.isExpat);
  const ownDocsAfterSubmit = db.verificationDocuments.filter(d => (context === "AGENT" ? d.userId === userId : d.orgId === orgId));
  const allSubmitted = requiredForBump.every(type => ownDocsAfterSubmit.some(d => d.documentType === type));
  const movedToReview = allSubmitted && actor.applicationStatus === ApplicationStatus.AWAITING_DOCUMENTS;
  if (movedToReview) {
    actor.applicationStatus = ApplicationStatus.UNDER_VERIFICATION;
  }

  writeDb(db);
  logAudit(actor.id, actor.fullName, actor.role, "SUBMIT_VERIFICATION_DOCUMENT", doc.id, "VerificationDocument", { documentType, context, declarationVersion: DOCUMENT_DECLARATION.version });

  // FIX 9: confirm receipt of the submission - previously only the eventual approve/reject
  // decision emailed anything, submission itself was silent.
  if (actor.email) {
    sendMockEmail(
      actor.email,
      `[Nerou Finder] Document Received: ${documentType.replace(/_/g, " ")}`,
      generateNotificationEmailHtml(
        "Verification Document Received",
        actor.fullName,
        `<p>We've received your submitted document <strong>${documentType.replace(/_/g, " ")}</strong>. It's now pending review by our compliance team.</p>`
      ),
      "document_submitted"
    );
  }

  // The last required document is in: tell the applicant their review has started, and tell the team there is something to review.
  if (movedToReview) {
    sendApplicationStatusEmail(db, actor, ApplicationStatus.UNDER_VERIFICATION);
    const orgOfActor = actor.orgId ? db.organizations.find(o => o.id === actor.orgId) : undefined;
    sendAdminEmail(adminDocumentsReadyEmail({ name: context === "AGENT" ? actor.fullName : (orgOfActor?.name || actor.fullName), kind: applicantKindOf(actor), count: requiredForBump.length }), "documents_ready");
  }

  res.json({ success: true, document: doc });
});

// Get my verification checklist + submitted documents
app.get("/api/verification-documents/mine", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const context = getVerificationContextForUser(actor);
  if (!context) return res.status(403).json({ error: "Your account type does not require document verification." });

  if (!db.verificationDocuments) db.verificationDocuments = [];
  const userId = context === "AGENT" ? actor.id : undefined;
  const orgId = context !== "AGENT" ? actor.orgId : undefined;

  const documents = db.verificationDocuments.filter(d => (context === "AGENT" ? d.userId === userId : d.orgId === orgId));
  const required = getRequiredDocumentTypes(context, actor.isExpat);

  // Self-heal: ensure verificationStatus always reflects actual document completeness
  // (matters for accounts that were pre-approved before this checklist existed).
  recomputeAccountVerification(db, context, userId, orgId);
  writeDb(db);

  const owner: { verificationStatus: VerificationStatus } | undefined =
    context === "AGENT" ? db.users.find(u => u.id === userId) : db.organizations.find(o => o.id === orgId);

  res.json({
    context,
    required,
    documents,
    verificationStatus: owner?.verificationStatus || VerificationStatus.PENDING
  });
});

// Admin: list all verification documents (optionally filtered by status/context)
app.get("/api/admin/verification-documents", (req, res) => {
  const db = readDb();
  if (!db.verificationDocuments) db.verificationDocuments = [];
  const { status, context } = req.query;
  let docs = db.verificationDocuments;
  if (status) docs = docs.filter(d => d.status === status);
  if (context) docs = docs.filter(d => d.context === context);
  // Most recently submitted first - previously relied on insertion order (this collection is
  // push()'d, so it was oldest-first, the opposite of every other admin list in the app).
  docs = [...docs].sort((a, b) => new Date(b.submittedDate).getTime() - new Date(a.submittedDate).getTime());

  const enriched = docs.map(d => {
    const contact = getDocumentOwnerContact(db, d);
    return { ...d, applicantName: contact?.name || "Unknown", applicantEmail: contact?.email || "" };
  });

  res.json(enriched);
});

// Admin: review (approve/reject) a single document - rejection requires a reason
app.post("/api/admin/verification-documents/review", (req, res) => {
  const { documentId, status, rejectionReason } = req.body;
  const actor = getAuditActor(req);
  if (!documentId || !status) return res.status(400).json({ error: "documentId and status are required." });
  if (status !== DocumentStatus.APPROVED && status !== DocumentStatus.REJECTED) {
    return res.status(400).json({ error: "status must be APPROVED or REJECTED." });
  }
  if (status === DocumentStatus.REJECTED && !rejectionReason) {
    return res.status(400).json({ error: "rejectionReason is required when rejecting a document." });
  }

  const db = readDb();
  if (!db.verificationDocuments) db.verificationDocuments = [];
  const idx = db.verificationDocuments.findIndex(d => d.id === documentId);
  if (idx === -1) return res.status(404).json({ error: "Document not found." });

  const doc = db.verificationDocuments[idx];
  // The admin may correct the expiry date while approving: a date, or ""/null to record none.
  if (status === DocumentStatus.APPROVED) {
    const corrected = (req.body || {}).expiryDate;
    if (corrected !== undefined && corrected !== null && corrected !== "" && !isCalendarDate(corrected)) {
      return res.status(400).json({ error: "The expiry date must look like 2027-12-31." });
    }
    const expiry: string | undefined = corrected === undefined ? doc.expiryDate : corrected || undefined;
    if (hasExpired(expiry)) {
      return res.status(400).json({ error: `This document's expiry date (${expiry}) has passed. Correct the date from the document, or reject it.` });
    }
    if (expiry !== doc.expiryDate) {
      doc.expiryDate = expiry;
      doc.reminder30SentDate = undefined;
      doc.reminder7SentDate = undefined;
    }
  }
  doc.status = status;
  doc.rejectionReason = status === DocumentStatus.REJECTED ? rejectionReason : undefined;
  doc.reviewedDate = new Date().toISOString();
  doc.reviewedBy = actor.id;

  const outcome = recomputeAccountVerification(db, doc.context, doc.userId, doc.orgId);
  const docOwnerIds = doc.context === "AGENT"
    ? (doc.userId ? [doc.userId] : [])
    : (doc.orgId ? orgAdminUserIds(db, doc.orgId) : []);
  notifyAccountUpdated(
    db,
    docOwnerIds,
    status === DocumentStatus.APPROVED ? "Document approved" : "Document rejected",
    `${doc.documentType.replace(/_/g, " ")} was ${status === DocumentStatus.APPROVED ? "approved" : "rejected - open your documents to see the reason"}.`
  );
  writeDb(db);

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "REVIEW_VERIFICATION_DOCUMENT",
    documentId,
    "VerificationDocument",
    { status, rejectionReason, expiryDate: doc.expiryDate }
  );

  const contact = getDocumentOwnerContact(db, doc);
  if (contact) {
    const html = generateDocumentReviewEmailHtml(contact.name, doc.documentType, status, doc.rejectionReason);
    sendMockEmail(
      contact.email,
      `[Nerou Finder] Document ${status === DocumentStatus.APPROVED ? "Approved" : "Rejected"}: ${doc.documentType.replace(/_/g, " ")}`,
      html,
      "document_review"
    );
    // The last required document approved is the moment the account becomes verified (and active): say so in its own email,
    // so the applicant never has to guess whether the process is finished.
    const docKind: ApplicantKind = doc.context === "AGENT" ? "AGENT" : doc.context === "DEVELOPER" ? "DEVELOPER" : "AGENCY";
    if (outcome.becameVerified) {
      sendOnboardingEmail(contact.email, contact.name, accountVerifiedEmail({ kind: docKind }), "account_verified");
    } else if (outcome.becameActive) {
      const ownerUser = doc.context === "AGENT"
        ? db.users.find(u => u.id === doc.userId)
        : db.users.find(u => u.orgId === doc.orgId && (u.role === UserRole.AGENCY_ADMIN || u.role === UserRole.DEVELOPER_ADMIN));
      if (ownerUser) sendApplicationStatusEmail(db, ownerUser, ApplicationStatus.ACTIVE);
    }
  }

  res.json({ success: true, document: doc });
});

// Expiry sweep: flags EXPIRED documents, downgrades verification, and sends 30/7-day reminder emails.
// Runs on an interval from startServer() and can also be triggered manually for testing.
export function checkDocumentExpiryAndReminders() {
  const db = readDb();
  if (!db.verificationDocuments || db.verificationDocuments.length === 0) return;

  const now = Date.now();
  let changed = false;

  for (const doc of db.verificationDocuments) {
    if (!doc.expiryDate || doc.status !== DocumentStatus.APPROVED) continue;
    const expiryTime = Date.parse(doc.expiryDate);
    if (isNaN(expiryTime)) continue;
    const daysLeft = Math.ceil((expiryTime - now) / (24 * 60 * 60 * 1000));
    const contact = getDocumentOwnerContact(db, doc);

    if (daysLeft <= 0) {
      doc.status = DocumentStatus.EXPIRED;
      recomputeAccountVerification(db, doc.context, doc.userId, doc.orgId);
      changed = true;
      if (contact) {
        sendMockEmail(
          contact.email,
          `[Nerou Finder] Document Expired: ${doc.documentType.replace(/_/g, " ")}`,
          generateDocumentExpiryEmailHtml(contact.name, doc.documentType, 0, true),
          "document_expired"
        );
      }
      logAudit("system", "System", UserRole.PLATFORM_ADMIN, "DOCUMENT_EXPIRED", doc.id, "VerificationDocument", { documentType: doc.documentType });
    } else if (daysLeft <= 7 && !doc.reminder7SentDate) {
      doc.reminder7SentDate = new Date().toISOString();
      changed = true;
      if (contact) {
        sendMockEmail(
          contact.email,
          `[Nerou Finder] Document Expiring in ${daysLeft} Day(s): ${doc.documentType.replace(/_/g, " ")}`,
          generateDocumentExpiryEmailHtml(contact.name, doc.documentType, daysLeft, false),
          "document_expiry_reminder"
        );
      }
    } else if (daysLeft <= 30 && !doc.reminder30SentDate) {
      doc.reminder30SentDate = new Date().toISOString();
      changed = true;
      if (contact) {
        sendMockEmail(
          contact.email,
          `[Nerou Finder] Document Expiring in ${daysLeft} Day(s): ${doc.documentType.replace(/_/g, " ")}`,
          generateDocumentExpiryEmailHtml(contact.name, doc.documentType, daysLeft, false),
          "document_expiry_reminder"
        );
      }
    }
  }

  if (changed) writeDb(db);
}

/**
 * Tells a company or an independent agent that their trial or subscription is about to end (7 days, then the last day) or has just
 * ended. Each message is sent once per expiry date. Only an ACTIVE subscription is reminded, and an expiry long past is left silent,
 * so switching this on never emails old accounts. Agents of an agency are covered by the agency's own reminders.
 */
export function checkSubscriptionExpiryAndReminders(now: Date = new Date()): number {
  const db = readDb();
  let sent = 0;
  const remind = (holder: { subscriptionStatus?: string; subscriptionExpiry?: string; subscriptionPlanId?: string; subscriptionReminders?: SentReminders }, to: string | undefined, name: string) => {
    const due = dueSubscriptionReminder({ status: holder.subscriptionStatus, expiry: holder.subscriptionExpiry }, holder.subscriptionReminders, now);
    if (!due || !holder.subscriptionExpiry) return;
    const plan = db.subscriptionPlans.find(p => p.id === holder.subscriptionPlanId);
    sendOnboardingEmail(
      to,
      name,
      subscriptionReminderEmail(due, { planName: plan?.name || holder.subscriptionPlanId || "your plan", expiry: holder.subscriptionExpiry, trial: isTrialPlan(holder.subscriptionPlanId) }),
      `subscription_${due}`
    );
    holder.subscriptionReminders = { ...(holder.subscriptionReminders || {}), [due]: holder.subscriptionExpiry };
    sent++;
  };
  for (const org of db.organizations) remind(org, org.email, org.name);
  for (const u of db.users) {
    if (u.role === UserRole.AGENT && !u.orgId) remind(u, u.email, u.fullName);
  }
  if (sent > 0) writeDb(db);
  return sent;
}

function generatePropertyStaleEmailHtml(name: string, propertyTitle: string, kind: "reminder" | "paused"): string {
  name = escapeHtml(name);
  propertyTitle = escapeHtml(propertyTitle);
  if (kind === "paused") {
    return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #1a1918;">Listing Paused - Availability Confirmation Needed</h2>
      <p>Dear ${name},</p>
      <p>Your listing <strong>${propertyTitle}</strong> has not had its availability confirmed in over 30 days, so it has been automatically paused and removed from public search results.</p>
      <p>Please log in to your workspace and click "Confirm Still Available" on this listing to reactivate it immediately.</p>
      <p>&mdash; Nerou Finder Listings Team</p>
    </div>`;
  }
  return `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
    <h2 style="color: #1a1918;">Please Confirm Your Listing Is Still Available</h2>
    <p>Dear ${name},</p>
    <p>Your listing <strong>${propertyTitle}</strong> hasn't had its availability confirmed in a while. Please log in to your workspace and click "Confirm Still Available" to keep it fresh and fully visible to buyers and renters.</p>
    <p>If it isn't reconfirmed, it may be shown lower in search results and, if left unconfirmed for 30 days total, automatically paused.</p>
    <p>&mdash; Nerou Finder Listings Team</p>
  </div>`;
}

// Property availability staleness sweep: sends a one-time-per-window "please confirm" reminder
// once a listing crosses 14 days since its last confirmed-available check, and auto-pauses it
// (with a notification email) once it crosses 30 days. The 21-29 day "Availability Unconfirmed"
// public badge and search ranking penalty are computed live from lastConfirmedAvailableDate
// wherever needed (see GET /api/properties and the frontend) rather than stored here. Runs on
// the same interval as the verification document expiry sweep and can also be triggered
// manually for testing.
export function checkPropertyStalenessAndReminders() {
  const db = readDb();
  if (!db.properties || db.properties.length === 0) return;

  const now = Date.now();
  let changed = false;

  for (const prop of db.properties) {
    // Only listings that are actually live (or on their way to being live) carry a freshness
    // clock - a SOLD/RENTED/SUSPENDED/DRAFT listing, or one already PAUSED (whether manually
    // or by this very sweep), has nothing to "confirm" right now.
    if (prop.listingStatus !== ListingStatus.PUBLISHED && prop.listingStatus !== ListingStatus.PENDING_REVIEW) continue;

    const baseline = prop.lastConfirmedAvailableDate || prop.createdDate;
    const baselineTime = Date.parse(baseline);
    if (isNaN(baselineTime)) continue;
    const daysStale = Math.floor((now - baselineTime) / (24 * 60 * 60 * 1000));

    const agent = db.users.find(u => u.id === prop.agentId);

    if (daysStale >= AVAILABILITY_AUTO_PAUSE_DAYS) {
      prop.staleAutoPausedFromStatus = prop.listingStatus;
      prop.listingStatus = ListingStatus.PAUSED;
      changed = true;

      if (agent) {
        sendMockEmail(
          agent.email,
          `[Nerou Finder] Listing Paused - Availability Confirmation Needed: ${prop.title}`,
          generatePropertyStaleEmailHtml(agent.fullName, prop.title, "paused"),
          "listing_stale_paused"
        );
      }
      logAudit("system", "System", UserRole.PLATFORM_ADMIN, "AUTO_PAUSE_STALE_PROPERTY", prop.id, "Property", { title: prop.title, daysStale });
    } else if (
      daysStale >= AVAILABILITY_CONFIRM_DUE_DAYS &&
      (!prop.staleReminderSentDate || Date.parse(prop.staleReminderSentDate) < baselineTime)
    ) {
      prop.staleReminderSentDate = new Date().toISOString();
      changed = true;

      if (agent) {
        sendMockEmail(
          agent.email,
          `[Nerou Finder] Please Confirm Your Listing Is Still Available: ${prop.title}`,
          generatePropertyStaleEmailHtml(agent.fullName, prop.title, "reminder"),
          "listing_stale_reminder"
        );
      }
    }
  }

  if (changed) writeDb(db);
}

// -----------------------------------------------------------------------------
// PARTNER FEED IMPORT
// -----------------------------------------------------------------------------
// Bulk-listing ingestion from real-estate companies that have already agreed (off-platform)
// to share a live inventory feed with Nerou Finder. A FeedSource always belongs to one
// already-onboarded, consenting Organization - a platform admin sets it up on that
// company's behalf after a real agreement, never automatically, and this code never fetches
// any URL except a feedUrl a platform admin explicitly configured for that org. See
// PARTNER_FEED_FORMAT.md at the repo root for the exact JSON shape feedUrl must return.
const FEED_SYNC_MAX_ENTRIES = 500;

interface PartnerFeedEntry {
  externalId?: string;
  title?: string;
  titleAr?: string;
  description?: string;
  descriptionAr?: string;
  propertyType?: string;
  transactionType?: string;
  price?: number;
  currency?: string;
  area?: number;
  bedrooms?: number;
  bathrooms?: number;
  city?: string;
  district?: string;
  images?: string[];
  agentName?: string;
  agentEmail?: string;
  agentPhone?: string;
}

// Validates one raw feed entry against PARTNER_FEED_FORMAT.md. Returns null when valid, or a
// human-readable reason it was skipped - never throws, so one malformed entry can never abort
// the whole sync.
function validatePartnerFeedEntry(entry: any): string | null {
  if (!entry || typeof entry !== "object") return "Entry is not an object.";
  const requiredStrings: (keyof PartnerFeedEntry)[] = ["externalId", "title", "description", "city", "district"];
  for (const field of requiredStrings) {
    if (!entry[field] || typeof entry[field] !== "string" || !entry[field].trim()) {
      return `Missing required field: ${field}`;
    }
  }
  if (!Object.values(PropertyType).includes(entry.propertyType)) {
    return `Unrecognized propertyType: ${entry.propertyType}`;
  }
  if (!Object.values(TransactionType).includes(entry.transactionType)) {
    return `Unrecognized transactionType: ${entry.transactionType}`;
  }
  if (entry.price === undefined || Number.isNaN(Number(entry.price)) || Number(entry.price) < 0) {
    return "Missing or invalid price.";
  }
  if (entry.area === undefined || Number.isNaN(Number(entry.area)) || Number(entry.area) < 0) {
    return "Missing or invalid area.";
  }
  if (entry.bedrooms === undefined || Number.isNaN(Number(entry.bedrooms))) {
    return "Missing or invalid bedrooms.";
  }
  if (entry.bathrooms === undefined || Number.isNaN(Number(entry.bathrooms))) {
    return "Missing or invalid bathrooms.";
  }
  return null;
}

// Builds a fully-valid new Property from one validated feed entry, mirroring the exact same
// field construction POST /api/properties's create branch uses above (listingId generation,
// verificationStatus/listingStatus, qualityScore, priceHistory seed, availability baseline)
// rather than a shortcut that skips fields every other listing on the platform always carries.
function buildPropertyFromFeedEntry(entry: PartnerFeedEntry, feedSource: FeedSource, agentId: string, watermarkedImages?: string[]): Property {
  const nowIso = new Date().toISOString();
  const price = Number(entry.price);
  let qualityScore = 70; // Base score, same formula as POST /api/properties
  if (entry.description && entry.description.length > 100) qualityScore += 10;
  if (entry.images && entry.images.length >= 3) qualityScore += 10;

  return {
    id: `prop-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    listingId: `N-${Math.floor(10000 + Math.random() * 90000)}`,
    title: entry.title!,
    titleAr: entry.titleAr || entry.title,
    description: entry.description!,
    descriptionAr: (entry.descriptionAr && entry.descriptionAr.trim()) ? entry.descriptionAr : entry.description,
    propertyType: entry.propertyType as PropertyType,
    transactionType: entry.transactionType as TransactionType,
    price,
    currency: entry.currency || "QAR",
    area: Number(entry.area),
    sizeUnit: "SQM",
    city: entry.city!,
    district: entry.district!,
    latitude: 25.3,
    longitude: 51.5,
    bedrooms: Number(entry.bedrooms),
    bathrooms: Number(entry.bathrooms),
    furnished: "NO",
    parking: false,
    amenities: [],
    images: watermarkedImages && watermarkedImages.length > 0 ? watermarkedImages : [
      "https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=80"
    ],
    agentId,
    orgId: feedSource.orgId,
    // A partner feed only ever exists for a listing set the consenting company already stands
    // behind - published immediately, same as POST /api/properties does for any other
    // account-gate-cleared listing-creator role.
    verificationStatus: VerificationStatus.APPROVED,
    listingStatus: ListingStatus.PUBLISHED,
    statusChangedDate: nowIso,
    qualityScore,
    createdDate: nowIso,
    updatedDate: nowIso,
    lastConfirmedAvailableDate: nowIso,
    priceHistory: [{ price, date: nowIso.split("T")[0] }],
    sourceFeedId: feedSource.id,
    externalListingId: entry.externalId!,
    isFeedImported: true,
    sourceFeedImageUrls: entry.images
  };
}

// Partner Feed Import: resolves a feed entry's agentEmail to a real, immediately usable
// platform User - creating one if this email hasn't been seen before, or reusing the existing
// user's id otherwise. This is deliberately NOT gated behind an invitation-acceptance step
// (unlike POST /api/organizations/:id/invite, used when an org admin invites someone who
// hasn't agreed to anything): a feed entry's agentEmail belongs to a member of staff at an
// org that has ALREADY consented to this entire integration, so the org itself is vouching
// for its own roster - the same trust boundary any team-based SaaS relies on when an org
// admin bulk-provisions employee accounts (Slack/HubSpot-style), not a stranger being signed
// up without their knowledge. Setting orgId here makes getEffectiveAgentType() resolve them
// as AGENCY_AGENT automatically, exactly like any other agency-invited agent, so their
// listings are attributed to them directly from the very first sync - matching their
// attribution on the source platform - rather than sitting under the org admin until a
// separate acceptance step completes.
function provisionOrFindFeedAgent(
  db: DatabaseState,
  feedSource: FeedSource,
  agentEmail: string,
  agentName: string | undefined,
  agentPhone: string | undefined
): string {
  const existing = db.users.find(u => u.email === agentEmail);
  if (existing) return existing.id;

  const tempPassword = crypto.randomBytes(9).toString("base64url");
  const userId = `user-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
  const newAgent = {
    id: userId,
    email: agentEmail,
    fullName: agentName && agentName.trim() ? agentName.trim() : agentEmail.split("@")[0],
    phone: agentPhone && agentPhone.trim() ? agentPhone.trim() : "Not specified",
    role: UserRole.AGENT,
    agentType: AgentType.AGENCY_AGENT,
    orgId: feedSource.orgId,
    // Vouched for by the org that owns this already-consenting feed integration - approved
    // immediately, same trust level as any other AGENCY_AGENT (never individually gated by
    // the onboarding pipeline - ApplicationStatus/getEffectiveAgentType() only ever gate
    // INDEPENDENT_AGENT/AGENCY_ADMIN/DEVELOPER_ADMIN, never AGENCY_AGENT).
    verificationStatus: VerificationStatus.APPROVED,
    createdDate: new Date().toISOString(),
    password: bcrypt.hashSync(tempPassword, 10),
    referralCode: generateUniqueReferralCode(db)
  };
  db.users.push(newAgent);

  const org = db.organizations.find(o => o.id === feedSource.orgId);
  const orgName = org?.name || "your agency";
  const html = `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
    <h2 style="color: #1a1918;">Your Nerou Finder account is ready</h2>
    <p>${orgName} has added you as an agent on Nerou Finder as part of their automated listing sync. An account has been created for you so your listings are attributed to you directly:</p>
    <p><strong>Email:</strong> ${agentEmail}<br/><strong>Temporary password:</strong> ${tempPassword}</p>
    <p>Log in and change your password from your profile as soon as possible.</p>
  </div>`;
  sendMockEmail(agentEmail, `[Nerou Finder] Your agent account with ${orgName} is ready`, html, "feed_agent_provisioned");

  return userId;
}

// Downloads each external feed image and runs it through the exact same applyWatermark() a
// manually-uploaded property photo gets, returning internal /assets/uploads/ URLs in their
// place. Without this, every Partner Feed Import listing would carry someone else's
// unprotected hotlinked photos while every other listing on the platform is watermarked -
// defeating the whole point of the watermark system for an entire class of listings.
// Best-effort per image: an unreachable URL, a non-2xx response, or a non-image content-type
// falls back to the original external URL rather than failing the whole entry.
async function watermarkFeedImages(urls: string[]): Promise<string[]> {
  const results: string[] = [];
  for (const url of urls) {
    try {
      if (!/^https?:\/\//i.test(url)) {
        results.push(url);
        continue;
      }
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const contentType = response.headers.get("content-type") || "";
      if (!response.ok || !contentType.startsWith("image/")) {
        results.push(url);
        continue;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
      const filename = `feed-${Date.now()}-${Math.random().toString(36).substr(2, 8)}.${ext}`;
      const originalPath = path.join(uploadsDir, "original-" + filename);
      const uploadedPath = path.join(uploadsDir, filename);
      fs.writeFileSync(originalPath, buffer);
      await applyWatermark(originalPath, uploadedPath);
      await generateThumbnail(uploadedPath, path.join(uploadsDir, "thumb-" + filename));
      results.push(`/assets/uploads/${filename}`);
    } catch (err) {
      console.error(`Failed to fetch/watermark feed image ${url}:`, err);
      results.push(url);
    }
  }
  return results;
}

// Runs one sync pass for a single FeedSource: fetches feedUrl, validates it's a JSON array,
// upserts Property records matched by (sourceFeedId, externalListingId), and resolves any
// newly-seen agentEmail to a real, immediately-active agent account via
// provisionOrFindFeedAgent() (see its own comment for why this bypasses the normal invitation
// flow). Never throws: any failure (network, parse, missing org admin) is captured onto the
// FeedSource itself (status: ERROR + lastError)
// so the scheduled sweep below can isolate it per-source and keep going for every other feed.
// `actor` attributes the audit log entry - the triggering platform admin for a manual
// sync-now call, or left undefined (logged as "system") for the scheduled sweep.
export async function syncFeedSource(
  feedSourceId: string,
  appUrl: string,
  actor?: { id: string; name: string; role: UserRole }
): Promise<{ feedSource: FeedSource; log: string[] }> {
  const db = readDb();
  if (!db.feedSources) db.feedSources = [];
  const feedSource = db.feedSources.find(f => f.id === feedSourceId);
  if (!feedSource) throw new Error("Feed source not found.");

  const auditActorId = actor?.id || "system";
  const auditActorName = actor?.name || "System";
  const auditActorRole = actor?.role || UserRole.PLATFORM_ADMIN;

  const log: string[] = [];
  const stats = { imported: 0, updated: 0, skipped: 0, errors: 0 };

  let entries: any[];
  try {
    const response = await fetch(feedSource.feedUrl, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Feed responded with HTTP ${response.status}`);
    const parsed = await response.json();
    if (!Array.isArray(parsed)) throw new Error("Feed did not return a JSON array.");
    entries = parsed;
  } catch (err: any) {
    feedSource.status = "ERROR";
    feedSource.lastError = `Failed to fetch/parse feed: ${err?.message || String(err)}`;
    feedSource.lastSyncDate = new Date().toISOString();
    writeDb(db);
    logAudit(auditActorId, auditActorName, auditActorRole, "FEED_SOURCE_SYNC_FAILED", feedSource.id, "FeedSource", { error: feedSource.lastError });
    return { feedSource, log: [feedSource.lastError] };
  }

  let truncated = false;
  if (entries.length > FEED_SYNC_MAX_ENTRIES) {
    truncated = true;
    log.push(`Feed returned ${entries.length} entries - truncated to the first ${FEED_SYNC_MAX_ENTRIES} (safety cap).`);
    entries = entries.slice(0, FEED_SYNC_MAX_ENTRIES);
  }

  // Every imported listing is attributed to the feed's owning org's own admin account - a feed
  // entry never carries a real platform user id, only free-text agent contact info (handled
  // separately below via invitation, never a direct account creation).
  const orgAdmin = db.users.find(
    u => u.orgId === feedSource.orgId && (u.role === UserRole.AGENCY_ADMIN || u.role === UserRole.DEVELOPER_ADMIN)
  );
  if (!orgAdmin) {
    feedSource.status = "ERROR";
    feedSource.lastError = "No AGENCY_ADMIN/DEVELOPER_ADMIN user found for this feed's organization - cannot attribute imported listings.";
    feedSource.lastSyncDate = new Date().toISOString();
    writeDb(db);
    logAudit(auditActorId, auditActorName, auditActorRole, "FEED_SOURCE_SYNC_FAILED", feedSource.id, "FeedSource", { error: feedSource.lastError });
    return { feedSource, log: [feedSource.lastError] };
  }

  for (const rawEntry of entries) {
    const validationError = validatePartnerFeedEntry(rawEntry);
    if (validationError) {
      stats.errors++;
      log.push(`Skipped entry (externalId: ${rawEntry?.externalId ?? "unknown"}): ${validationError}`);
      continue;
    }
    const entry = rawEntry as PartnerFeedEntry;

    // Resolve (or provision) the listing's real agent BEFORE building/updating the property,
    // so it's attributed to the correct individual agent from the very first sync - matching
    // their attribution on the source platform - rather than defaulting to the org admin.
    // Falls back to the org admin only when the entry carries no agent contact info at all.
    const entryAgentId =
      entry.agentEmail && typeof entry.agentEmail === "string" && entry.agentEmail.trim()
        ? provisionOrFindFeedAgent(db, feedSource, entry.agentEmail.trim(), entry.agentName, entry.agentPhone)
        : orgAdmin.id;

    const existingIdx = db.properties.findIndex(
      p => p.sourceFeedId === feedSource.id && p.externalListingId === entry.externalId
    );

    if (existingIdx !== -1) {
      // Update in place. agentId IS allowed to move here (unlike POST /api/properties's own
      // edit branch, where ownership is immutable) because the source of truth for who
      // represents this listing is the feed itself, not a manual dashboard edit - if the
      // partner's system reassigns a listing to a different agent, the next sync should
      // reflect that. orgId never changes (a feed is permanently scoped to one org).
      const existing = db.properties[existingIdx];
      const price = Number(entry.price);
      const priceHistory = [...existing.priceHistory];
      if (existing.price !== price) {
        priceHistory.push({ price, date: new Date().toISOString().split("T")[0] });
      }

      // Only re-download/re-watermark images when the partner's feed actually changed them
      // since the last sync - comparing against sourceFeedImageUrls (the raw URLs last seen),
      // not `images` itself (which already holds our own local watermarked copies).
      const imagesChanged = entry.images && entry.images.length > 0 &&
        JSON.stringify(entry.images) !== JSON.stringify(existing.sourceFeedImageUrls);
      const resolvedImages = imagesChanged ? await watermarkFeedImages(entry.images!) : undefined;

      db.properties[existingIdx] = {
        ...existing,
        title: entry.title!,
        titleAr: entry.titleAr || entry.title,
        description: entry.description!,
        descriptionAr: (entry.descriptionAr && entry.descriptionAr.trim()) ? entry.descriptionAr : entry.description,
        propertyType: entry.propertyType as PropertyType,
        transactionType: entry.transactionType as TransactionType,
        price,
        currency: entry.currency || existing.currency,
        area: Number(entry.area),
        city: entry.city!,
        district: entry.district!,
        bedrooms: Number(entry.bedrooms),
        bathrooms: Number(entry.bathrooms),
        images: resolvedImages || existing.images,
        sourceFeedImageUrls: imagesChanged ? entry.images : existing.sourceFeedImageUrls,
        agentId: entryAgentId,
        priceHistory,
        updatedDate: new Date().toISOString()
      };
      stats.updated++;
    } else {
      const watermarkedImages = entry.images && entry.images.length > 0
        ? await watermarkFeedImages(entry.images)
        : undefined;
      const newProp = buildPropertyFromFeedEntry(entry, feedSource, entryAgentId, watermarkedImages);
      db.properties.unshift(newProp);
      stats.imported++;
    }
  }

  feedSource.status = "ACTIVE";
  feedSource.lastError = undefined;
  feedSource.lastSyncDate = new Date().toISOString();
  feedSource.lastSyncStats = stats;
  writeDb(db);

  logAudit(auditActorId, auditActorName, auditActorRole, "FEED_SOURCE_SYNC", feedSource.id, "FeedSource", { ...stats, truncated, feedUrl: feedSource.feedUrl });

  return { feedSource, log };
}

// Scheduled sweep: syncs every ACTIVE FeedSource sequentially, isolating failures per-source
// (via syncFeedSource's own internal try/catch) so one bad feed never blocks the rest or
// crashes the whole sweep. Mirrors the interval-job pattern of
// checkDocumentExpiryAndReminders/checkPropertyStalenessAndReminders above.
export async function runFeedSourceSyncSweep(): Promise<void> {
  const db = readDb();
  if (!db.feedSources || db.feedSources.length === 0) return;
  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const activeSources = db.feedSources.filter(f => f.status === "ACTIVE");
  for (const fs of activeSources) {
    try {
      await syncFeedSource(fs.id, appUrl);
    } catch (err: any) {
      console.error(`Feed source sync sweep: unexpected error syncing ${fs.id}:`, err);
    }
  }
}

// Create a new partner feed source (platform admin only, gated by the /api/admin
// authMiddleware/requireRole([PLATFORM_ADMIN]) applied above - never re-checked here).
// -----------------------------------------------------------------------------
// AGENT SELF-SERVICE IMPORT: a file the agent uploads, or a feed link the agent connects
// -----------------------------------------------------------------------------
// The agent's own listings, from their spreadsheet (CSV) or their own feed (JSON or XML): each record is read by
// src/lib/listingImport.ts, and the listings are created (or updated, matched by the agent's own reference) as the agent's own,
// by default as DRAFTS to review. Publishing straight away follows the same rule as adding a listing by hand (an independent
// agent needs an approved authorization letter) and only applies to listings with everything needed to publish. Photos are
// downloaded afterwards in the background through the same watermark as an uploaded photo. Links are fetched only through
// src/lib/safeFetch.ts, which refuses anything that is not on the public internet.
const publicLookup: Lookup = async host => dnsLookup(host, { all: true });
const IMPORT_ROLES: string[] = [UserRole.AGENT, UserRole.AGENCY_ADMIN, UserRole.DEVELOPER_ADMIN, UserRole.PLATFORM_ADMIN];
const importSourceId = (userId: string) => `agent-import:${userId}`;

function importPublishBlock(db: DatabaseState, actor: DatabaseState["users"][number]): string | null {
  if (actor.role === UserRole.AGENT && getEffectiveAgentType(actor) === AgentType.INDEPENDENT_AGENT) {
    const letter = (db.verificationDocuments || []).find(d => d.userId === actor.id && d.documentType === DocumentType.AGENCY_AUTHORIZATION_LETTER);
    if (!letter || letter.status !== DocumentStatus.APPROVED) {
      return "Your Agency Authorization Letter must be approved before listings can be published, so they were saved as drafts.";
    }
  }
  return null;
}

interface ImportApplied { created: number; updated: number; drafts: number; published: number; photoIds: string[] }

function applyImportedListings(db: DatabaseState, actor: DatabaseState["users"][number], listings: ImportedListing[], publish: boolean): ImportApplied {
  const source = importSourceId(actor.id);
  const out: ImportApplied = { created: 0, updated: 0, drafts: 0, published: 0, photoIds: [] };
  const nowIso = new Date().toISOString();
  const today = nowIso.split("T")[0];
  let n = 0;
  for (const l of listings) {
    const existing = db.properties.find(p => p.sourceFeedId === source && p.externalListingId === l.externalId && p.agentId === actor.id);
    const furnished = l.furnishing === "FULLY_FURNISHED" ? "YES" : l.furnishing === "SEMI_FURNISHED" ? "PARTLY" : "NO";
    if (existing) {
      const priceHistory = [...existing.priceHistory];
      if (existing.price !== l.price) priceHistory.push({ price: l.price, date: today });
      const photosChanged = l.images.length > 0 && JSON.stringify(l.images) !== JSON.stringify(existing.sourceFeedImageUrls);
      Object.assign(existing, {
        title: l.title, titleAr: l.titleAr || existing.titleAr || l.title,
        description: l.description, descriptionAr: l.descriptionAr || existing.descriptionAr || l.description,
        propertyType: l.propertyType, transactionType: l.transactionType === "FOR_RENT" ? TransactionType.FOR_RENT : TransactionType.FOR_SALE,
        price: l.price, area: l.area > 0 ? l.area : existing.area,
        bedrooms: l.bedrooms ?? existing.bedrooms, bathrooms: l.bathrooms ?? existing.bathrooms,
        city: l.city, district: l.district, furnished, furnishingStatus: l.furnishing ?? existing.furnishingStatus,
        priceHistory, updatedDate: nowIso,
        ...(photosChanged ? { sourceFeedImageUrls: l.images, importPhotos: "PENDING" as const } : {})
      });
      if (photosChanged) out.photoIds.push(existing.id);
      out.updated++;
      continue;
    }
    const goLive = publish && l.complete;
    let qualityScore = 70;
    if (l.description.length > 100) qualityScore += 10;
    if (l.images.length >= 3) qualityScore += 10;
    const id = `prop-${Date.now()}-${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const prop: Property = {
      id,
      listingId: `N-${Math.floor(10000 + Math.random() * 90000)}`,
      title: l.title, titleAr: l.titleAr || l.title,
      description: l.description, descriptionAr: l.descriptionAr || l.description,
      propertyType: l.propertyType as PropertyType,
      transactionType: l.transactionType === "FOR_RENT" ? TransactionType.FOR_RENT : TransactionType.FOR_SALE,
      price: l.price, currency: "QAR",
      ...(l.transactionType === "FOR_RENT" ? { rentalPeriod: "MONTHLY" as const } : {}),
      area: l.area, sizeUnit: "SQM",
      city: l.city, district: l.district,
      ...PLACEHOLDER_PIN, exactLocation: false,
      bedrooms: l.bedrooms ?? 0, bathrooms: l.bathrooms ?? 0,
      furnished, furnishingStatus: l.furnishing,
      parking: false, amenities: [],
      images: ["https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=80"],
      agentId: actor.id,
      orgId: actor.orgId || undefined,
      verificationStatus: goLive ? VerificationStatus.APPROVED : VerificationStatus.PENDING,
      listingStatus: goLive ? ListingStatus.PUBLISHED : ListingStatus.DRAFT,
      statusChangedDate: nowIso,
      qualityScore,
      createdDate: nowIso, updatedDate: nowIso, lastConfirmedAvailableDate: nowIso,
      priceHistory: [{ price: l.price, date: today }],
      sourceFeedId: source, externalListingId: l.externalId, isFeedImported: true,
      sourceFeedImageUrls: l.images,
      ...(l.images.length > 0 ? { importPhotos: "PENDING" as const } : {}),
      ...(l.complete ? {} : { importIncomplete: true })
    } as Property;
    db.properties.unshift(prop);
    out.created++;
    if (goLive) out.published++; else out.drafts++;
    if (l.images.length > 0) out.photoIds.push(id);
  }
  return out;
}

// Photos are fetched one listing at a time, one import after another, so a big import never starves the server.
let photoChain: Promise<void> = Promise.resolve();
function queueImportedPhotos(ids: string[]) {
  if (ids.length === 0) return;
  photoChain = photoChain.then(() => processImportedPhotos(ids)).catch(err => console.error("Imported photo processing failed:", err));
}

async function processImportedPhotos(ids: string[]) {
  for (const id of ids) {
    const urls = (readDb().properties.find(p => p.id === id)?.sourceFeedImageUrls || []).slice(0, IMPORT_MAX_IMAGES);
    const done: string[] = [];
    for (const url of urls) {
      try {
        const r = await fetchPublic(url, { lookup: publicLookup, maxBytes: 8 * 1024 * 1024, timeoutMs: 15000 });
        if (r.status < 200 || r.status >= 300 || !r.contentType.startsWith("image/")) continue;
        const ext = r.contentType.includes("png") ? "png" : r.contentType.includes("webp") ? "webp" : "jpg";
        const filename = `import-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
        const originalPath = path.join(uploadsDir, "original-" + filename);
        const uploadedPath = path.join(uploadsDir, filename);
        fs.writeFileSync(originalPath, r.body);
        await applyWatermark(originalPath, uploadedPath);
        await generateThumbnail(uploadedPath, path.join(uploadsDir, "thumb-" + filename));
        done.push(`/assets/uploads/${filename}`);
      } catch (err) {
        if (!(err instanceof UnsafeUrlError)) console.error(`Could not fetch/watermark imported photo ${url}:`, err);
      }
    }
    const db = readDb();
    const p = db.properties.find(x => x.id === id);
    if (!p) continue;
    if (done.length > 0) { p.images = done; p.importPhotos = done.length === urls.length ? "DONE" : "PARTIAL"; }
    else p.importPhotos = "FAILED";
    p.updatedDate = new Date().toISOString();
    writeDb(db);
  }
}

function importActor(req: express.Request, db: DatabaseState) {
  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  return actor && IMPORT_ROLES.includes(actor.role) ? actor : null;
}

function buildImportPreview(db: DatabaseState, actor: DatabaseState["users"][number], content: string) {
  const read = readImportContent(content, (db.locations || []) as never);
  const have = new Set(db.properties.filter(p => p.agentId === actor.id && p.sourceFeedId === importSourceId(actor.id)).map(p => p.externalListingId));
  const items = read.listings.map(l => ({
    externalId: l.externalId, title: l.title, transactionType: l.transactionType, propertyType: l.propertyType, price: l.price, area: l.area,
    bedrooms: l.bedrooms, district: l.district, city: l.city, complete: l.complete, notes: l.notes, photos: l.images.length,
    action: have.has(l.externalId) ? ("update" as const) : ("create" as const)
  }));
  return {
    format: read.format, total: read.total, truncated: read.truncated, skipped: read.skipped,
    counts: {
      create: items.filter(i => i.action === "create").length,
      update: items.filter(i => i.action === "update").length,
      complete: items.filter(i => i.complete).length,
      incomplete: items.filter(i => !i.complete).length,
      photos: items.reduce((s, i) => s + i.photos, 0)
    },
    items: items.slice(0, 60),
    publishBlock: importPublishBlock(db, actor)
  };
}

const importRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  message: { error: "Too many imports. Please try again in a few minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});
// the file arrives as plain text so it can be bigger than an ordinary JSON request
const importText = express.text({ type: ["text/plain", "text/csv"], limit: IMPORT_MAX_BYTES });

async function fetchFeedText(url: string): Promise<string> {
  let r;
  try {
    r = await fetchPublic(url, { lookup: publicLookup, maxBytes: IMPORT_MAX_BYTES, timeoutMs: 20000 });
  } catch (e) {
    throw new Error(e instanceof UnsafeUrlError ? e.message : "We could not reach that link.");
  }
  if (r.status < 200 || r.status >= 300) throw new Error(`That link answered with an error (${r.status}).`);
  return r.body.toString("utf8");
}

app.post("/api/listings/import/preview", authMiddleware, importRateLimiter, importText, (req, res) => {
  const db = readDb();
  const actor = importActor(req, db);
  if (!actor) return res.status(403).json({ error: "Your account type cannot import listings." });
  try {
    res.json(buildImportPreview(db, actor, typeof req.body === "string" ? req.body : ""));
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "We could not read that file." });
  }
});

app.post("/api/listings/import/commit", authMiddleware, importRateLimiter, importText, (req, res) => {
  const db = readDb();
  const actor = importActor(req, db);
  if (!actor) return res.status(403).json({ error: "Your account type cannot import listings." });
  let read;
  try {
    read = readImportContent(typeof req.body === "string" ? req.body : "", (db.locations || []) as never);
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || "We could not read that file." });
  }
  const block = importPublishBlock(db, actor);
  const wantsPublish = req.query.publish === "1";
  const applied = applyImportedListings(db, actor, read.listings, wantsPublish && !block);
  writeDb(db);
  logAudit(actor.id, actor.fullName, actor.role, "IMPORT_LISTINGS", actor.id, "User", { source: "file", format: read.format, created: applied.created, updated: applied.updated, drafts: applied.drafts, published: applied.published, skipped: read.skipped.length });
  queueImportedPhotos(applied.photoIds);
  res.json({ created: applied.created, updated: applied.updated, drafts: applied.drafts, published: applied.published, skipped: read.skipped, photosQueued: applied.photoIds.length, publishBlocked: wantsPublish && block ? block : null });
});

app.post("/api/listings/import/feed-preview", authMiddleware, importRateLimiter, async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  if (!url) return res.status(400).json({ error: "Paste the link of your feed." });
  try {
    const content = await fetchFeedText(url);
    const db = readDb();
    const actor = importActor(req, db);
    if (!actor) return res.status(403).json({ error: "Your account type cannot import listings." });
    res.json(buildImportPreview(db, actor, content));
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "We could not read that feed." });
  }
});

/** Reads the agent's connected feed now and applies it. Never throws: a failure is stored on the feed for the agent to see. */
export async function syncAgentFeed(userId: string): Promise<{ ok: true; created: number; updated: number; drafts: number; skipped: number } | { ok: false; error: string }> {
  const first = readDb().users.find(u => u.id === userId);
  if (!first?.listingFeed?.active) return { ok: false, error: "No feed is connected." };
  const fail = (message: string) => {
    const db = readDb();
    const u = db.users.find(x => x.id === userId);
    if (u?.listingFeed) { u.listingFeed.lastError = message; u.listingFeed.lastSyncDate = new Date().toISOString(); writeDb(db); }
    return { ok: false as const, error: message };
  };
  let content: string;
  try { content = await fetchFeedText(first.listingFeed.url); } catch (e: any) { return fail(e?.message || "We could not read the feed."); }
  // the state may have changed while we waited for the network: read it again
  const db = readDb();
  const user = db.users.find(u => u.id === userId);
  if (!user?.listingFeed?.active) return { ok: false, error: "No feed is connected." };
  let read;
  try { read = readImportContent(content, (db.locations || []) as never); } catch (e: any) { return fail(e?.message || "We could not read the feed."); }
  // an empty or unusable feed must never change anything (a broken export would otherwise look like "nothing changed")
  if (read.listings.length === 0) return fail("The feed has no usable listings, so nothing was changed.");
  const block = importPublishBlock(db, user);
  const applied = applyImportedListings(db, user, read.listings, user.listingFeed.autoPublish && !block);
  user.listingFeed.lastSyncDate = new Date().toISOString();
  user.listingFeed.lastError = undefined;
  user.listingFeed.lastSyncStats = { created: applied.created, updated: applied.updated, drafts: applied.drafts, skipped: read.skipped.length };
  writeDb(db);
  logAudit(user.id, user.fullName, user.role, "IMPORT_LISTINGS", user.id, "User", { source: "feed", format: read.format, created: applied.created, updated: applied.updated, drafts: applied.drafts, published: applied.published, skipped: read.skipped.length });
  queueImportedPhotos(applied.photoIds);
  return { ok: true, created: applied.created, updated: applied.updated, drafts: applied.drafts, skipped: read.skipped.length };
}

export async function runAgentFeedSweep(): Promise<void> {
  const ids = readDb().users.filter(u => u.listingFeed?.active).map(u => u.id).slice(0, 200);
  for (const id of ids) {
    try { await syncAgentFeed(id); } catch (err) { console.error(`Agent feed sweep: unexpected error for ${id}:`, err); }
  }
}

// Publishes every imported draft that has everything it needs (the ones the agent has not had to complete are still marked incomplete).
app.post("/api/listings/publish-imported", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = importActor(req, db);
  if (!actor) return res.status(403).json({ error: "Your account type cannot import listings." });
  const block = importPublishBlock(db, actor);
  if (block) return res.status(403).json({ error: block });
  const nowIso = new Date().toISOString();
  let published = 0;
  let waiting = 0;
  for (const p of db.properties) {
    if (p.agentId !== actor.id || !p.isFeedImported || p.listingStatus !== ListingStatus.DRAFT) continue;
    if (p.importIncomplete || !(p.area > 0)) { waiting++; continue; }
    p.listingStatus = ListingStatus.PUBLISHED;
    p.verificationStatus = VerificationStatus.APPROVED;
    p.statusChangedDate = nowIso;
    p.updatedDate = nowIso;
    p.lastConfirmedAvailableDate = nowIso;
    published++;
  }
  if (published > 0) { writeDb(db); logAudit(actor.id, actor.fullName, actor.role, "PUBLISH_IMPORTED_LISTINGS", actor.id, "User", { published, waiting }); }
  res.json({ published, waiting });
});

app.get("/api/me/listing-feed", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = importActor(req, db);
  if (!actor) return res.status(403).json({ error: "Your account type cannot import listings." });
  res.json({ feed: actor.listingFeed || null, publishBlock: importPublishBlock(db, actor) });
});

app.put("/api/me/listing-feed", authMiddleware, importRateLimiter, async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  if (!/^https:\/\//i.test(url) || url.length > 500) return res.status(400).json({ error: "Paste the https link of your feed." });
  const db = readDb();
  const actor = importActor(req, db);
  if (!actor) return res.status(403).json({ error: "Your account type cannot import listings." });
  actor.listingFeed = { url, active: true, autoPublish: req.body?.autoPublish === true, connectedDate: new Date().toISOString() };
  writeDb(db);
  const result = await syncAgentFeed(actor.id);
  const fresh = readDb().users.find(u => u.id === actor.id);
  if ("error" in result) return res.status(400).json({ error: result.error, feed: fresh?.listingFeed || null });
  res.json({ feed: fresh?.listingFeed || null, result });
});

app.post("/api/me/listing-feed/sync", authMiddleware, importRateLimiter, async (req, res) => {
  const actor = importActor(req, readDb());
  if (!actor) return res.status(403).json({ error: "Your account type cannot import listings." });
  const result = await syncAgentFeed(actor.id);
  const fresh = readDb().users.find(u => u.id === actor.id);
  if ("error" in result) return res.status(400).json({ error: result.error, feed: fresh?.listingFeed || null });
  res.json({ feed: fresh?.listingFeed || null, result });
});

// Disconnecting stops the reading; the listings that came in stay where they are.
app.delete("/api/me/listing-feed", authMiddleware, (req, res) => {
  const db = readDb();
  const actor = importActor(req, db);
  if (!actor) return res.status(403).json({ error: "Your account type cannot import listings." });
  actor.listingFeed = undefined;
  writeDb(db);
  res.json({ success: true });
});

app.post("/api/admin/feed-sources", (req, res) => {
  const { orgId, name, feedUrl } = req.body;
  if (!orgId || !name || !feedUrl) {
    return res.status(400).json({ error: "orgId, name, and feedUrl are required." });
  }
  if (typeof feedUrl !== "string" || !/^https?:\/\//i.test(feedUrl)) {
    return res.status(400).json({ error: "feedUrl must be a valid http(s) URL." });
  }

  const db = readDb();
  const org = db.organizations.find(o => o.id === orgId);
  if (!org) return res.status(400).json({ error: "orgId does not reference a real organization." });
  // A FeedSource may only belong to a real, already-onboarded org - Organization.type only
  // ever takes AGENCY or DEVELOPER, so this simply confirms the org actually exists (mirrors
  // the org-existence/org-type checks used elsewhere in this file, e.g. the
  // OrganizationType.DEVELOPER project-authorization checks above).
  if (org.type !== OrganizationType.AGENCY && org.type !== OrganizationType.DEVELOPER) {
    return res.status(400).json({ error: "orgId must reference an AGENCY or DEVELOPER organization." });
  }

  const actor = getAuditActor(req);
  if (!db.feedSources) db.feedSources = [];
  const feedSource: FeedSource = {
    id: `feed-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    orgId,
    name,
    feedUrl,
    status: "ACTIVE",
    createdByUserId: actor.id,
    createdDate: new Date().toISOString()
  };
  db.feedSources.push(feedSource);
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "CREATE_FEED_SOURCE", feedSource.id, "FeedSource", { orgId, name, feedUrl });

  res.json({ success: true, feedSource });
});

// List all partner feed sources, each carrying its own latest lastSyncStats.
app.get("/api/admin/feed-sources", (req, res) => {
  const db = readDb();
  res.json(db.feedSources || []);
});

// Pause/resume a feed, or edit its name/feedUrl.
app.patch("/api/admin/feed-sources/:id", (req, res) => {
  const { id } = req.params;
  const { status, name, feedUrl } = req.body;
  const db = readDb();
  if (!db.feedSources) db.feedSources = [];
  const feedSource = db.feedSources.find(f => f.id === id);
  if (!feedSource) return res.status(404).json({ error: "Feed source not found." });

  if (status !== undefined) {
    if (status !== "ACTIVE" && status !== "PAUSED" && status !== "ERROR") {
      return res.status(400).json({ error: "Invalid status." });
    }
    feedSource.status = status;
  }
  if (name !== undefined) feedSource.name = name;
  if (feedUrl !== undefined) {
    if (typeof feedUrl !== "string" || !/^https?:\/\//i.test(feedUrl)) {
      return res.status(400).json({ error: "feedUrl must be a valid http(s) URL." });
    }
    feedSource.feedUrl = feedUrl;
  }

  writeDb(db);
  const actor = getAuditActor(req);
  logAudit(actor.id, actor.name, actor.role, "UPDATE_FEED_SOURCE", feedSource.id, "FeedSource", { status, name, feedUrl });

  res.json({ success: true, feedSource });
});

// Manually trigger an immediate synchronous sync (the admin UI's "Sync Now" button) and
// return the resulting stats/errors.
app.post("/api/admin/feed-sources/:id/sync-now", async (req, res) => {
  const { id } = req.params;
  const db = readDb();
  if (!db.feedSources || !db.feedSources.some(f => f.id === id)) {
    return res.status(404).json({ error: "Feed source not found." });
  }
  const actor = getAuditActor(req);
  const appUrl = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
  try {
    const { feedSource, log } = await syncFeedSource(id, appUrl, actor);
    res.json({ success: true, feedSource, log });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to sync feed source." });
  }
});

// Ad Campaigns (Monetization)
app.get("/api/campaigns", (req, res) => {
  const db = readDb();
  res.json(db.campaigns);
});

app.post("/api/campaigns", authMiddleware, (req, res) => {
  const db = readDb();
  const campData = req.body;
  const id = `camp-${Date.now()}`;

  if (campData.budget !== undefined && Number(campData.budget) < 0) {
    return res.status(400).json({ error: "Campaign budget cannot be negative." });
  }

  const authReq = req as AuthenticatedRequest;
  const actorId = authReq.user?.id || "unknown";
  const actorName = authReq.user?.fullName || "Agency Admin";
  const actorRole = authReq.user?.role || UserRole.AGENCY_ADMIN;

  // orgId always comes from the actor's own org, never from the client body - otherwise
  // any authenticated account could spam another org's campaign list by supplying its id.
  const actorUser = db.users.find(u => u.id === actorId);
  const isPlatformAdmin = actorRole === UserRole.PLATFORM_ADMIN || actorRole === UserRole.SUPER_ADMIN;
  const resolvedOrgId = isPlatformAdmin ? (campData.orgId || actorUser?.orgId) : actorUser?.orgId;
  if (!resolvedOrgId) {
    return res.status(403).json({ error: "You must belong to an organization to create an ad campaign." });
  }

  const newCampaign: AdCampaign = {
    id,
    orgId: resolvedOrgId,
    propertyId: campData.propertyId,
    projectId: campData.projectId,
    type: campData.type || "FEATURED_LISTING",
    budget: Number(campData.budget),
    startDate: campData.startDate || new Date().toISOString().split("T")[0],
    endDate: campData.endDate,
    status: "PENDING_REVIEW",
    metrics: {
      impressions: 0,
      clicks: 0,
      saves: 0,
      leads: 0,
      spend: 0
    },
    createdDate: new Date().toISOString()
  };

  db.campaigns.unshift(newCampaign);
  writeDb(db);

  logAudit(
    actorId,
    actorName,
    actorRole,
    "CREATE_AD_CAMPAIGN",
    id,
    "AdCampaign",
    { type: newCampaign.type, budget: newCampaign.budget }
  );

  res.json(newCampaign);
});

// FIX 6: campaign owner-only ops (Edit/Pause/Resume/Delete) - the campaign flow previously
// had no way to do any of these; only self-service ad-boosts (a separate flow) supported
// pause/resume-equivalent lifecycle actions.
function requireCampaignOwner(req: express.Request, res: express.Response, campaign: AdCampaign | undefined): boolean {
  if (!campaign) {
    res.status(404).json({ error: "Campaign not found" });
    return false;
  }
  const authReq = req as AuthenticatedRequest;
  const actor = readDb().users.find(u => u.id === authReq.user?.id);
  const isOwnerOrgAdmin = !!actor?.orgId && actor.orgId === campaign.orgId &&
    (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  const isPlatformAdmin = actor?.role === UserRole.PLATFORM_ADMIN || actor?.role === UserRole.SUPER_ADMIN;
  if (!isOwnerOrgAdmin && !isPlatformAdmin) {
    res.status(403).json({ error: "You are not authorized to manage this campaign." });
    return false;
  }
  return true;
}

app.put("/api/campaigns/:id", authMiddleware, (req, res) => {
  const db = readDb();
  const campaign = db.campaigns.find(c => c.id === req.params.id);
  if (!requireCampaignOwner(req, res, campaign)) return;

  const { budget, endDate, type } = req.body as { budget?: number; endDate?: string; type?: string };
  if (budget !== undefined) {
    if (Number(budget) < 0) return res.status(400).json({ error: "Campaign budget cannot be negative." });
    campaign!.budget = Number(budget);
  }
  if (endDate !== undefined) campaign!.endDate = endDate;
  if (type !== undefined) campaign!.type = type as AdCampaign["type"];
  writeDb(db);

  const authReq = req as AuthenticatedRequest;
  logAudit(authReq.user?.id || "unknown", authReq.user?.fullName || "Agency Admin", (authReq.user?.role as UserRole) || UserRole.AGENCY_ADMIN, "UPDATE_AD_CAMPAIGN", campaign!.id, "AdCampaign", { budget, endDate, type });

  res.json(campaign);
});

app.post("/api/campaigns/:id/pause", authMiddleware, (req, res) => {
  const db = readDb();
  const campaign = db.campaigns.find(c => c.id === req.params.id);
  if (!requireCampaignOwner(req, res, campaign)) return;
  if (campaign!.status !== "ACTIVE") return res.status(400).json({ error: "Only an active campaign can be paused." });

  campaign!.status = "PAUSED";
  writeDb(db);

  const authReq = req as AuthenticatedRequest;
  logAudit(authReq.user?.id || "unknown", authReq.user?.fullName || "Agency Admin", (authReq.user?.role as UserRole) || UserRole.AGENCY_ADMIN, "PAUSE_AD_CAMPAIGN", campaign!.id, "AdCampaign", {});

  res.json(campaign);
});

app.post("/api/campaigns/:id/resume", authMiddleware, (req, res) => {
  const db = readDb();
  const campaign = db.campaigns.find(c => c.id === req.params.id);
  if (!requireCampaignOwner(req, res, campaign)) return;
  if (campaign!.status !== "PAUSED") return res.status(400).json({ error: "Only a paused campaign can be resumed." });

  campaign!.status = "ACTIVE";
  writeDb(db);

  const authReq = req as AuthenticatedRequest;
  logAudit(authReq.user?.id || "unknown", authReq.user?.fullName || "Agency Admin", (authReq.user?.role as UserRole) || UserRole.AGENCY_ADMIN, "RESUME_AD_CAMPAIGN", campaign!.id, "AdCampaign", {});

  res.json(campaign);
});

app.delete("/api/campaigns/:id", authMiddleware, (req, res) => {
  const db = readDb();
  const campaign = db.campaigns.find(c => c.id === req.params.id);
  if (!requireCampaignOwner(req, res, campaign)) return;

  db.campaigns = db.campaigns.filter(c => c.id !== req.params.id);
  writeDb(db);

  const authReq = req as AuthenticatedRequest;
  logAudit(authReq.user?.id || "unknown", authReq.user?.fullName || "Agency Admin", (authReq.user?.role as UserRole) || UserRole.AGENCY_ADMIN, "DELETE_AD_CAMPAIGN", req.params.id, "AdCampaign", {});

  res.json({ success: true });
});

app.post("/api/admin/campaigns/review", (req, res) => {
  const { campaignId, status } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  const idx = db.campaigns.findIndex(c => c.id === campaignId);
  if (idx === -1) return res.status(404).json({ error: "Campaign not found" });

  db.campaigns[idx].status = status;
  writeDb(db);

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "REVIEW_AD_CAMPAIGN",
    campaignId,
    "AdCampaign",
    { status }
  );

  res.json({ success: true, campaign: db.campaigns[idx] });
});

// -----------------------------------------------------------------------------
// SELF-SERVICE AD BOOSTS & BILLING LEDGER (independent of the campaign-based
// FEATURED_LISTING admin-approval flow above, which is left untouched)
// -----------------------------------------------------------------------------

function getCurrentBillingPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

// Post-Campaign ROI Report: computed live (no schema change / no settle-time write needed) so
// it's always accurate for the current state of the property's views/leads, whether the charge
// is settled yet or not. "Before" window is the 7 days immediately preceding the boost; the
// "during" window runs from the charge's createdDate through its settledDate (or now, if the
// billing period hasn't been settled yet). Views are summed from Property.viewsByDay (see FIX 8
// real view tracking, POST /api/properties/:id/view) which is keyed by "YYYY-MM-DD".
function computeAdChargeRoi(charge: AdCharge, db: DatabaseState): {
  viewsBefore: number;
  viewsDuring: number;
  leadsGenerated: number;
  costPerLead: number | null;
} {
  const property = db.properties.find(p => p.id === charge.propertyId);
  const boostStart = new Date(charge.createdDate);
  const boostEnd = charge.settledDate ? new Date(charge.settledDate) : new Date();
  const preStart = new Date(boostStart.getTime() - 7 * 24 * 60 * 60 * 1000);

  const sumViewsInRange = (from: Date, to: Date): number => {
    if (!property?.viewsByDay) return 0;
    let total = 0;
    for (const [dateStr, count] of Object.entries(property.viewsByDay)) {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) continue;
      if (d >= from && d <= to) total += count;
    }
    return total;
  };

  const viewsBefore = sumViewsInRange(preStart, boostStart);
  const viewsDuring = sumViewsInRange(boostStart, boostEnd);

  const leadsGenerated = db.leads.filter(l => {
    if (l.addedManually) return false; // only inquiries the platform actually generated
    if (l.propertyId !== charge.propertyId) return false;
    const created = new Date(l.createdDate);
    if (isNaN(created.getTime())) return false;
    return created >= boostStart && created <= boostEnd;
  }).length;

  const costPerLead = leadsGenerated > 0 ? Math.round((charge.amount / leadsGenerated) * 100) / 100 : null;

  return { viewsBefore, viewsDuring, leadsGenerated, costPerLead };
}

// Self-service: instantly activate a Bump or Featured boost on your own org's listing
app.post("/api/ad-charges", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });
  if (![UserRole.AGENT, UserRole.AGENCY_ADMIN, UserRole.DEVELOPER_ADMIN].includes(actor.role as UserRole)) {
    return res.status(403).json({ error: "Only agents, agency admins, or developer admins can activate ad boosts." });
  }

  const isAgent = actor.role === UserRole.AGENT;
  const effectiveAgentType = isAgent ? getEffectiveAgentType(actor) : undefined;

  // AGENCY_AGENT never self-triggers a boost - their agency admin does it on their behalf
  // (billed to the agency ledger), so reject outright before any other checks.
  if (isAgent && effectiveAgentType === AgentType.AGENCY_AGENT) {
    return res.status(403).json({ error: "Ask your agency administrator to boost this listing." });
  }

  const { propertyId, type } = req.body as { propertyId: string; type: AdChargeType };
  if (!propertyId || (type !== "BUMP" && type !== "FEATURED")) {
    return res.status(400).json({ error: "propertyId and a valid type (BUMP or FEATURED) are required." });
  }

  const property = db.properties.find(p => p.id === propertyId);
  if (!property) return res.status(404).json({ error: "Property not found." });

  // Billing owner key for the ad-charges ledger: a real Organization.id for org-billed
  // accounts (AGENCY_ADMIN / DEVELOPER_ADMIN, or an AGENCY_AGENT - though that's rejected
  // above), or the agent's own User.id as a stand-in "billing owner" key for a self-serve
  // INDEPENDENT_AGENT charge, since they carry their own subscription instead of an org's.
  let billingOwnerId: string;
  let subscriptionStatus: string | undefined;
  let subscriptionPlanId: string | undefined;

  if (isAgent && effectiveAgentType === AgentType.INDEPENDENT_AGENT) {
    if (property.agentId !== actor.id) {
      return res.status(403).json({ error: "You may only boost your own listings." });
    }
    billingOwnerId = actor.id;
    subscriptionStatus = actor.subscriptionStatus;
    subscriptionPlanId = actor.subscriptionPlanId;
  } else {
    if (!actor.orgId) return res.status(400).json({ error: "No organization associated with this account." });

    const org = db.organizations.find(o => o.id === actor.orgId);
    if (!org) return res.status(404).json({ error: "Organization not found." });
    if (property.orgId !== org.id) {
      return res.status(403).json({ error: "You may only boost listings that belong to your own organization." });
    }
    billingOwnerId = org.id;
    subscriptionStatus = org.subscriptionStatus;
    subscriptionPlanId = org.subscriptionPlanId;
  }

  // Referral Program reward: a free boost credit lives on the acting user (whoever earned it
  // via referrals), independent of whether this charge itself bills to their own account or
  // to their org's ledger below - so this is checked against `actor`, not `billingOwnerId`.
  // When available, it's consumed instead of requiring an active subscription or counting
  // against the monthly self-service cap, since no money is actually changing hands.
  const useBonusCredit = (actor.bonusBoostCredits || 0) > 0;

  if (!useBonusCredit && subscriptionStatus !== "ACTIVE") {
    return res.status(403).json({ error: "An active subscription is required to activate self-service ad boosts." });
  }

  if (!db.adCharges) db.adCharges = [];
  const currentPeriod = getCurrentBillingPeriod();
  const cap = db.aiConfig?.adBoostCaps?.[subscriptionPlanId || ""] ?? DEFAULT_BOOST_CAP_FALLBACK;
  const usedThisPeriod = db.adCharges.filter(c => c.orgId === billingOwnerId && c.billingPeriod === currentPeriod).length;

  if (!useBonusCredit) {
    const hasUnsettledPastPeriod = db.adCharges.some(c => c.orgId === billingOwnerId && c.billingPeriod !== currentPeriod && !c.settled);
    if (hasUnsettledPastPeriod) {
      return res.status(403).json({ error: "You have an unsettled ad billing period from a previous month. Please contact support to settle it before activating new boosts." });
    }
    if (usedThisPeriod >= cap) {
      return res.status(403).json({ error: `Monthly self-service boost cap (${cap}) reached for your plan this billing period.` });
    }
  }

  const charge: AdCharge = {
    id: `adc-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    orgId: billingOwnerId,
    propertyId,
    type,
    // Free via a referral bonus credit - nothing owed, so there's nothing left to settle.
    amount: useBonusCredit ? 0 : AD_CHARGE_PRICES[type],
    createdDate: new Date().toISOString(),
    billingPeriod: currentPeriod,
    settled: useBonusCredit ? true : false
  };
  db.adCharges.push(charge);

  if (useBonusCredit) {
    actor.bonusBoostCredits = (actor.bonusBoostCredits || 0) - 1;
  }

  writeDb(db);

  logAudit(actor.id, actor.fullName, actor.role, "ACTIVATE_AD_BOOST", charge.id, "AdCharge", { propertyId, type, amount: charge.amount, viaBonusCredit: useBonusCredit });

  res.json({
    success: true,
    charge,
    viaBonusCredit: useBonusCredit,
    remainingBonusCredits: actor.bonusBoostCredits || 0,
    remainingThisPeriod: useBonusCredit ? undefined : Math.max(0, cap - usedThisPeriod - 1)
  });
});

// List ad charges - org members see only their own org's ledger, admins may query any org
app.get("/api/ad-charges", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  if (!db.adCharges) db.adCharges = [];
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  let charges = db.adCharges;
  if (actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN) {
    const { orgId } = req.query;
    if (orgId) charges = charges.filter(c => c.orgId === orgId);
  } else {
    // INDEPENDENT_AGENT has no orgId - their own charges are keyed by their User.id instead
    // (see POST /api/ad-charges), so fall back to that as the ledger lookup key.
    const billingOwnerId = actor.orgId || actor.id;
    charges = charges.filter(c => c.orgId === billingOwnerId);
  }

  // Post-Campaign ROI Report: attach a live-computed performance summary to every charge
  // (views in the 7 days before the boost vs. during it, leads generated, cost-per-lead) -
  // see computeAdChargeRoi() above. Purely additive field, safe whether the charge is settled
  // yet or still in its active billing period.
  const chargesWithRoi = charges.map(c => ({ ...c, roiSummary: computeAdChargeRoi(c, db) }));

  res.json(chargesWithRoi);
});

// Admin: mark a billing period as settled for an org (mirrors the existing manual
// subscription-payment-confirmation pattern at /api/admin/organizations/subscription)
app.post("/api/admin/ad-charges/settle", (req, res) => {
  const { orgId, billingPeriod } = req.body;
  const actor = getAuditActor(req);
  if (!orgId || !billingPeriod) return res.status(400).json({ error: "orgId and billingPeriod are required." });

  const db = readDb();
  if (!db.adCharges) db.adCharges = [];
  const matching = db.adCharges.filter(c => c.orgId === orgId && c.billingPeriod === billingPeriod);
  if (matching.length === 0) return res.status(404).json({ error: "No ad charges found for that organization and billing period." });

  const now = new Date().toISOString();
  matching.forEach(c => {
    c.settled = true;
    c.settledDate = now;
    c.settledBy = actor.id;
  });
  writeDb(db);

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "SETTLE_AD_BILLING_PERIOD",
    orgId,
    "Organization",
    { billingPeriod, chargeCount: matching.length, total: matching.reduce((s, c) => s + c.amount, 0) }
  );

  res.json({ success: true, settledCount: matching.length });
});

// -----------------------------------------------------------------------------
// SMART BOOST RECOMMENDATIONS ("Recommended to Boost" panel)
// -----------------------------------------------------------------------------
//
// Simple "Performance Score" per property, computed from data already on hand: total views,
// lead count, and how long ago it was created / last boosted. No dedicated AI-search-match log
// exists in this codebase (checked - there is no aiSearchLog/searchMatchCount table), so this
// falls back to the views/leads-relative-to-age heuristic described in the task. Listings that
// are at least a couple of days old, haven't been boosted very recently, and are generating few
// views/leads per day since creation are surfaced as candidates. For each candidate we make ONE
// real Gemini call (same client/model/error-handling pattern as /api/ai/search above) to produce
// a natural-language one-sentence reason, in both English and Arabic.
const BOOST_RECOMMENDATION_MIN_AGE_DAYS = 2;
const BOOST_RECOMMENDATION_MIN_DAYS_SINCE_LAST_BOOST = 2;
const BOOST_RECOMMENDATION_MAX_RESULTS = 5;
// Above this Performance Score (views/day + leads/day*5, see below), a listing is doing fine
// on its own and isn't worth flagging as an underperformer.
const BOOST_RECOMMENDATION_MAX_SCORE = 5;

function daysSinceIso(dateStr?: string): number {
  if (!dateStr) return 0;
  const then = Date.parse(dateStr);
  if (isNaN(then)) return 0;
  return Math.max(0, Math.floor((Date.now() - then) / (24 * 60 * 60 * 1000)));
}

app.get("/api/boost-recommendations", authMiddleware, async (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const { agentId, orgId } = req.query as { agentId?: string; orgId?: string };
  const isPlatformStaff = actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN;

  let scoped: Property[];
  if (orgId) {
    if (!isPlatformStaff && actor.orgId !== orgId) {
      return res.status(403).json({ error: "Not authorized for this organization." });
    }
    scoped = db.properties.filter(p => p.orgId === orgId);
  } else {
    const targetAgentId = agentId || actor.id;
    if (!isPlatformStaff && targetAgentId !== actor.id) {
      return res.status(403).json({ error: "Not authorized for this agent." });
    }
    scoped = db.properties.filter(p => p.agentId === targetAgentId);
  }

  // Only currently-live listings are worth boosting.
  scoped = scoped.filter(p => p.listingStatus === ListingStatus.PUBLISHED);

  const adCharges = db.adCharges || [];

  type Candidate = {
    property: Property;
    performanceScore: number;
    viewsPerDay: number;
    leadsCount: number;
    ageDays: number;
    daysSinceLastBoost: number;
  };

  const candidates: Candidate[] = scoped
    .map(property => {
      const ageDays = Math.max(1, daysSinceIso(property.createdDate));
      const lastBoost = adCharges
        .filter(c => c.propertyId === property.id)
        .sort((a, b) => Date.parse(b.createdDate) - Date.parse(a.createdDate))[0];
      const daysSinceLastBoost = lastBoost ? daysSinceIso(lastBoost.createdDate) : ageDays;
      const leadsCount = db.leads.filter(l => l.propertyId === property.id && !l.addedManually).length;
      const viewsPerDay = (property.views || 0) / ageDays;
      const leadsPerDay = leadsCount / ageDays;
      // Simple weighted engagement rate: views count a little, leads count a lot more since
      // they're the far stronger signal of real interest. Lower = more "underperforming".
      const performanceScore = Math.round((viewsPerDay + leadsPerDay * 5) * 100) / 100;
      return { property, performanceScore, viewsPerDay, leadsCount, ageDays, daysSinceLastBoost };
    })
    .filter(
      c =>
        c.ageDays >= BOOST_RECOMMENDATION_MIN_AGE_DAYS &&
        c.daysSinceLastBoost >= BOOST_RECOMMENDATION_MIN_DAYS_SINCE_LAST_BOOST &&
        // Only genuinely low-performing listings are worth flagging - without this absolute
        // cutoff, ranking alone would always surface a workspace's "worst" listing even when
        // every listing is actually doing fine.
        c.performanceScore < BOOST_RECOMMENDATION_MAX_SCORE
    )
    .sort((a, b) => a.performanceScore - b.performanceScore)
    .slice(0, BOOST_RECOMMENDATION_MAX_RESULTS);

  if (candidates.length === 0) {
    return res.json({ recommendations: [] });
  }

  const cfg = db.aiConfig;
  const model = cfg?.modelConfiguration?.model || "gemini-3.6-flash";

  const buildFallbackReason = (c: Candidate) => ({
    reasonEn: `Only ${c.property.views || 0} views and ${c.leadsCount} lead(s) in ${c.ageDays} day(s) since listing${
      c.daysSinceLastBoost === c.ageDays ? " (never boosted)" : ` (last boosted ${c.daysSinceLastBoost}d ago)`
    } - boosting could help it get seen.`,
    reasonAr: `${c.property.views || 0} مشاهدة فقط و ${c.leadsCount} عميل محتمل خلال ${c.ageDays} يوم منذ الإدراج${
      c.daysSinceLastBoost === c.ageDays ? " (لم يتم رفعه من قبل)" : ` (آخر رفع منذ ${c.daysSinceLastBoost} يوم)`
    } - قد يساعد الرفع في زيادة ظهوره.`
  });

  let ai: GoogleGenAI | null = null;
  try {
    ai = getGeminiClient();
  } catch (e) {
    // No Gemini key configured - degrade gracefully to the deterministic fallback reason
    // rather than failing the whole panel.
    ai = null;
  }

  const recommendations = await Promise.all(
    candidates.map(async c => {
      let reasonEn: string;
      let reasonAr: string;

      if (!ai) {
        const fb = buildFallbackReason(c);
        reasonEn = fb.reasonEn;
        reasonAr = fb.reasonAr;
      } else {
        try {
          const systemInstruction = `You are the boost-recommendation reasoning assistant for Nerou Finder's "Recommended to Boost" panel. You must respond with strictly valid JSON only, matching the given schema exactly - no markdown, no commentary, no text before or after the JSON object.`;

          const prompt = `Listing: "${c.property.title}" - a ${c.property.propertyType} in ${c.property.district}, ${c.property.city}, priced at ${c.property.price} ${c.property.currency}.
Real performance data since it was listed: ${c.property.views || 0} total views (about ${c.viewsPerDay.toFixed(2)} views/day) and ${c.leadsCount} lead(s), over ${c.ageDays} day(s) on the platform.
It was ${c.daysSinceLastBoost === c.ageDays ? "never boosted" : `last boosted ${c.daysSinceLastBoost} day(s) ago`}.
Write exactly one short, natural-language sentence (in English, and separately in Arabic) explaining concretely why this specific listing is a good candidate to boost right now. Reference the real numbers above. Do not invent any data that wasn't given.`;

          const response = await ai.models.generateContent({
            model,
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            config: {
              systemInstruction,
              temperature: 0.2,
              maxOutputTokens: 1000,
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  reasonEn: { type: Type.STRING },
                  reasonAr: { type: Type.STRING }
                },
                required: ["reasonEn", "reasonAr"]
              }
            }
          });

          const textResult = response.text;
          if (!textResult) throw new Error("AI returned empty text content.");
          const parsed = JSON.parse(textResult.trim());
          reasonEn = parsed.reasonEn;
          reasonAr = parsed.reasonAr;
        } catch (error: any) {
          console.error("Gemini boost-recommendation reason failed:", error);
          const fb = buildFallbackReason(c);
          reasonEn = fb.reasonEn;
          reasonAr = fb.reasonAr;
        }
      }

      return {
        propertyId: c.property.id,
        performanceScore: c.performanceScore,
        viewsPerDay: Math.round(c.viewsPerDay * 100) / 100,
        leadsCount: c.leadsCount,
        ageDays: c.ageDays,
        daysSinceLastBoost: c.daysSinceLastBoost,
        reasonEn,
        reasonAr
      };
    })
  );

  res.json({ recommendations });
});

// Admin: adjust monthly self-service boost caps per subscription plan id
app.post("/api/admin/ad-boost-caps", (req, res) => {
  const { caps } = req.body;
  if (!caps || typeof caps !== "object") return res.status(400).json({ error: "caps object is required." });

  const db = readDb();
  if (!db.aiConfig) db.aiConfig = {} as any;
  db.aiConfig.adBoostCaps = { ...(db.aiConfig.adBoostCaps || {}), ...caps };
  writeDb(db);

  res.json({ success: true, adBoostCaps: db.aiConfig.adBoostCaps });
});

// Support Reports (Moderation Queue)
app.get("/api/reports", (req, res) => {
  const db = readDb();
  res.json(db.reports);
});

app.post("/api/reports", publicWriteRateLimiter, (req, res) => {
  const db = readDb();
  const reportData = req.body;
  const id = `rep-${Date.now()}`;

  const newReport: SupportReport = {
    id,
    propertyId: reportData.propertyId,
    reporterEmail: reportData.reporterEmail,
    reporterName: reportData.reporterName,
    reason: reportData.reason,
    details: reportData.details,
    status: "OPEN",
    createdDate: new Date().toISOString()
  };

  db.reports.push(newReport);
  writeDb(db);

  res.json({ success: true, report: newReport });
});

app.post("/api/admin/reports/resolve", (req, res) => {
  const { reportId, status } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  const idx = db.reports.findIndex(r => r.id === reportId);
  if (idx === -1) return res.status(404).json({ error: "Report not found" });

  db.reports[idx].status = status;
  writeDb(db);

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "RESOLVE_SUPPORT_REPORT",
    reportId,
    "SupportReport",
    { status }
  );

  res.json({ success: true, report: db.reports[idx] });
});

// Audit Logs list for Admin Panel
app.get("/api/admin/audits", (req, res) => {
  const db = readDb();
  const { limit, offset } = req.query;
  if (limit !== undefined) {
    const limitNum = Math.max(0, Number(limit)) || 0;
    const offsetNum = Math.max(0, Number(offset)) || 0;
    return res.json({
      items: db.auditLogs.slice(offsetNum, offsetNum + limitNum),
      total: db.auditLogs.length,
      limit: limitNum,
      offset: offsetNum
    });
  }
  res.json(db.auditLogs);
});

// AI Configuration Admin routes
app.get("/api/admin/ai-config", (req, res) => {
  const db = readDb();
  res.json(db.aiConfig || {});
});

app.post("/api/admin/ai-config", (req, res) => {
  const db = readDb();
  db.aiConfig = {
    ...(db.aiConfig || {}),
    ...req.body
  };
  writeDb(db);
  res.json({ success: true, aiConfig: db.aiConfig });
});

// -----------------------------------------------------------------------------
// What each chat remembers between messages, so "cheaper" or "a different area" can be answered at once. Bounded and expiring.
const chatMemory = new ChatMemoryStore();

// AI NATURAL-LANGUAGE PROPERTY SEARCH
//
// Most searches name what the visitor wants ("2-bedroom apartment in Lusail under 12,000 QAR", "فيلا للبيع في الريان"). Those are read by rules
// (src/lib/instantSearch.ts) and answered from the live listings in a few milliseconds: no waiting on a model, and nothing to fail.
// Only open-ended chat that names no deal, type, place, size or budget goes to Gemini, and then with a short list of compact candidates
// (not the whole catalogue, which made every answer slow and costly), a short deadline, and a clear question as the fallback.
// The visitor never sees an error: a slow or missing model just means a plainer answer.
const AI_MODEL_DEADLINE_MS = 8_000;
const AI_MODEL_CANDIDATES = 40;

const CLARIFYING_REPLY = {
  replyEn: "Tell me what you are looking for and I will search the live listings straight away, for example: \"2-bedroom apartment for rent in Lusail under 12,000 QAR\". I can search by type, area, bedrooms and budget.",
  replyAr: "أخبرني بما تبحث عنه وسأبحث في العقارات المتاحة فوراً، مثلاً: «شقة غرفتين للإيجار في لوسيل بأقل من 12,000 ريال». أستطيع البحث بالنوع والمنطقة وعدد الغرف والميزانية."
};

function publicProperty(db: DatabaseState, ids: string[]) {
  const byId = new Map(db.properties.map(p => [p.id, p] as const));
  return ids.map(id => byId.get(id)).filter((p): p is Property => !!p);
}

app.post("/api/ai/search", aiSearchRateLimiter, async (req, res) => {
  const { prompt, conversationId } = req.body || {};
  if (typeof prompt !== "string" || prompt.trim() === "") {
    return res.status(400).json({ error: "Query prompt is required." });
  }
  const text = prompt.trim().slice(0, 600);
  const convId = typeof conversationId === "string" && conversationId ? conversationId.slice(0, 80) : undefined;
  const started = Date.now();

  const db = readDb();
  const live = db.properties.filter(p => p.listingStatus === ListingStatus.PUBLISHED && p.verificationStatus === VerificationStatus.APPROVED);
  const places = (db.locations || []) as unknown as PlaceRef[];
  const log = (source: string, matchCount: number) => logAudit(
    "visitor", "Nerou Find Visitor", UserRole.VISITOR, "AI_SEARCH", convId || "anonymous", "AISearch",
    { promptLength: text.length, matchCount, source, ms: Date.now() - started }
  );

  // 1. Instant: the request names what the visitor wants.
  const instant = answerInstantly(text, live, places, chatMemory.get(convId));
  if (instant) {
    chatMemory.set(convId, { criteria: instant.criteria, ids: instant.answer.matches.map(m => m.propertyId) });
    log("instant", instant.answer.matches.length);
    return res.json({ ...instant.answer, properties: publicProperty(db, instant.answer.matches.map(m => m.propertyId)), source: "instant" });
  }

  // 2. Open-ended chat: ask the model, with a short list and a short deadline. Any failure falls back to a clarifying question.
  const fallback = () => {
    log("fallback", 0);
    return res.json({ ...CLARIFYING_REPLY, matches: [], properties: [], source: "fallback" });
  };
  if (!process.env.GEMINI_API_KEY) return fallback();

  try {
    const cfg = db.aiConfig || {
      aiName: "Nerou Find",
      aiDescription: "AI-Powered Property Discovery",
      aiPersonality: "Professional, precise technology discovery companion. Neutral, compliant, Qatar-focused, informative, helpful.",
      aiRules: "Never invent listings. Clearly declare that Nerou Finder does NOT act as a brokerage or receive commissions. Ground matches in real platform data. Match user constraints closely.",
      disclaimers: "Nerou Finder is a technology-first discovery marketplace. It does not provide real estate brokerage services, nor represent parties, nor receive commissions. The legal relationship remains between the relevant parties.",
      modelConfiguration: { model: "gemini-3.6-flash", temperature: 0.1, maxTokens: 1000 }
    };
    const ai = getGeminiClient();
    const candidates = [...live]
      .sort((a, b) => new Date(b.updatedDate || b.createdDate).getTime() - new Date(a.updatedDate || a.createdDate).getTime())
      .slice(0, AI_MODEL_CANDIDATES)
      .map(p => `${p.id}|${String(p.transactionType).replace("FOR_", "").toLowerCase()}|${String(p.propertyType).toLowerCase()}|${p.bedrooms}bd|${Math.round(p.price)}${p.rentalPeriod ? `/${p.rentalPeriod.toLowerCase()}` : ""}|${p.district}|${(p.title || "").slice(0, 50)}`)
      .join("\n");

    const systemInstruction = `You are ${cfg.aiName}, the AI discovery assistant of Nerou Finder (Nerou Technology Services). ${cfg.aiDescription}
Tone: ${cfg.aiPersonality}
Rules: ${cfg.aiRules} ${cfg.disclaimers}
Only recommend listings from the list below (id|deal|type|bedrooms|price|district|title). Never invent anything. Answer in short, warm, plain sentences.
If the request is vague, ask ONE clarifying question (budget, area, bedrooms or rent/buy). If it is not about property, steer politely back. Up to 6 matches, best first, only if they truly fit.
Reply as JSON: {"replyEn": string, "replyAr": string (same answer in natural Arabic), "matches": [{"propertyId": string, "whyMatchEn": string, "whyMatchAr": string}]}.
Listings:
${candidates}`;

    const response = await Promise.race([
      ai.models.generateContent({
        model: cfg.modelConfiguration?.model || "gemini-3.6-flash",
        contents: [{ role: "user", parts: [{ text }] }],
        config: {
          systemInstruction,
          temperature: cfg.modelConfiguration?.temperature ?? 0.1,
          maxOutputTokens: 900,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              replyEn: { type: Type.STRING },
              replyAr: { type: Type.STRING },
              matches: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: { propertyId: { type: Type.STRING }, whyMatchEn: { type: Type.STRING }, whyMatchAr: { type: Type.STRING } },
                  required: ["propertyId", "whyMatchEn", "whyMatchAr"]
                }
              }
            },
            required: ["replyEn", "replyAr", "matches"]
          }
        }
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The AI model took too long to answer.")), AI_MODEL_DEADLINE_MS))
    ]);

    const parsed = JSON.parse(String(response.text || "").trim());
    const liveIds = new Set(live.map(p => p.id));
    const matches = (Array.isArray(parsed.matches) ? parsed.matches : [])
      .filter((m: { propertyId?: string }) => m && typeof m.propertyId === "string" && liveIds.has(m.propertyId))
      .slice(0, 6);
    log("model", matches.length);
    return res.json({
      replyEn: String(parsed.replyEn || CLARIFYING_REPLY.replyEn),
      replyAr: String(parsed.replyAr || CLARIFYING_REPLY.replyAr),
      matches,
      properties: publicProperty(db, matches.map((m: { propertyId: string }) => m.propertyId)),
      source: "model"
    });
  } catch (error: any) {
    console.warn("AI search model unavailable, answered without it:", error?.message || error);
    return fallback();
  }
});

// =============================================================================
// LEGAL CMS & INFRASTRUCTURE ENDPOINTS
// =============================================================================
app.get("/api/legal", (req, res) => {
  const db = readDb();
  const docs = db.legalDocuments || [];
  // Visitor only sees PUBLISHED documents
  res.json(docs.filter(d => d.status === "PUBLISHED"));
});

app.get("/api/legal/:slug", (req, res) => {
  const db = readDb();
  const docs = db.legalDocuments || [];
  const doc = docs.find(d => d.slug === req.params.slug);
  if (!doc) return res.status(404).json({ error: "Document not found" });
  res.json(doc);
});

app.put("/api/admin/legal/:id", (req, res) => {
  const { id } = req.params;
  const { slug, title, titleAr, content, contentAr, version, effectiveDate, status, author, legalReviewStatus } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  if (!db.legalDocuments) db.legalDocuments = [];

  const idx = db.legalDocuments.findIndex(d => d.id === id);
  const updatedDoc: LegalDocument = {
    id,
    slug: slug || "untitled",
    title: title || "",
    titleAr: titleAr || "",
    content: content || "",
    contentAr: contentAr || "",
    version: version || "1.0.0",
    effectiveDate: effectiveDate || new Date().toISOString().split("T")[0],
    lastUpdated: new Date().toISOString().split("T")[0],
    status: status || "DRAFT",
    author: author || "Admin",
    legalReviewStatus: legalReviewStatus || "PENDING"
  };

  if (idx !== -1) {
    db.legalDocuments[idx] = updatedDoc;
  } else {
    db.legalDocuments.push(updatedDoc);
  }

  writeDb(db);
  logAudit(
    actor.id,
    actor.name,
    actor.role,
    idx !== -1 ? "UPDATE_LEGAL_DOC" : "CREATE_LEGAL_DOC",
    id,
    "LegalDocument",
    { slug, status }
  );
  res.json({ success: true, document: updatedDoc });
});

// =============================================================================
// HELP CENTER ARTICLE ENDPOINTS
// =============================================================================
app.get("/api/help", (req, res) => {
  const db = readDb();
  const articles = db.helpArticles || [];
  res.json(articles);
});

app.post("/api/help/:id/view", (req, res) => {
  const { id } = req.params;
  const db = readDb();
  if (!db.helpArticles) db.helpArticles = [];
  const idx = db.helpArticles.findIndex(a => a.id === id);
  if (idx !== -1) {
    db.helpArticles[idx].viewCount = (db.helpArticles[idx].viewCount || 0) + 1;
    writeDb(db);
    return res.json({ success: true, viewCount: db.helpArticles[idx].viewCount });
  }
  res.status(404).json({ error: "Article not found" });
});

app.post("/api/admin/help", (req, res) => {
  const { id, category, title, titleAr, content, contentAr, isPublished } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  if (!db.helpArticles) db.helpArticles = [];

  const targetId = id || `help-${Date.now()}`;
  const idx = db.helpArticles.findIndex(a => a.id === targetId);

  const updatedArticle: HelpArticle = {
    id: targetId,
    category: category || "VISITORS",
    title: title || "",
    titleAr: titleAr || "",
    content: content || "",
    contentAr: contentAr || "",
    isPublished: isPublished !== undefined ? isPublished : true,
    viewCount: idx !== -1 ? (db.helpArticles[idx].viewCount || 0) : 0
  };

  if (idx !== -1) {
    db.helpArticles[idx] = updatedArticle;
  } else {
    db.helpArticles.push(updatedArticle);
  }

  writeDb(db);
  logAudit(
    actor.id,
    actor.name,
    actor.role,
    idx !== -1 ? "UPDATE_HELP_ARTICLE" : "CREATE_HELP_ARTICLE",
    targetId,
    "HelpArticle",
    { category, title }
  );
  res.json({ success: true, article: updatedArticle });
});

// =============================================================================
// SUPPORT TICKET ENDPOINTS
// =============================================================================
// Scoped strictly to the authenticated caller's own tickets - never trust a client-supplied
// userId/email query param, or any logged-in visitor could read every user's support tickets
// (names, emails, phone numbers) platform-wide. Admin-wide ticket access is a separate,
// admin-gated endpoint (GET /api/admin/support/tickets).
app.get("/api/support/tickets", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const db = readDb();
  let tickets = db.supportTickets || [];
  tickets = tickets.filter(t => t.userId === authReq.user?.id || t.userEmail === authReq.user?.email);
  // Most recent first - this collection is push()'d on creation (oldest-first insertion order).
  tickets = [...tickets].sort((a, b) => new Date(b.createdDate).getTime() - new Date(a.createdDate).getTime());
  res.json(tickets);
});

app.post("/api/support/tickets", publicWriteRateLimiter, (req, res) => {
  const { userId, userEmail, userName, category, priority, subject, description } = req.body;
  const db = readDb();
  if (!db.supportTickets) db.supportTickets = [];

  const newTicket: SupportTicket = {
    id: `ticket-${Date.now()}`,
    userId: userId || "guest",
    userEmail: userEmail || "anonymous@example.com",
    userName: userName || "Guest",
    category: category || "TECHNICAL",
    priority: priority || "MEDIUM",
    subject: subject || "No Subject",
    description: description || "",
    status: "OPEN",
    createdDate: new Date().toISOString(),
    replies: []
  };

  db.supportTickets.push(newTicket);
  writeDb(db);

  logAudit(
    userId || "guest",
    userName || "Guest",
    UserRole.REGISTERED,
    "CREATE_SUPPORT_TICKET",
    newTicket.id,
    "SupportTicket",
    { category, priority, subject }
  );

  // Confirm receipt to whoever filed it, and flag it to platform admins - previously a ticket
  // could sit unnoticed with no email to either side.
  if (userEmail) {
    sendMockEmail(
      userEmail,
      `[Nerou Finder] Support Ticket Received: ${newTicket.subject}`,
      generateNotificationEmailHtml(
        "Support Ticket Received",
        userName || "there",
        `<p>We've received your support ticket "<strong>${newTicket.subject}</strong>" and will respond as soon as possible.</p>`
      ),
      "support_ticket_created"
    );
  }
  sendMockEmail(
    ADMIN_NOTIFICATION_EMAIL,
    `[Nerou Finder] New Support Ticket: ${newTicket.subject}`,
    generateNotificationEmailHtml(
      "New Support Ticket",
      "Admin",
      `<p>A new ${newTicket.priority} priority ${newTicket.category} ticket was filed by ${newTicket.userName} (${newTicket.userEmail}): "${newTicket.subject}"</p>`
    ),
    "support_ticket_created_admin"
  );

  res.json({ success: true, ticket: newTicket });
});

// Auth required, and the sender identity/role is always derived from the verified JWT -
// previously this endpoint was fully unauthenticated and trusted senderId/senderName/
// senderRole straight from the body, so anyone could reply to any ticket by guessing its
// id, and could set senderRole: PLATFORM_ADMIN to impersonate support staff.
app.post("/api/support/tickets/:id/reply", authMiddleware, (req, res) => {
  const { id } = req.params;
  const { message } = req.body;
  const authReq = req as AuthenticatedRequest;
  const actor = authReq.user;
  if (!actor) return res.status(401).json({ error: "Access token missing or invalid." });

  const db = readDb();
  if (!db.supportTickets) db.supportTickets = [];

  const idx = db.supportTickets.findIndex(t => t.id === id);
  if (idx === -1) return res.status(404).json({ error: "Ticket not found" });

  const ticket = db.supportTickets[idx];
  const isPlatformAdmin = actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN;
  const isTicketOwner = ticket.userId === actor.id || ticket.userEmail === actor.email;
  if (!isPlatformAdmin && !isTicketOwner) {
    return res.status(403).json({ error: "You do not have permission to reply to this ticket." });
  }

  const reply = {
    id: `reply-${Date.now()}`,
    senderId: actor.id,
    senderName: actor.fullName || "Respondent",
    senderRole: actor.role,
    message: message || "",
    createdDate: new Date().toISOString()
  };

  db.supportTickets[idx].replies.push(reply);

  // Auto switch status
  if (isPlatformAdmin) {
    db.supportTickets[idx].status = "WAITING_FOR_USER";
  } else {
    db.supportTickets[idx].status = "OPEN";
  }

  writeDb(db);

  // Notify whichever side didn't just reply - previously a reply only ever changed the
  // ticket's status with no email, so the other party had no way to know without reopening
  // the app themselves.
  if (isPlatformAdmin) {
    if (ticket.userEmail) {
      sendMockEmail(
        ticket.userEmail,
        `[Nerou Finder] Support replied: ${ticket.subject}`,
        generateNotificationEmailHtml(
          "Support Team Replied",
          ticket.userName || "there",
          `<p>Our support team replied to your ticket "<strong>${ticket.subject}</strong>":</p><p>${reply.message}</p>`
        ),
        "support_ticket_replied"
      );
    }
    // Only a real registered account (not an anonymous "guest" submission) can receive an
    // in-app/live push - there's no session to push to otherwise.
    if (ticket.userId && ticket.userId !== "guest") {
      notifyUser(db, ticket.userId, {
        type: "support_ticket_replied",
        title: "Support Team Replied",
        body: `Support replied to your ticket "${ticket.subject}".`,
        link: ticket.id
      });
      writeDb(db);
    }
  } else {
    sendMockEmail(
      ADMIN_NOTIFICATION_EMAIL,
      `[Nerou Finder] Ticket reply: ${ticket.subject}`,
      generateNotificationEmailHtml(
        "Support Ticket Reply",
        "Admin",
        `<p>${ticket.userName} replied to ticket "<strong>${ticket.subject}</strong>":</p><p>${reply.message}</p>`
      ),
      "support_ticket_replied_admin"
    );
  }

  res.json({ success: true, ticket: db.supportTickets[idx] });
});

app.get("/api/admin/support/tickets", (req, res) => {
  const db = readDb();
  const tickets = [...(db.supportTickets || [])].sort(
    (a, b) => new Date(b.createdDate).getTime() - new Date(a.createdDate).getTime()
  );
  res.json(tickets);
});

app.put("/api/admin/support/tickets/:id", (req, res) => {
  const { id } = req.params;
  const { status, priority } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  if (!db.supportTickets) db.supportTickets = [];

  const idx = db.supportTickets.findIndex(t => t.id === id);
  if (idx === -1) return res.status(404).json({ error: "Ticket not found" });

  if (status) db.supportTickets[idx].status = status;
  if (priority) db.supportTickets[idx].priority = priority;

  writeDb(db);

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "UPDATE_SUPPORT_TICKET",
    id,
    "SupportTicket",
    { status, priority }
  );

  res.json({ success: true, ticket: db.supportTickets[idx] });
});

// =============================================================================
// CAREERS, PRESS, & PARTNERSHIP ENDPOINTS
// =============================================================================
app.get("/api/careers", (req, res) => {
  const db = readDb();
  res.json(db.jobListings || []);
});

app.post("/api/admin/careers", (req, res) => {
  const { id, title, titleAr, department, departmentAr, location, locationAr, type, typeAr, description, descriptionAr, requirements, requirementsAr } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  if (!db.jobListings) db.jobListings = [];

  const targetId = id || `job-${Date.now()}`;
  const idx = db.jobListings.findIndex(j => j.id === targetId);

  const updatedJob: JobListing = {
    id: targetId,
    title: title || "",
    titleAr: titleAr || "",
    department: department || "",
    departmentAr: departmentAr || "",
    location: location || "Doha, Qatar",
    locationAr: locationAr || "الدوحة، قطر",
    type: type || "Full-Time",
    typeAr: typeAr || "دوام كامل",
    description: description || "",
    descriptionAr: descriptionAr || "",
    requirements: requirements || [],
    requirementsAr: requirementsAr || []
  };

  if (idx !== -1) {
    db.jobListings[idx] = updatedJob;
  } else {
    db.jobListings.push(updatedJob);
  }

  writeDb(db);
  logAudit(
    actor.id,
    actor.name,
    actor.role,
    idx !== -1 ? "UPDATE_JOB" : "CREATE_JOB",
    targetId,
    "JobListing",
    { title }
  );

  res.json({ success: true, job: updatedJob });
});

// Public: submit a job application (no auth - applicants aren't platform users). Accepts an
// optional multipart "resume" PDF field - previously the careers page showed an "Upload
// CV/Resume" box with no file input actually wired to it, so cvUrl (which this endpoint and
// the JobApplication type already supported) was always undefined. Falls back gracefully for
// callers with no file (multer only engages for multipart/form-data requests).
app.post("/api/careers/apply", publicWriteRateLimiter, (req, res, next) => {
  upload.single("resume")(req, res, (err: any) => {
    if (err) return res.status(400).json({ error: err.message || "Resume upload failed." });
    next();
  });
}, (req, res) => {
  const { jobId, applicantName, applicantEmail, applicantPhone, coverLetter } = req.body;
  if (!jobId || !applicantName || !applicantEmail || !applicantPhone) {
    return res.status(400).json({ error: "jobId, applicantName, applicantEmail, and applicantPhone are required." });
  }

  const db = readDb();
  if (!db.jobListings) db.jobListings = [];
  const job = db.jobListings.find(j => j.id === jobId);
  if (!job) return res.status(404).json({ error: "Job listing not found." });

  let cvUrl: string | undefined;
  const resumeFile = req.file;
  if (resumeFile) {
    if (resumeFile.mimetype !== "application/pdf") {
      try { fs.unlinkSync(path.join(uploadsDir, resumeFile.filename)); } catch {}
      return res.status(400).json({ error: "Resume must be a PDF file." });
    }
    const head = Buffer.alloc(4);
    const fd = fs.openSync(path.join(uploadsDir, resumeFile.filename), "r");
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    if (!fileMatchesDeclaredType(head, "application/pdf")) {
      try { fs.unlinkSync(path.join(uploadsDir, resumeFile.filename)); } catch {}
      return res.status(400).json({ error: "Uploaded file does not appear to be a valid PDF." });
    }
    cvUrl = `/assets/uploads/${resumeFile.filename}`;
  }

  if (!db.jobApplications) db.jobApplications = [];
  const application: JobApplication = {
    id: `jobapp-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    jobId,
    applicantName,
    applicantEmail,
    applicantPhone,
    cvUrl,
    coverLetter,
    status: "PENDING",
    createdDate: new Date().toISOString()
  };
  db.jobApplications.push(application);
  writeDb(db);

  logAudit(application.id, applicantName, UserRole.VISITOR, "SUBMIT_JOB_APPLICATION", jobId, "JobApplication", { applicantEmail, jobTitle: job.title });

  const notifyHtml = `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
    <h2 style="color: #1a1918;">New Job Application</h2>
    <p><strong>Position:</strong> ${escapeHtml(job.title)}</p>
    <p><strong>Applicant:</strong> ${escapeHtml(applicantName)} (${escapeHtml(applicantEmail)}, ${escapeHtml(applicantPhone)})</p>
    ${cvUrl ? `<p><strong>Resume:</strong> <a href="${escapeHtml(cvUrl)}">${escapeHtml(cvUrl)}</a></p>` : ""}
    ${coverLetter ? `<p><strong>Cover Letter:</strong></p><p>${escapeHtml(coverLetter)}</p>` : ""}
  </div>`;
  sendMockEmail(ADMIN_NOTIFICATION_EMAIL, `[Nerou Finder] New Application: ${job.title}`, notifyHtml, "job_application");

  res.json({ success: true, application });
});

app.get("/api/press", (req, res) => {
  const db = readDb();
  res.json(db.pressReleases || []);
});

app.post("/api/admin/press", (req, res) => {
  const { id, title, titleAr, date, summary, summaryAr, content, contentAr } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  if (!db.pressReleases) db.pressReleases = [];

  const targetId = id || `press-${Date.now()}`;
  const idx = db.pressReleases.findIndex(p => p.id === targetId);

  const updatedPress: PressRelease = {
    id: targetId,
    title: title || "",
    titleAr: titleAr || "",
    date: date || new Date().toISOString().split("T")[0],
    summary: summary || "",
    summaryAr: summaryAr || "",
    content: content || "",
    contentAr: contentAr || ""
  };

  if (idx !== -1) {
    db.pressReleases[idx] = updatedPress;
  } else {
    db.pressReleases.push(updatedPress);
  }

  writeDb(db);
  logAudit(
    actor.id,
    actor.name,
    actor.role,
    idx !== -1 ? "UPDATE_PRESS" : "CREATE_PRESS",
    targetId,
    "PressRelease",
    { title }
  );

  res.json({ success: true, press: updatedPress });
});

app.get("/api/admin/partnerships", (req, res) => {
  const db = readDb();
  res.json(db.partnershipRequests || []);
});

app.post("/api/partnerships", publicWriteRateLimiter, (req, res) => {
  const { companyName, contactName, email, phone, type, message } = req.body;
  const db = readDb();
  if (!db.partnershipRequests) db.partnershipRequests = [];

  const newReq: PartnershipRequest = {
    id: `partner-${Date.now()}`,
    companyName: companyName || "",
    contactName: contactName || "",
    email: email || "",
    phone: phone || "",
    type: type || "OTHER",
    message: message || "",
    status: "NEW",
    createdDate: new Date().toISOString()
  };

  db.partnershipRequests.push(newReq);
  writeDb(db);

  res.json({ success: true, partnershipRequest: newReq });
});

app.put("/api/admin/partnerships/:id", (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  const actor = getAuditActor(req);
  const db = readDb();
  if (!db.partnershipRequests) db.partnershipRequests = [];

  const idx = db.partnershipRequests.findIndex(p => p.id === id);
  if (idx === -1) return res.status(404).json({ error: "Partnership request not found" });

  db.partnershipRequests[idx].status = status;
  writeDb(db);

  logAudit(
    actor.id,
    actor.name,
    actor.role,
    "UPDATE_PARTNERSHIP",
    id,
    "PartnershipRequest",
    { status }
  );

  res.json({ success: true, partnershipRequest: db.partnershipRequests[idx] });
});

// -----------------------------------------------------------------------------
// SAVED PROPERTIES ENDPOINTS (FIX 1)
// -----------------------------------------------------------------------------
app.post("/api/saved-properties", authMiddleware, async (req, res) => {
  const { propertyId } = req.body;
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.user?.id;

  if (!userId || !propertyId) {
    return res.status(400).json({ error: "Missing userId or propertyId" });
  }

  try {
    const existing = await prisma.savedProperty.findFirst({
      where: { userId, propertyId }
    });

    if (existing) {
      return res.json({ success: true, savedProperty: existing, message: "Already saved" });
    }

    const saved = await prisma.savedProperty.create({
      data: {
        id: `sp-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        userId,
        propertyId,
        createdDate: new Date().toISOString()
      }
    });

    res.json({ success: true, savedProperty: saved });
  } catch (err) {
    console.error("Error saving property:", err);
    res.status(500).json({ error: "Failed to save property" });
  }
});

app.delete("/api/saved-properties/:id", authMiddleware, async (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.user?.id;

  try {
    const record = await prisma.savedProperty.findFirst({
      where: { id, userId }
    });

    if (!record) {
      return res.status(404).json({ error: "Saved property record not found or unauthorized" });
    }

    await prisma.savedProperty.delete({
      where: { id }
    });

    res.json({ success: true });
  } catch (err) {
    console.error("Error deleting saved property:", err);
    res.status(500).json({ error: "Failed to delete saved property" });
  }
});

// Custom endpoint to toggle/delete by propertyId directly
app.delete("/api/saved-properties/property/:propertyId", authMiddleware, async (req, res) => {
  const { propertyId } = req.params;
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.user?.id;

  try {
    const record = await prisma.savedProperty.findFirst({
      where: { propertyId, userId }
    });

    if (!record) {
      return res.status(404).json({ error: "Saved property record not found" });
    }

    await prisma.savedProperty.delete({
      where: { id: record.id }
    });

    res.json({ success: true });
  } catch (err) {
    console.error("Error deleting saved property:", err);
    res.status(500).json({ error: "Failed to delete saved property" });
  }
});

app.get("/api/saved-properties", authMiddleware, async (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.user?.id;

  if (!userId) {
    return res.status(400).json({ error: "User unauthorized" });
  }

  try {
    const list = await prisma.savedProperty.findMany({
      where: { userId }
    });
    res.json(list);
  } catch (err) {
    console.error("Error listing saved properties:", err);
    res.status(500).json({ error: "Failed to list saved properties" });
  }
});

// Lightweight aggregate for the Agent dashboard's "Saved-By Count" stat: how many distinct
// SavedProperty rows point at any of this agent's listings. No such aggregate existed anywhere
// yet (checked - only per-user "my saved list" endpoints above existed), so this adds the one
// minimal query needed rather than a whole new saved-properties surface. Self, the agent's own
// org admin, or a platform admin may look this up; anyone else gets 403.
app.get("/api/agents/:id/saved-count", authMiddleware, async (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const actor = authReq.user;
  if (!actor) return res.status(401).json({ error: "Access token missing or invalid." });

  const { id: agentId } = req.params;
  const db = readDb();
  const targetAgent = db.users.find(u => u.id === agentId);
  if (!targetAgent) return res.status(404).json({ error: "Agent not found." });
  const actorDbUser = db.users.find(u => u.id === actor.id);

  const isSelf = actor.id === agentId;
  const isPlatformStaff = actor.role === UserRole.PLATFORM_ADMIN || actor.role === UserRole.SUPER_ADMIN;
  const isOrgAdmin = !!targetAgent.orgId && actorDbUser?.orgId === targetAgent.orgId &&
    (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!isSelf && !isPlatformStaff && !isOrgAdmin) {
    return res.status(403).json({ error: "Not authorized to view this agent's saved-by count." });
  }

  try {
    const propertyIds = db.properties.filter(p => p.agentId === agentId).map(p => p.id);
    if (propertyIds.length === 0) return res.json({ count: 0 });
    const count = await prisma.savedProperty.count({ where: { propertyId: { in: propertyIds } } });
    res.json({ count });
  } catch (err) {
    console.error("Error computing agent saved-by count:", err);
    res.status(500).json({ error: "Failed to compute saved-by count." });
  }
});

// -----------------------------------------------------------------------------
// SAVED SEARCHES & ALERTS ENDPOINTS (FIX 2)
// -----------------------------------------------------------------------------
// -----------------------------------------------------------------------------
// "TELL ME WHEN ONE IS LISTED" (src/lib/wantedAlerts.ts): a visitor whose search finds nothing leaves an email address, confirms it from a
// link, and gets ONE email when a matching home is published. No account needed; every email can be stopped with one click.
// -----------------------------------------------------------------------------
const wantedFile = () => process.env.WANTED_ALERTS_FILE || path.join(uploadsDir, ".wanted-alerts.json");
let wantedCache: { file: string; store: WantedStore } | null = null;

function wantedStore(): WantedStore {
  const file = wantedFile();
  if (!wantedCache || wantedCache.file !== file) {
    let store: WantedStore = { alerts: [], seen: [] };
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf-8"));
      if (raw && Array.isArray(raw.alerts) && Array.isArray(raw.seen)) store = raw;
    } catch { /* nothing saved yet */ }
    wantedCache = { file, store };
  }
  return wantedCache.store;
}

function saveWanted(): void {
  if (!wantedCache) return;
  try { fs.writeFileSync(wantedCache.file, JSON.stringify(wantedCache.store)); } catch (err) { console.error("Could not save the property alerts:", err); }
}

const wantedOrigin = (req?: { get(name: string): string | undefined; secure?: boolean; headers: Record<string, unknown> }) =>
  process.env.APP_URL || (req ? requestOrigin(req) : "https://www.neroufinder.com");

function sendWantedEmail(to: string, lang: "en" | "ar", parts: EmailParts, type: string): void {
  sendMockEmail(to, `[Nerou Finder] ${parts.subject}`, generateNotificationEmailHtml(parts.title, lang === "ar" ? "عزيزي العميل" : "there", parts.body), type);
}

/** Looks at the homes published now and emails the people who asked for one like it. Returns how many emails it sent. */
export function runWantedSweep(opts: { db?: DatabaseState; now?: number; origin?: string } = {}): number {
  const db = opts.db ?? readDb();
  const now = opts.now ?? Date.now();
  const origin = opts.origin ?? wantedOrigin();
  const store = wantedStore();
  const published = db.properties.filter(p => p.listingStatus === ListingStatus.PUBLISHED && p.verificationStatus === VerificationStatus.APPROVED);
  const due = sweepStore(store, published, now);
  for (const { alert, homes } of due) {
    if (alert.email) {
      const stopUrl = `${origin}/api/wanted-alerts/stop?token=${alert.token}`;
      sendWantedEmail(alert.email, alert.lang, wantedMatchEmail({
        criteria: alert.criteria, searchUrl: origin, stopUrl,
        homes: homes.map(h => ({ title: h.title, price: h.price, district: h.district || "", url: `${origin}/properties/${h.id}` }))
      }), "wanted_alert_match");
    }
    if (alert.push) void pushToDevice(alert.push, wantedPushPayload({ lang: alert.lang, homes, origin }));
  }
  saveWanted();
  return due.length;
}

// ---- Notifications on the visitor's device (the installed app, or the browser) ----
// The server signs each notification with its own key pair (VAPID). The pair is made on first use and kept on the persistent disk, so
// nothing has to be pasted anywhere; VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the environment replace it when someone prefers that.
interface VapidKeys { publicKey: string; privateKey: string }
let vapidCache: VapidKeys | null = null;
// web-push is an ES module: loaded when first needed (a plain require of it would not work from the compiled server)
const loadWebPush = () => import("web-push");
async function vapidKeys(): Promise<VapidKeys> {
  if (vapidCache) return vapidCache;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return (vapidCache = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY });
  const file = process.env.VAPID_KEYS_FILE || path.join(uploadsDir, ".vapid-keys.json");
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf-8"));
    if (saved?.publicKey && saved?.privateKey) return (vapidCache = saved);
  } catch { /* none yet */ }
  const fresh = (await loadWebPush()).generateVAPIDKeys();
  try { fs.writeFileSync(file, JSON.stringify(fresh), { mode: 0o600 }); } catch (err) { console.error("Could not save the notification keys:", err); }
  return (vapidCache = fresh);
}

type PushPayload = { title: string; body: string; url: string };
type PushSender = (sub: PushSub, payload: PushPayload) => Promise<void>;
const realPushSender: PushSender = async (sub, payload) => {
  const keys = await vapidKeys();
  await (await loadWebPush()).sendNotification(sub, JSON.stringify(payload), {
    TTL: 24 * 3600, urgency: "normal", vapidDetails: { subject: wantedOrigin(), publicKey: keys.publicKey, privateKey: keys.privateKey }
  });
};
let pushSender: PushSender = realPushSender;
/** For tests: replaces the sender (and puts the real one back when called with no argument). */
export function setPushSender(fn?: PushSender): void { pushSender = fn || realPushSender; }

/** Sends one notification. A device that has gone (app removed, permission withdrawn) answers 404/410: it is forgotten. Never throws. */
async function pushToDevice(sub: PushSub, payload: PushPayload): Promise<void> {
  try {
    await pushSender(sub, payload);
  } catch (err: any) {
    if (err?.statusCode === 404 || err?.statusCode === 410) {
      for (const a of wantedStore().alerts) if (a.push?.endpoint === sub.endpoint) delete a.push;
      saveWanted();
    } else {
      console.error("Notification could not be sent:", err?.statusCode || err?.message || err);
    }
  }
}

app.get("/api/push/public-key", async (_req, res) => {
  try {
    res.set("Cache-Control", "no-store").json({ key: (await vapidKeys()).publicKey });
  } catch (err) {
    console.error("Could not prepare the notification key:", err);
    res.status(500).json({ error: "Notifications are not available right now." });
  }
});

app.post("/api/wanted-alerts", publicWriteRateLimiter, (req, res) => {
  // the visitor can be reached by email, by a notification on this device, or both
  const push = req.body?.push ? cleanPushSubscription(req.body.push) : null;
  if (req.body?.push && !push) return res.status(400).json({ error: "This device could not be registered for notifications." });
  const typedEmail = String(req.body?.email ?? "").trim() !== "";
  const email = typedEmail ? validEmail(req.body?.email) : null;
  if ((typedEmail && !email) || (!email && !push)) return res.status(400).json({ error: "Enter a valid email address." });
  const criteria = cleanCriteria(req.body?.criteria);
  if (!criteria) return res.status(400).json({ error: "Choose what you are looking for first: rent or buy, a kind of home, or an area." });
  if (req.body?.consent !== true) return res.status(400).json({ error: "Please agree to receive the email." });
  const lang = req.body?.lang === "ar" ? "ar" : "en";
  const result = addAlert(wantedStore(), { ...(email ? { email } : {}), ...(push ? { push } : {}), lang, criteria }, Date.now(), crypto.randomBytes(18).toString("hex"));
  if (result.status === "limit") return res.status(429).json({ error: "You already have 3 alerts on this address. Wait for one to arrive, or cancel one from its email." });
  if (result.status === "full") return res.status(503).json({ error: "Alerts are busy right now. Please try again later." });
  if (result.status === "created") {
    const origin = wantedOrigin(req);
    if (email) sendWantedEmail(email, lang, wantedConfirmEmail({
      criteria, confirmUrl: `${origin}/api/wanted-alerts/confirm?token=${result.alert.token}`, stopUrl: `${origin}/api/wanted-alerts/stop?token=${result.alert.token}`
    }), "wanted_alert_confirm");
    saveWanted();
  }
  // the same answer whether or not the address was already waiting: nothing here tells a stranger who has an alert
  res.json({ ok: true });
});

function wantedPage(res: express.Response, en: string, ar: string, status = 200) {
  const origin = wantedOrigin();
  res.status(status).type("html").set("Cache-Control", "no-store").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Nerou Finder</title></head><body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 20px;text-align:center"><h1 style="font-size:22px">${en}</h1><h1 dir="rtl" style="font-size:22px">${ar}</h1><p><a href="${origin}" style="color:#8a6d1c;font-weight:bold">neroufinder.com</a></p></body></html>`);
}

app.get("/api/wanted-alerts/confirm", (req, res) => {
  const found = confirmAlert(wantedStore(), String(req.query.token || ""), Date.now());
  if (!found) return wantedPage(res, "This link is no longer valid.", "هذا الرابط لم يعد صالحاً.", 404);
  saveWanted();
  wantedPage(res, "Done. We will email you when a matching property is listed.", "تم. سنراسلك عند إدراج عقار مطابق.");
});

app.get("/api/wanted-alerts/stop", (req, res) => {
  const removed = removeAlert(wantedStore(), String(req.query.token || ""));
  if (removed) saveWanted();
  wantedPage(res, "Your alert is cancelled and your address is removed.", "أُلغي التنبيه وحُذف عنوانك.");
});

app.post("/api/saved-searches", authMiddleware, async (req, res) => {
  const { name, filters } = req.body;
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.user?.id;

  if (!userId || !filters) {
    return res.status(400).json({ error: "Missing filters" });
  }

  try {
    const filterObj = typeof filters === "string" ? JSON.parse(filters) : filters;
    filterObj.customName = name || "Saved Search";
    const filtersStr = JSON.stringify(filterObj);

    const saved = await prisma.savedSearch.create({
      data: {
        id: `ss-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        userId,
        filters: filtersStr,
        createdDate: new Date().toISOString(),
        lastNotifiedDate: new Date().toISOString(),
        newMatchesCount: 0
      }
    });

    const returnedSearch = {
      ...saved,
      name: name || "Saved Search"
    };

    res.json({ success: true, savedSearch: returnedSearch });
  } catch (err) {
    console.error("Error creating saved search:", err);
    res.status(500).json({ error: "Failed to create saved search" });
  }
});

app.get("/api/saved-searches", authMiddleware, async (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.user?.id;

  if (!userId) {
    return res.status(400).json({ error: "User unauthorized" });
  }

  try {
    const list = await prisma.savedSearch.findMany({
      where: { userId }
    });

    const result = list.map((item: any) => {
      let parsedFilters: any = {};
      try {
        parsedFilters = JSON.parse(item.filters);
      } catch (e) {}
      return {
        ...item,
        name: parsedFilters.customName || "Saved Search"
      };
    });

    res.json(result);
  } catch (err) {
    console.error("Error listing saved searches:", err);
    res.status(500).json({ error: "Failed to list saved searches" });
  }
});

app.delete("/api/saved-searches/:id", authMiddleware, async (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.user?.id;

  try {
    const record = await prisma.savedSearch.findFirst({
      where: { id, userId }
    });

    if (!record) {
      return res.status(404).json({ error: "Saved search not found or unauthorized" });
    }

    await prisma.savedSearch.delete({
      where: { id }
    });

    res.json({ success: true });
  } catch (err) {
    console.error("Error deleting saved search:", err);
    res.status(500).json({ error: "Failed to delete saved search" });
  }
});

app.post("/api/saved-searches/:id/reset", authMiddleware, async (req, res) => {
  const { id } = req.params;
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.user?.id;

  try {
    const record = await prisma.savedSearch.findFirst({
      where: { id, userId }
    });

    if (!record) {
      return res.status(404).json({ error: "Saved search not found or unauthorized" });
    }

    const updated = await prisma.savedSearch.update({
      where: { id },
      data: { newMatchesCount: 0 }
    });

    res.json({ success: true, savedSearch: updated });
  } catch (err) {
    console.error("Error resetting match counter:", err);
    res.status(500).json({ error: "Failed to reset counter" });
  }
});

// -----------------------------------------------------------------------------
// MEDIA MULTI-UPLOAD ENDPOINT (FIX 3)
// -----------------------------------------------------------------------------
async function applyWatermark(inputPath: string, outputPath: string) {
  try {
    const db = readDb();
    const cfg = (db.aiConfig || {}) as any;
    const text = cfg.watermarkText || "Nerou Finder";
    const logoType = cfg.watermarkLogoType || "gold_diamond";

    // Load original image metadata
    const image = sharp(inputPath);
    const metadata = await image.metadata();
    const width = metadata.width || 1200;
    const height = metadata.height || 800;

    // Scale watermark proportion to image size (e.g. baseline 1200px width)
    const scaleFactor = Math.max(0.5, Math.min(1.5, width / 1200));
    const wmWidth = Math.round(220 * scaleFactor);
    const wmHeight = Math.round(60 * scaleFactor);

    // Positions: bottom-right corner
    const marginRight = Math.round(30 * scaleFactor);
    const marginBottom = Math.round(30 * scaleFactor);

    // Dynamic brand logo select
    let logoSvg = "";
    if (logoType === "gold_diamond") {
      logoSvg = `
        <path d="M 0,12 L 12,0 L 24,12 L 12,24 Z" fill="#bf9b30" />
        <path d="M 3.5,12 L 12,3.5 L 20.5,12 L 12,20.5 Z" fill="none" stroke="#1a1918" stroke-width="1.5" />
        <circle cx="12" cy="12" r="3" fill="#bf9b30" />
      `;
    } else if (logoType === "simple_circle") {
      logoSvg = `
        <circle cx="12" cy="12" r="10" fill="none" stroke="#bf9b30" stroke-width="2" />
        <circle cx="12" cy="12" r="5" fill="#bf9b30" />
      `;
    } else if (logoType === "minimal_line") {
      logoSvg = `
        <line x1="0" y1="4" x2="24" y2="4" stroke="#bf9b30" stroke-width="3" />
        <line x1="4" y1="12" x2="20" y2="12" stroke="#bf9b30" stroke-width="2" />
        <line x1="8" y1="20" x2="16" y2="20" stroke="#bf9b30" stroke-width="1" />
      `;
    }

    const svgWidth = wmWidth + 40;
    const svgHeight = wmHeight;

    const fontSizeTitle = Math.round(14 * scaleFactor);
    const fontSizeSub = Math.round(9 * scaleFactor);
    const textX = logoSvg ? Math.round(32 * scaleFactor) : 0;
    const textYTitle = Math.round(16 * scaleFactor);
    const textYSub = Math.round(28 * scaleFactor);

    const svgString = `
      <svg width="${svgWidth}" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}" xmlns="http://www.w3.org/2000/svg">
        <g opacity="0.8">
          <!-- Translucent background box for high legibility on any dark or light photo -->
          <rect x="0" y="0" width="${svgWidth}" height="${svgHeight}" rx="6" fill="#1a1918" opacity="0.45" />
          <g transform="translate(${Math.round(8 * scaleFactor)}, ${Math.round(8 * scaleFactor)})">
            ${logoSvg ? `<g transform="scale(${scaleFactor})">${logoSvg}</g>` : ""}
            <text x="${textX}" y="${textYTitle}" font-family="'Playfair Display', Georgia, serif" font-size="${fontSizeTitle}" font-weight="bold" fill="#bf9b30">${text}</text>
            <text x="${textX}" y="${textYSub}" font-family="sans-serif" font-size="${fontSizeSub}" font-weight="500" fill="#a8a4a0" letter-spacing="0.5">neroufinder.qa</text>
          </g>
        </g>
      </svg>
    `;

    // Composite SVG watermark in bottom-right corner
    const left = width - svgWidth - marginRight;
    const top = height - svgHeight - marginBottom;

    await image
      .composite([{
        input: Buffer.from(svgString),
        top: Math.max(0, top),
        left: Math.max(0, left),
      }])
      .toFile(outputPath);

    console.log(`Watermark applied successfully! Saved to: ${outputPath}`);
  } catch (err) {
    console.error("Error applying watermark with sharp:", err);
    // Fallback: copy input to output on failure
    try {
      if (inputPath !== outputPath) {
        fs.copyFileSync(inputPath, outputPath);
      }
    } catch (copyErr) {
      console.error("Fallback file copy failed:", copyErr);
    }
  }
}

// Generates a mid-size (960px-wide) JPEG copy of an already-watermarked image, for grid/card
// views that render many properties at once - without this, a listing grid loads every
// card's full-resolution original just to show it at a fraction of its size. Best-effort:
// a thumbnail failure must never fail the upload/sync it's part of, so callers don't need to
// check its result - a missing thumb file just means the frontend's <img onError> fallback to
// the full image kicks in (see getThumbnailUrl() in src/lib/images.ts).
async function generateThumbnail(inputPath: string, outputPath: string): Promise<void> {
  try {
    await sharp(inputPath).resize({ width: 960, withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toFile(outputPath);
  } catch (err) {
    console.error(`Failed to generate thumbnail for ${inputPath}:`, err);
  }
}

app.post("/api/media/upload", authMiddleware, uploadRateLimiter, (req, res, next) => {
  upload.array("files")(req, res, (err: any) => {
    if (err) {
      return res.status(400).json({ error: err.message || "File upload failed." });
    }
    next();
  });
}, async (req, res) => {
  const files = req.files as Express.Multer.File[];
  if (!files || files.length === 0) {
    return res.status(400).json({ error: "No files uploaded." });
  }

  // Content-sniff every file against its declared mimetype before doing anything else with
  // it - reject (and clean up) the whole batch if any file's real bytes don't match what it
  // claimed to be, rather than trusting the client-supplied Content-Type header alone.
  for (const file of files) {
    const head = Buffer.alloc(12);
    const fd = fs.openSync(path.join(uploadsDir, file.filename), "r");
    fs.readSync(fd, head, 0, 12, 0);
    fs.closeSync(fd);
    if (!fileMatchesDeclaredType(head, file.mimetype)) {
      for (const f of files) {
        try { fs.unlinkSync(path.join(uploadsDir, f.filename)); } catch {}
      }
      return res.status(400).json({ error: "One or more files do not match their declared file type." });
    }
  }

  // Profile/org avatar & logo uploads should never carry the visible property-photo
  // watermark. Callers opt out via ?type=avatar (query) or an "uploadType=avatar" form
  // field - default (no param) keeps the existing watermark-every-upload behavior so
  // every other caller of this shared endpoint is unaffected.
  const uploadType = (req.query.type as string | undefined) || (req.body && (req.body as any).uploadType);
  const skipWatermark = uploadType === "avatar";

  const urls = [];

  for (const file of files) {
    const filename = file.filename;
    const uploadedPath = path.join(uploadsDir, filename);
    const originalPath = path.join(uploadsDir, "original-" + filename);

    if (skipWatermark) {
      // Serve the raw uploaded file as-is - no watermark composite step.
      urls.push(`/assets/uploads/${filename}`);
      continue;
    }

    try {
      // 1. Store the raw/unwatermarked copy as 'original-<filename>'
      fs.copyFileSync(uploadedPath, originalPath);

      // 2. Apply watermark on originalPath and write back to uploadedPath
      await applyWatermark(originalPath, uploadedPath);

      // 3. Small grid/card-sized copy, generated from the already-watermarked file so the
      // watermark is never lost on the lighter-weight variant.
      await generateThumbnail(uploadedPath, path.join(uploadsDir, "thumb-" + filename));
    } catch (err) {
      console.error("Failed to copy or watermark image file:", err);
    }

    urls.push(`/assets/uploads/${filename}`);
  }

  res.json({ urls, fileUrls: urls });
});

// =============================================================================
// GDPR & QATAR LAW NO.13 PRIVACY & DATA PORTABILITY COMPLIANCE ENDPOINTS
// =============================================================================
app.post("/api/user/delete-account", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const isAdmin = authReq.user?.role === UserRole.PLATFORM_ADMIN || authReq.user?.role === UserRole.SUPER_ADMIN;
  const requestedUserId = req.body.userId;
  // Users may only scrub their own account; only a platform admin may act on someone else's behalf
  const userId = isAdmin && requestedUserId ? requestedUserId : authReq.user?.id;
  if (!userId) return res.status(400).json({ error: "User ID is required" });
  if (!isAdmin && requestedUserId && requestedUserId !== authReq.user?.id) {
    return res.status(403).json({ error: "You may only delete your own account." });
  }

  const db = readDb();
  
  // Find User
  const userIdx = db.users.findIndex(u => u.id === userId);
  if (userIdx === -1) return res.status(404).json({ error: "User not found" });

  const userEmail = db.users[userIdx].email;

  // 1. Permanently remove personal identification details of the user (scrubbing)
  db.users[userIdx].fullName = "Scrubbed Account (Deleted)";
  db.users[userIdx].phone = "00000000";
  if (db.users[userIdx].bio) db.users[userIdx].bio = "Personal details permanently deleted per Qatar Law No. 13 of 2016";
  db.users[userIdx].avatarUrl = "";
  db.users[userIdx].verificationStatus = VerificationStatus.REJECTED;
  // the WhatsApp number that could add listings to this account is forgotten with it
  void prisma.waLink.deleteMany({ where: { userId } }).catch(() => {});

  // 2. Suspend all active listings associated with this user
  let propertiesSuspended = 0;
  db.properties.forEach(p => {
    if (p.agentId === userId) {
      p.listingStatus = ListingStatus.SUSPENDED;
      propertiesSuspended++;
    }
  });

  writeDb(db);

  // 3. Log into Audit Trail - actor is always the authenticated caller (which may be an
  // admin acting on someone else's behalf), never client-supplied, so the trail always
  // shows who actually performed the deletion, not just who was deleted.
  logAudit(
    authReq.user?.id || "unknown",
    authReq.user?.fullName || "Self",
    (authReq.user?.role as UserRole) || UserRole.REGISTERED,
    "PERMANENT_ACCOUNT_DELETION_SCRUB",
    userId,
    "User",
    { userEmail, propertiesSuspended, timestamp: new Date().toISOString() }
  );

  res.json({
    success: true,
    message: "Your profile has been fully scrubbed and personal data permanently expunged, in full compliance with Qatar's Personal Data Privacy Law (No. 13 of 2016). All your active listings have been suspended."
  });
});

app.get("/api/user/export-data", authMiddleware, (req, res) => {
  const authReq = req as AuthenticatedRequest;
  const isAdmin = authReq.user?.role === UserRole.PLATFORM_ADMIN || authReq.user?.role === UserRole.SUPER_ADMIN;
  const requestedUserId = req.query.userId as string | undefined;
  // Users may only export their own data; only a platform admin may act on someone else's behalf
  const userId = isAdmin && requestedUserId ? requestedUserId : authReq.user?.id;
  if (!userId) return res.status(400).json({ error: "User ID is required" });
  if (!isAdmin && requestedUserId && requestedUserId !== authReq.user?.id) {
    return res.status(403).json({ error: "You may only export your own data." });
  }

  const db = readDb();
  const user = db.users.find(u => u.id === userId);
  if (!user) return res.status(404).json({ error: "User not found" });

  // Gather all data associated with this user
  const userProperties = db.properties.filter(p => p.agentId === userId);
  const userLeads = db.leads.filter(l => l.agentId === userId);
  const userTickets = (db.supportTickets || []).filter(t => t.userId === userId);
  const auditActions = db.auditLogs.filter(a => a.actorId === userId);

  // Build the data portability envelope
  const exportPayload = {
    exportDate: new Date().toISOString(),
    regulatoryFramework: "Qatar Law No. 13 of 2016 on Protecting Personal Data Privacy",
    dataSubject: {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      whatsapp: user.whatsapp || "Not Provided",
      role: user.role,
      specialties: user.specialties || [],
      languages: user.languages || [],
      verificationStatus: user.verificationStatus,
      createdDate: user.createdDate
    },
    organization: db.organizations.find(o => o.id === user.orgId) || null,
    properties: userProperties.map(p => ({
      id: p.id,
      listingId: p.listingId,
      title: p.title,
      price: p.price,
      city: p.city,
      district: p.district,
      listingStatus: p.listingStatus,
      createdDate: p.createdDate
    })),
    leads: userLeads.map(l => ({
      id: l.id,
      visitorName: l.visitorName,
      message: l.message,
      contactMethod: l.contactMethod,
      status: l.status,
      createdDate: l.createdDate
    })),
    supportTickets: userTickets,
    recentAuditLogs: auditActions
  };

  res.setHeader("Content-Disposition", `attachment; filename=nerou-data-export-${userId}.json`);
  res.setHeader("Content-Type", "application/json");
  res.send(JSON.stringify(exportPayload, null, 2));
});

// -----------------------------------------------------------------------------
// SEO INFRASTRUCTURE: landing pages, Arabic URLs (/ar/...), sitemap, robots, llms.txt, IndexNow
//
// Search engines get real HTML for every page that matters: its own title, description,
// canonical, English/Arabic alternates, structured data and the content itself, with internal
// links between pages. The app loads over the top for people. See src/lib/seo.ts for the rules.
// -----------------------------------------------------------------------------
type SeoPageText = { title: string; description: string; h1: string; intro: string };
const SEO_PAGES: Record<string, { en: SeoPageText; ar: SeoPageText }> = {
  "/": {
    en: {
      title: "Nerou Finder | Verified Property Listings in Qatar",
      description: "Properties for rent and sale in Qatar from licence-verified agents, with availability confirmed before publishing. One unit, one listing.",
      h1: "Verified property listings in Qatar",
      intro: "Nerou Finder lists properties for rent, for sale and off-plan across Qatar. Every agent's licence is verified, and a listing's availability is confirmed before it is published."
    },
    ar: {
      title: "نيرو فايندر | عقارات موثّقة في قطر",
      description: "عقارات للإيجار والبيع في قطر من وسطاء موثّقي الرخصة، مع تأكيد توفر كل عقار قبل نشره. وحدة واحدة، إعلان واحد.",
      h1: "عقارات موثّقة في قطر",
      intro: "يعرض نيرو فايندر عقارات للإيجار والبيع وعلى الخريطة في أنحاء قطر. يتم التحقق من رخصة كل وسيط، ويُؤكَّد توفر كل عقار قبل نشره."
    }
  },
  "/plans-pricing": {
    en: {
      title: "Plans for Agents, Companies and Developers | Nerou Finder",
      description: "List properties in Qatar with unlimited listings and every feature, as an independent agent, a real-estate company or a developer. Send a request, or start a 60-day free trial. Includes a sales desk for clients, follow-ups, viewings and commission.",
      h1: "Plans for agents, real-estate companies and developers",
      intro: "Choose a plan to publish verified listings in Qatar: unlimited listings and every feature in each plan. Send a request and our team replies with the plan and price that suit you. Every plan includes the Sales Desk: pipeline, email follow-up reminders, viewing schedule, deals and commission, and Excel reports."
    },
    ar: {
      title: "الباقات للوسطاء والشركات العقارية والمطورين | نيرو فايندر",
      description: "انشر عقاراتك في قطر بعقارات غير محدودة وجميع المزايا، كوسيط مستقل أو شركة عقارية أو مطور عقاري. أرسل طلبك أو ابدأ تجربة مجانية 60 يومًا. تشمل مكتب مبيعات للعملاء والمتابعات والمعاينات والعمولات.",
      h1: "الباقات للوسطاء والشركات العقارية والمطورين",
      intro: "اختر باقة لنشر إعلانات موثّقة في قطر: عقارات غير محدودة وجميع المزايا في كل باقة. أرسل طلبك وسيرد عليك فريقنا بالباقة والسعر المناسبين لك. تشمل كل باقة مكتب المبيعات: مسار المبيعات، وتذكيرات المتابعة بالإيميل، وجدول المعاينات، والصفقات والعمولات، وتقارير إكسل."
    }
  },
  "/help-center": {
    en: { title: "Help Center | Nerou Finder", description: "Answers about searching, listing, verification and subscriptions on Nerou Finder.", h1: "Help Center", intro: "Answers about searching, listing, verification and subscriptions on Nerou Finder." },
    ar: { title: "مركز المساعدة | نيرو فايندر", description: "إجابات عن البحث والنشر والتوثيق والاشتراكات في نيرو فايندر.", h1: "مركز المساعدة", intro: "إجابات عن البحث والنشر والتوثيق والاشتراكات في نيرو فايندر." }
  },
  "/app": {
    en: { title: "Get the Nerou Finder app | Free for Android and iPhone", description: "Put Nerou Finder on your phone's home screen as an app. Free for Android and iPhone, no store and no sign-up: verified Qatar properties one tap away.", h1: "Get the Nerou Finder app", intro: "Put Nerou Finder on your phone's home screen as an app. It is free for Android and iPhone, needs no store and no sign-up, and opens Qatar's verified properties in one tap. On Android press Install; on an iPhone use Share, then Add to Home Screen." },
    ar: { title: "حمّل تطبيق نيرو فايندر | مجاناً لأندرويد وآيفون", description: "ضع نيرو فايندر على شاشة هاتفك الرئيسية كتطبيق. مجاني لأندرويد وآيفون، دون متجر ودون تسجيل: عقارات قطر الموثّقة بضغطة واحدة.", h1: "حمّل تطبيق نيرو فايندر", intro: "ضع نيرو فايندر على شاشة هاتفك الرئيسية كتطبيق. مجاني لأندرويد وآيفون، ولا يحتاج متجراً ولا تسجيلاً، ويفتح عقارات قطر الموثّقة بضغطة واحدة. في أندرويد اضغط «ثبّت»، وفي الآيفون استخدم زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»." }
  },
  "/careers": {
    en: { title: "Careers | Nerou Finder", description: "Open roles at Nerou Finder, the verified property marketplace for Qatar.", h1: "Careers at Nerou Finder", intro: "Open roles at Nerou Finder, the verified property marketplace for Qatar." },
    ar: { title: "الوظائف | نيرو فايندر", description: "الوظائف المتاحة في نيرو فايندر، سوق العقارات الموثّقة في قطر.", h1: "الوظائف في نيرو فايندر", intro: "الوظائف المتاحة في نيرو فايندر، سوق العقارات الموثّقة في قطر." }
  },
  "/press": {
    en: { title: "Press | Nerou Finder", description: "News and press releases from Nerou Finder.", h1: "Press", intro: "News and press releases from Nerou Finder." },
    ar: { title: "الأخبار الصحفية | نيرو فايندر", description: "أخبار وبيانات صحفية من نيرو فايندر.", h1: "الأخبار الصحفية", intro: "أخبار وبيانات صحفية من نيرو فايندر." }
  },
  "/partnerships": {
    en: { title: "Our Partners | Nerou Finder", description: "The real-estate companies, brokerages and developers that subscribed to Nerou Finder, and how to partner with us in Qatar.", h1: "Our partners", intro: "The real-estate companies, brokerages and developers that subscribed to Nerou Finder, and how agencies, developers, banks and service companies in Qatar can partner with us." },
    ar: { title: "شركاؤنا | نيرو فايندر", description: "الشركات العقارية وشركات الوساطة والمطورون المشتركون في نيرو فايندر، وكيف تصبح شريكًا لنا في قطر.", h1: "شركاؤنا", intro: "الشركات العقارية وشركات الوساطة والمطورون المشتركون في نيرو فايندر، وكيف يمكن للمكاتب والمطورين والبنوك وشركات الخدمات في قطر الشراكة معنا." }
  },
  "/legal": {
    en: { title: "Terms and Privacy | Nerou Finder", description: "The terms of use and privacy policy of Nerou Finder.", h1: "Terms and privacy", intro: "The terms of use and privacy policy of Nerou Finder." },
    ar: { title: "الشروط والخصوصية | نيرو فايندر", description: "شروط الاستخدام وسياسة الخصوصية في نيرو فايندر.", h1: "الشروط والخصوصية", intro: "شروط الاستخدام وسياسة الخصوصية في نيرو فايندر." }
  },
  "/projects": {
    en: { title: "New Property Projects in Qatar | Nerou Finder", description: "Off-plan and new development projects in Qatar from verified developers.", h1: "New property projects in Qatar", intro: "Off-plan and new development projects in Qatar from verified developers." },
    ar: { title: "مشاريع عقارية جديدة في قطر | نيرو فايندر", description: "مشاريع على الخريطة وتطويرات جديدة في قطر من مطورين موثّقين.", h1: "مشاريع عقارية جديدة في قطر", intro: "مشاريع على الخريطة وتطويرات جديدة في قطر من مطورين موثّقين." }
  },
  "/price-check": {
    en: {
      title: "Is This Rent or Price Fair? Free Price Check for Qatar | Nerou Finder",
      description: "Check whether the rent or price you were offered in Qatar is fair. Compared with the live listings in the same area, with the cheaper alternatives and a warning when a price looks too good to be true.",
      h1: "Is this price fair?",
      intro: "Enter the area, the property type and the price you were offered, even if it is from another website or a social media post. We compare it with the live listings in the same area and tell you if it is below, in line with or above the market, how many comparable listings are cheaper, and what a fair figure would be."
    },
    ar: {
      title: "هل هذا الإيجار أو السعر عادل؟ فحص مجاني للأسعار في قطر | نيرو فايندر",
      description: "تحقق إن كان الإيجار أو السعر الذي عُرض عليك في قطر عادلاً. مقارنة مع العقارات المعروضة فعلاً في المنطقة نفسها، مع البدائل الأرخص وتحذير حين يكون السعر أرخص من أن يكون حقيقياً.",
      h1: "هل هذا السعر عادل؟",
      intro: "أدخل المنطقة ونوع العقار والسعر الذي عُرض عليك، حتى لو كان من موقع آخر أو منشور على وسائل التواصل. نقارنه بالعقارات المعروضة فعلاً في المنطقة نفسها ونخبرك هل هو أقل من السوق أو مناسب أو أعلى منه، وكم عقاراً مماثلاً أرخص منه، وما السعر العادل."
    }
  },
  "/property-valuation": {
    en: {
      title: "What Is My Property Worth? Free Property Valuation in Qatar | Nerou Finder",
      description: "Get a free estimate of what your apartment, villa or property is worth in Qatar, worked out from the real listings in your area. A range, not a guess, with the listings it is based on.",
      h1: "What is your property worth?",
      intro: "Enter your area, property type and size to see an estimated sale price or monthly rent, calculated from the live listings around you, and talk to a verified agent in your area."
    },
    ar: {
      title: "كم يساوي عقاري؟ تقييم عقاري مجاني في قطر | نيرو فايندر",
      description: "احصل على تقدير مجاني لقيمة شقتك أو فيلتك أو عقارك في قطر، محسوب من العقارات المعروضة فعلاً في منطقتك. نطاق سعري مبني على عقارات حقيقية وليس تخميناً.",
      h1: "كم يساوي عقارك؟",
      intro: "أدخل المنطقة ونوع العقار ومساحته لتعرف السعر التقديري للبيع أو الإيجار الشهري، محسوباً من العقارات المعروضة حولك، وتواصل مع وسيط موثّق في منطقتك."
    }
  },
  "/area-guides": {
    en: { title: "Qatar Area Guides: Neighbourhoods, Lifestyle and Property | Nerou Finder", description: "Guides to Doha's neighbourhoods: West Bay, The Pearl, Lusail, Al Sadd and more, with the properties available in each.", h1: "Qatar area guides", intro: "Guides to Doha's neighbourhoods, with the properties available in each." },
    ar: { title: "أدلة مناطق قطر: الأحياء ونمط الحياة والعقارات | نيرو فايندر", description: "أدلة لأحياء الدوحة: الخليج الغربي واللؤلؤة ولوسيل والسد وغيرها، مع العقارات المتاحة في كل منها.", h1: "أدلة مناطق قطر", intro: "أدلة لأحياء الدوحة، مع العقارات المتاحة في كل منها." }
  }
};

// The free calculators (mortgage, rental yield, affordability): their text comes from one file shared with the app.
for (const c of CALC_TOOLS) {
  SEO_PAGES[c.path] = {
    en: { title: c.title.en, description: c.description.en, h1: c.h1.en, intro: c.intro.en },
    ar: { title: c.title.ar, description: c.description.ar, h1: c.h1.ar, intro: c.intro.ar }
  };
}

function seoShell(): string | null {
  for (const p of [path.join(process.cwd(), "dist", "index.html"), path.join(process.cwd(), "index.html")]) {
    try { if (fs.existsSync(p)) return fs.readFileSync(p, "utf-8"); } catch { /* try the next one */ }
  }
  return null;
}

/** The most useful landing pages (most listings first), as plain links with labels. */
function seoPopularSearches(db: DatabaseState, lang: SeoLang, limit = 12) {
  const all = buildLandingPages(db.properties);
  const popular = all
    .filter(l => l.indexable)
    .sort((a, b) => b.listings.length - a.listings.length || specificityOf(a) - specificityOf(b))
    .slice(0, limit)
    .map(l => ({ path: l.path, label: landingLabel(l, lang, db.locations) }));
  return withBoosted(db, lang, popular, 4).slice(0, limit);
}

// ---- Google Search Console (src/lib/searchConsole.ts): pages close to the first page of results get more links ----

interface SearchConsoleState {
  fetchedAt?: string; site?: string; from?: string; to?: string; error?: string; boostOff?: boolean; summary?: SearchSummary;
  /** what people searched that the site understands, and what it did about each (src/lib/queryGaps.ts) */
  demand?: Demand[];
  /** the small pages switched on because people search for them and we have the homes */
  publish?: LandingSpec[];
  autoPagesOff?: boolean;
}

/** The pages switched on by real searches, or none when the owner has turned that off. */
function applyDemandPages(state: SearchConsoleState) {
  setDemandSpecs(state.autoPagesOff ? [] : (state.publish || []));
}

let searchConsoleCache: SearchConsoleState | null = null;
const searchConsoleFile = () => path.join(uploadsDir, ".search-console.json");

function searchConsoleState(): SearchConsoleState {
  if (!searchConsoleCache) {
    try { searchConsoleCache = JSON.parse(fs.readFileSync(searchConsoleFile(), "utf-8")) as SearchConsoleState; } catch { searchConsoleCache = {}; }
    applyDemandPages(searchConsoleCache);
  }
  return searchConsoleCache;
}

function saveSearchConsole(state: SearchConsoleState, stateFile = searchConsoleFile()) {
  searchConsoleCache = state;
  applyDemandPages(state);
  try { fs.writeFileSync(stateFile, JSON.stringify(state)); } catch (err) { console.error("Could not save the Search Console results:", err); }
}

/** Asks Google for the latest results and keeps them. A failure keeps the previous results and records why. Never throws. */
export async function refreshSearchConsole(opts: { send?: typeof fetch; now?: number; stateFile?: string; account?: string } = {}): Promise<{ ok: boolean; error?: string }> {
  const account = parseServiceAccount(opts.account ?? process.env.GSC_SERVICE_ACCOUNT_JSON);
  if (!account) return { ok: false, error: "not configured" };
  const now = opts.now ?? Date.now();
  try {
    const host = new URL(process.env.APP_URL || "https://neroufinder.com").host;
    const got = await fetchSearchRows(account, host, { send: opts.send, now });
    const before = searchConsoleState();
    const gaps = analyseDemand(got.rows, readDb().properties);
    saveSearchConsole({ boostOff: before.boostOff, autoPagesOff: before.autoPagesOff, fetchedAt: new Date(now).toISOString(), site: got.site, from: got.from, to: got.to, summary: summarise(got.rows, got.pages, got.totals), demand: gaps.demand, publish: gaps.publish }, opts.stateFile);
    return { ok: true };
  } catch (err: any) {
    const error = String(err?.message || err).slice(0, 400);
    console.error("Search Console refresh failed:", error);
    saveSearchConsole({ ...searchConsoleState(), error }, opts.stateFile);
    return { ok: false, error };
  }
}

/** A page's name for a link to it, or null if it is not a page we would link to (gone, not indexed, unknown). */
function pageLabel(db: DatabaseState, pagePath: string, lang: SeoLang, built: { landings?: Landing[]; reports?: PriceReport[] }): string | null {
  if (parseLandingPath(pagePath)) {
    const l = (built.landings ??= buildLandingPages(db.properties)).find(x => x.indexable && x.path === pagePath);
    return l ? landingLabel(l, lang, db.locations) : null;
  }
  const wanted = parseReportPath(pagePath);
  if (wanted) {
    const r = findReport(built.reports ??= buildPriceReports(db.properties, db.locations), wanted.deal, wanted.slug);
    return r ? reportText(r, lang, { year: new Date().getFullYear() }).h1 : null;
  }
  const guide = parseGuidePath(pagePath);
  if (guide) return guide.kind === "hub" ? hubText(lang).h1 : guideText(guide.guide, lang).title;
  const calc = calcByPath(pagePath);
  if (calc) return calcPick(calc.h1, lang);
  const id = /^\/properties\/([^/]+)$/.exec(pagePath)?.[1];
  const listing = id ? db.properties.find(p => p.id === id && isPublishedListing(p)) : undefined;
  return listing ? listingTitle(listing, lang, db.locations) : null;
}

/** The pages in this language that Google places just off its first page, as links. Empty when switched off or unknown. */
function boostedLinks(db: DatabaseState, lang: SeoLang, exclude = "", limit = 3): { path: string; label: string }[] {
  const state = searchConsoleState();
  if (state.boostOff || !state.summary) return [];
  const out: { path: string; label: string }[] = [];
  const built: { landings?: Landing[]; reports?: PriceReport[] } = {};
  for (const page of state.summary.nearFirstPage) {
    const { lang: pageLang, path: plain } = stripLang(page.path);
    if (pageLang !== lang || plain === exclude || plain === "/") continue;
    const label = pageLabel(db, plain, lang, built);
    if (label) out.push({ path: plain, label });
    if (out.length >= limit) break;
  }
  return out;
}

/** A list of links with the boosted pages put first (once each). */
function withBoosted(db: DatabaseState, lang: SeoLang, links: { path: string; label: string }[], limit: number, exclude = "") {
  const first = boostedLinks(db, lang, exclude, limit);
  return [...first, ...links.filter(l => !first.some(f => f.path === l.path))];
}
const specificityOf = (l: Landing) => (l.spec.area ? 2 : 0) + (l.spec.type ? 1 : 0);

function seoAreaGuideFor(areaSlug?: string) {
  return areaSlug ? AREA_GUIDES.find(g => canonicalAreaSlug(g.district) === areaSlug) : undefined;
}

/** Everything a landing page says, in one place: used for the HTML search engines get AND for the text the app shows people. */
function landingParts(db: DatabaseState, landing: Landing, lang: SeoLang) {
  const all = buildLandingPages(db.properties);
  const district = landing.listings[0]?.district;
  const areaName = landing.spec.area && district ? areaNameFor(district, db.locations) : undefined;
  const guide = seoAreaGuideFor(landing.spec.area);
  const text = landingText(landing, { lang, areaName, areaGuide: guide ? { slug: guide.slug, overview: guide.overview, overviewAr: guide.overviewAr } : undefined });
  const related = withBoosted(db, lang, relatedLandings(all, landing).map(l => ({ path: l.path, label: landingLabel(l, lang, db.locations) })), 3, landing.path);
  return { text, related, guide };
}

export function renderLandingPage(db: DatabaseState, landing: Landing, lang: SeoLang, origin: string, shell: string): string {
  const { text, related, guide } = landingParts(db, landing, lang);
  const otherLang: SeoLang = lang === "ar" ? "en" : "ar";
  const canonical = `${origin}${withLang(landing.canonicalPath, lang)}`;
  const alternates = landing.indexable
    ? { en: `${origin}${landing.path}`, ar: `${origin}${withLang(landing.path, "ar")}` }
    : { en: `${origin}${landing.canonicalPath}`, ar: `${origin}${withLang(landing.canonicalPath, "ar")}` };
  let html = applyHead(shell, {
    lang, title: text.title, description: text.description, canonical, alternates,
    image: landing.listings[0]?.images?.[0] ? absoluteUrl(origin, landing.listings[0].images[0]) : undefined,
    jsonLd: landingJsonLd({ landing, text, lang, origin })
  });
  html = applyRootContent(html, landingBodyHtml({
    landing, text, lang, related,
    areaGuide: guide ? { slug: guide.slug, title: lang === "ar" ? guide.titleAr : guide.title } : undefined,
    otherLang: { path: withLang(landing.path, otherLang), label: otherLang === "ar" ? "النسخة العربية" : "English version" }
  }));
  return html;
}

/** One price report page ("Average rent in Lusail") as full HTML: head, figures, tables, answers and links. */
export function renderReportPage(db: DatabaseState, reports: PriceReport[], report: PriceReport, lang: SeoLang, origin: string, shell: string): string {
  const year = new Date().getFullYear();
  const country = findReport(reports, report.deal, COUNTRY_SLUG);
  // a kind of home in a place is compared with every home in that place
  const parent = report.segment && report.areaSlug ? findReport(reports, report.deal, report.areaSlug) : undefined;
  const text = reportText(report, lang, { year, country: country && country !== report ? country : undefined, parent });
  const path = reportPath(report.deal, report.slug);
  const alternates = { en: `${origin}${path}`, ar: `${origin}${withLang(path, "ar")}` };
  const url = lang === "ar" ? alternates.ar : alternates.en;
  const cheapestIds = new Set(report.cheapest.map(c => c.id));
  const listings = db.properties.filter(p => cheapestIds.has(p.id)).sort((a, b) => a.price - b.price);

  // for a kind of home: the other sizes and kinds in the same place; for a place: the other places
  const sameDeal = report.segment
    ? reports.filter(r => r.deal === report.deal && r.segment && r.areaSlug === report.areaSlug && r.slug !== report.slug).sort((a, b) => b.count - a.count).slice(0, 10)
    : reports.filter(r => r.deal === report.deal && r.scope === "area" && r.slug !== report.slug).sort((a, b) => b.count - a.count).slice(0, 10);
  const related = sameDeal.map(r => ({ path: reportPath(r.deal, r.slug), label: reportLabel(r, lang) }));
  const other = findReport(reports, report.deal === "RENT" ? "SALE" : "RENT", report.slug);
  if (other) related.unshift({ path: reportPath(other.deal, other.slug), label: reportLabel(other, lang) });
  if (parent) related.unshift({ path: reportPath(parent.deal, parent.slug), label: reportLabel(parent, lang) });
  if (report.scope === "area" || report.segment) related.push({ path: reportPath(report.deal, COUNTRY_SLUG), label: lang === "ar" ? (report.deal === "RENT" ? "متوسط الإيجار في قطر" : "أسعار العقارات في قطر") : (report.deal === "RENT" ? "Average rent in Qatar" : "Property prices in Qatar") });
  // a place links down to the sizes it has pages for (the pages link up to it above)
  if (!report.segment) {
    for (const r of reports.filter(x => x.deal === report.deal && x.segment && x.areaSlug === report.slug).sort((a, b) => b.count - a.count).slice(0, 8)) related.push({ path: reportPath(r.deal, r.slug), label: reportLabel(r, lang) });
  }
  const links: { path: string; label: string }[] = [];
  if (report.segment) {
    const wantedType = report.segment.type === "apartment" ? "apartments" : "villas";
    const tx = report.deal === "RENT" ? "rent" : "sale";
    const all = buildLandingPages(db.properties).filter(l => l.indexable && l.spec.tx === tx && l.spec.type === wantedType && (report.areaSlug === COUNTRY_SLUG ? !l.spec.area : l.spec.area === report.areaSlug));
    const landing = all.find(l => l.spec.beds === report.segment!.beds) || all.find(l => !l.spec.beds);
    if (landing) links.push({ path: landing.path, label: landingLabel(landing, lang, db.locations) });
  }
  if (report.scope === "area") {
    const landing = buildLandingPages(db.properties).find(l => l.indexable && l.spec.area === report.slug && !l.spec.type && l.spec.tx === (report.deal === "RENT" ? "rent" : "sale"));
    if (landing) links.push({ path: landing.path, label: landingLabel(landing, lang, db.locations) });
    const guide = seoAreaGuideFor(report.slug);
    if (guide) links.push({ path: `/areas/${guide.slug}`, label: lang === "ar" ? guide.titleAr : guide.title });
  }
  links.push({ path: "/property-valuation", label: SEO_PAGES["/property-valuation"][lang].h1 });
  for (const b of boostedLinks(db, lang, path)) if (![...links, ...related].some(l => l.path === b.path)) links.push(b);

  let html = applyHead(shell, {
    lang, title: text.title, description: text.description, canonical: url, alternates,
    jsonLd: reportJsonLd({ text, lang, origin, url, updated: report.updated })
  });
  html = applyRootContent(html, reportBodyHtml({ report, text, lang, listings, related, links }));
  return html;
}

function seoPageHtml(db: DatabaseState, pagePath: string, lang: SeoLang, origin: string, shell: string): string | null {
  const page = SEO_PAGES[pagePath];
  if (!page) return null;
  const t = page[lang];
  const alternates = { en: `${origin}${pagePath === "/" ? "/" : pagePath}`, ar: `${origin}${withLang(pagePath, "ar")}` };
  const calc = calcByPath(pagePath);
  let html = applyHead(shell, {
    lang, title: t.title, description: t.description, canonical: lang === "ar" ? alternates.ar : alternates.en, alternates,
    jsonLd: calc ? calcJsonLd(calc, lang, origin) : undefined
  });
  const pages = [
    { path: "/plans-pricing", label: SEO_PAGES["/plans-pricing"][lang].h1 },
    { path: "/help-center", label: SEO_PAGES["/help-center"][lang].h1 },
    { path: "/area-guides", label: SEO_PAGES["/area-guides"][lang].h1 },
    { path: GUIDES_PATH, label: hubText(lang).h1 },
    { path: "/property-valuation", label: SEO_PAGES["/property-valuation"][lang].h1 },
    { path: "/price-check", label: SEO_PAGES["/price-check"][lang].h1 },
    ...CALC_TOOLS.map(c => ({ path: c.path, label: calcPick(c.h1, lang) })),
    { path: reportPath("RENT", COUNTRY_SLUG), label: lang === "ar" ? "متوسط الإيجار في قطر" : "Average rent in Qatar" },
    { path: reportPath("SALE", COUNTRY_SLUG), label: lang === "ar" ? "أسعار العقارات في قطر" : "Property prices in Qatar" },
    { path: "/app", label: SEO_PAGES["/app"][lang].h1 },
    { path: "/careers", label: SEO_PAGES["/careers"][lang].h1 },
    { path: "/press", label: SEO_PAGES["/press"][lang].h1 },
    { path: "/legal", label: SEO_PAGES["/legal"][lang].h1 }
  ];
  if (pagePath === "/") {
    // The first hero photo is what the visitor sees first (and what Google times): start fetching it
    // while the page's code is still downloading. Phone and desktop get their own copy.
    const hero = "/assets/images/hero-lusail-towers";
    html = html.replace("</head>", () =>
      `    <link rel="preload" as="image" href="${hero}-m.avif" type="image/avif" media="(max-width: 600px)" fetchpriority="high" />\n` +
      `    <link rel="preload" as="image" href="${hero}.avif" type="image/avif" media="(min-width: 601px)" fetchpriority="high" />\n  </head>`);
    html = applyRootContent(html, homeBodyHtml({
      lang, h1: t.h1, intro: t.intro,
      popular: seoPopularSearches(db, lang),
      areas: AREA_GUIDES.map(g => ({ path: `/areas/${g.slug}`, label: lang === "ar" ? g.titleAr : g.title })),
      pages
    }));
  } else if (calc) {
    html = applyRootContent(html, calcBodyHtml(calc, lang, [
      { path: "/price-check", label: SEO_PAGES["/price-check"][lang].h1 },
      { path: "/property-valuation", label: SEO_PAGES["/property-valuation"][lang].h1 },
      { path: "/", label: SEO_PAGES["/"][lang].h1 }
    ]));
  } else {
    html = applyRootContent(html, simpleBodyHtml({ lang, h1: t.h1, intro: t.intro, links: [{ path: "/", label: SEO_PAGES["/"][lang].h1 }, ...(pagePath === "/area-guides" ? AREA_GUIDES.map(g => ({ path: `/areas/${g.slug}`, label: lang === "ar" ? g.titleAr : g.title })) : [])] }));
  }
  return html;
}

/** Final touches for the property and area-guide pages, whose English head the handlers already wrote. */
function seoFinish(html: string, req: express.Request, res: express.Response, o: {
  enPath: string; arTitle?: string; arDesc?: string; body?: { en: string; ar: string }; image?: string; noindex?: boolean;
}): string {
  const lang: SeoLang = (res.locals.seoLang as SeoLang) || "en";
  const origin = requestOrigin(req);
  const alternates = { en: `${origin}${o.enPath}`, ar: o.arTitle ? `${origin}${withLang(o.enPath, "ar")}` : undefined };
  if (lang === "ar" && o.arTitle) {
    html = applyHead(html, { lang: "ar", title: o.arTitle, description: o.arDesc || "", canonical: alternates.ar!, alternates, image: o.image, noindex: o.noindex });
  } else {
    html = addAlternates(html, alternates, o.noindex ? "noindex,follow" : "index,follow,max-image-preview:large,max-snippet:-1");
  }
  if (o.body) html = applyRootContent(html, o.body[lang]);
  return html;
}

app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  const raw = req.path;
  if (raw.startsWith("/api/") || raw.startsWith("/assets/") || raw.startsWith("/@") || raw.startsWith("/src/") || raw.startsWith("/node_modules/") || /\.[a-z0-9]{2,5}$/i.test(raw)) return next();
  const { lang, path: p } = stripLang(normalizePath(raw));
  const shell = seoShell();
  if (!shell) return next();
  const origin = requestOrigin(req);

  // /ar/properties/:id and /ar/areas/:slug are served by the same handlers as the English pages.
  if (lang === "ar" && /^\/(properties|areas|agents|agencies)\/[^/]+$/.test(p)) {
    res.locals.seoLang = "ar";
    req.url = p + (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "");
    return next();
  }

  const db = readDb();
  const parsed = parseLandingPath(raw);
  if (parsed) {
    const pages = buildLandingPages(db.properties);
    // An old spelling of an area ("alwaab") has one address now ("al-waab"): send people and search engines there for good.
    if (parsed.spec.area && canonicalAreaSlug(parsed.spec.area) !== parsed.spec.area) {
      const target = landingPath({ ...parsed.spec, area: canonicalAreaSlug(parsed.spec.area) });
      if (pages.some(l => l.path === target)) return res.redirect(301, withLang(target, parsed.lang));
    }
    const landing = pages.find(l => l.path === landingPath(parsed.spec));
    if (!landing) {
      // A page the engine closed because its homes are gone is sent to its parent (the same search with fewer words) instead of a dead end.
      if (flagOn("page_engine_auto_publish") && pageRetired(raw)) {
        let spec = parsed.spec;
        for (let i = 0; i < 3; i++) {
          spec = parentSpec(spec);
          if (pages.some(l => l.path === landingPath(spec))) return res.redirect(301, withLang(landingPath(spec), parsed.lang));
        }
        return res.redirect(301, withLang("/", parsed.lang));
      }
      return next(); // nothing to show here: a genuine 404
    }
    let landingHtml = renderLandingPage(db, landing, parsed.lang, origin, shell);
    // A page that is waiting, in review or switched off by the engine stays reachable but is kept out of search results.
    if (flagOn("page_engine_auto_publish") && pageHidden(raw)) landingHtml = landingHtml.replace(/(<meta name="robots" content=")index,follow/, "$1noindex,follow");
    return res.type("html").set("Cache-Control", "no-cache").send(landingHtml);
  }

  const wanted = parseReportPath(p);
  if (wanted) {
    const reports = buildPriceReports(db.properties, db.locations);
    const report = findReport(reports, wanted.deal, wanted.slug);
    if (!report) {
      // an old spelling of an area: one address now
      const current = canonicalAreaSlug(wanted.slug);
      if (current !== wanted.slug && findReport(reports, wanted.deal, current)) return res.redirect(301, withLang(reportPath(wanted.deal, current), lang));
      return next(); // not enough listings for a page: a genuine 404
    }
    return res.type("html").set("Cache-Control", "no-cache").send(renderReportPage(db, reports, report, lang, origin, shell));
  }

  // The guides: /guides and /guides/<slug> (and /ar/...), written once for both languages, never depending on live listings.
  const guideRoute = parseGuidePath(p);
  if (guideRoute) {
    const thisPath = guideRoute.kind === "hub" ? GUIDES_PATH : guidePath(guideRoute.guide.slug);
    const alternates = { en: `${origin}${thisPath}`, ar: `${origin}${withLang(thisPath, "ar")}` };
    const canonical = lang === "ar" ? alternates.ar : alternates.en;
    let html: string;
    if (guideRoute.kind === "hub") {
      const t = hubText(lang);
      html = applyHead(shell, { lang, title: t.title, description: t.description, canonical, alternates, jsonLd: hubJsonLd(lang, origin) });
      html = applyRootContent(html, hubBodyHtml(lang));
    } else {
      const g = guideRoute.guide;
      html = applyHead(shell, { lang, title: guideTitleTag(g, lang), description: guideText(g, lang).description, canonical, alternates, jsonLd: guideJsonLd(g, lang, origin) });
      html = applyRootContent(html, guideBodyHtml(g, lang));
    }
    return res.type("html").set("Cache-Control", "no-cache").send(html);
  }

  if (SEO_PAGES[p]) {
    const html = seoPageHtml(db, p, lang, origin, shell);
    if (html) return res.type("html").set("Cache-Control", "no-cache").send(html);
  }
  return next();
});

app.get("/robots.txt", (req, res) => {
  const origin = requestOrigin(req);
  res.type("text/plain").send(`User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /control-center/
Disallow: /workspace/

# AI search and answer engines are welcome to read the public pages.
User-agent: GPTBot
Allow: /
User-agent: ChatGPT-User
Allow: /
User-agent: PerplexityBot
Allow: /
User-agent: ClaudeBot
Allow: /
User-agent: Google-Extended
Allow: /

Sitemap: ${origin}/sitemap.xml
`);
});

// /plans is the obvious shorthand someone types or links by hand for the pricing page, and
// since the catch-all now returns a real 404 it would otherwise dead-end. 301 so any link
// that already exists in the wild transfers to the canonical path.
app.get("/plans", (req, res) => res.redirect(301, "/plans-pricing"));
app.get("/ar/plans", (req, res) => res.redirect(301, "/ar/plans-pricing"));

// Public profile pages: the first response already carries the person's name, summary, listings and reviews for
// search engines and link previews; the app takes over for people (and tracks the visit).
const profileHandler = (kind: ProfileKind): express.RequestHandler => (req, res, next) => {
  const db = readDb();
  const profile = buildPublicProfile(db, kind, req.params.slug, computeAgentPerformance(db));
  if (!profile) return next();
  const lang: SeoLang = (res.locals.seoLang as SeoLang) || "en";
  // an old or mistyped name part: send them to the current address
  if (req.params.slug !== profile.slug) {
    return res.redirect(301, profilePath(kind, profile.slug, lang === "ar"));
  }
  const shell = seoShell();
  if (!shell) return next();
  const origin = requestOrigin(req);
  const enUrl = `${origin}${profilePath(kind, profile.slug)}`;
  const arUrl = `${origin}${profilePath(kind, profile.slug, true)}`;
  const name = lang === "ar" && profile.nameAr ? profile.nameAr : profile.name;
  const role = kind === "agents"
    ? (lang === "ar" ? "وكيل عقاري في قطر" : "Property agent in Qatar")
    : (lang === "ar" ? profile.subtitle.ar + " في قطر" : `${profile.subtitle.en} in Qatar`);
  const title = `${name} | ${role} | ${lang === "ar" ? SITE_NAME_AR : "Nerou Finder"}`;
  let html = applyHead(shell, {
    lang,
    title,
    description: profileSummary(profile, lang),
    canonical: lang === "ar" ? arUrl : enUrl,
    alternates: { en: enUrl, ar: arUrl },
    image: profile.image ? absoluteUrl(origin, profile.image) : undefined,
    jsonLd: [profileJsonLd(profile, { origin, url: lang === "ar" ? arUrl : enUrl, lang })]
  });
  html = applyRootContent(html, profileBodyHtml(profile, lang));
  res.type("html").set("Cache-Control", "no-cache").send(html);
};
app.get("/agents/:slug", profileHandler("agents"));
app.get("/agencies/:slug", profileHandler("agencies"));

type SitemapEntry = { path: string; lastmod?: string; hasAr: boolean };

/** Every address the sitemap lists (each one in English and in Arabic), without repeats. */
function sitemapEntries(db: DatabaseState): SitemapEntry[] {
  const entries: SitemapEntry[] = [];
  for (const p of Object.keys(SEO_PAGES)) entries.push({ path: p, hasAr: true });
  entries.push({ path: "/area-guides", hasAr: true });
  entries.push({ path: GUIDES_PATH, hasAr: true, lastmod: GUIDES.map(g => g.updated).sort().pop() });
  for (const g of GUIDES) entries.push({ path: guidePath(g.slug), hasAr: true, lastmod: g.updated });
  const live = db.properties.filter(isPublishedListing);
  for (const prop of live) {
    entries.push({ path: `/properties/${prop.id}`, lastmod: (prop.updatedDate || prop.createdDate || "").slice(0, 10) || undefined, hasAr: true });
  }
  for (const g of AREA_GUIDES) entries.push({ path: `/areas/${g.slug}`, hasAr: true });
  // price reports: only the ones the live listings can back up
  for (const r of buildPriceReports(db.properties, db.locations)) entries.push({ path: reportPath(r.deal, r.slug), lastmod: r.updated || undefined, hasAr: true });
  // a profile page is worth indexing once there is something on it: a live listing
  for (const u of db.users) {
    if (u.role === UserRole.AGENT && isPublicAgent(u, db) && live.some(p => p.agentId === u.id)) entries.push({ path: `/agents/${agentSlug(u)}`, hasAr: true });
  }
  for (const o of db.organizations) {
    if (isPublicOrg(o, db) && live.some(p => p.orgId === o.id)) entries.push({ path: `/agencies/${orgSlug(o)}`, hasAr: true });
  }
  for (const l of buildLandingPages(db.properties)) {
    if (!l.indexable) continue;
    if (flagOn("page_engine_auto_publish") && pageHidden(l.path)) continue; // the engine is holding this page back
    const newest = l.listings.map(p => (p.updatedDate || p.createdDate || "").slice(0, 10)).filter(Boolean).sort().pop();
    entries.push({ path: l.path, lastmod: newest, hasAr: true });
  }
  // de-duplicate ("/area-guides" is also in SEO_PAGES)
  const seen = new Set<string>();
  return entries.filter(e => (seen.has(e.path) ? false : (seen.add(e.path), true)));
}

/** Which sitemap file an address goes in when the sitemap is split by kind of page. */
function sitemapSegment(p: string): string {
  if (p.startsWith("/properties/")) return "properties";
  if (parseLandingPath(p)) return "locations";
  if (p.startsWith("/agents/") || p.startsWith("/agencies/")) return "profiles";
  if (parseReportPath(p) || p.startsWith("/areas/")) return "reports";
  if (p.startsWith("/guides")) return "guides";
  return "pages";
}
const SITEMAP_FILE_MAX = 5000; // entries per file (two addresses each): far under Google's limit of 50,000 per file
/** Below this many entries the one /sitemap.xml is kept; above it, /sitemap.xml becomes an index of files by kind of page. */
const sitemapSplitAt = () => Number(process.env.SITEMAP_SPLIT_AT) || 25000;

function sitemapFiles(entries: SitemapEntry[]): { seg: string; n: number; list: SitemapEntry[]; lastmod?: string }[] {
  const bySeg = new Map<string, SitemapEntry[]>();
  for (const e of entries) { const s = sitemapSegment(e.path); bySeg.set(s, [...(bySeg.get(s) || []), e]); }
  const out: { seg: string; n: number; list: SitemapEntry[]; lastmod?: string }[] = [];
  for (const [seg, list] of [...bySeg].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (let i = 0; i * SITEMAP_FILE_MAX < list.length; i++) {
      const part = list.slice(i * SITEMAP_FILE_MAX, (i + 1) * SITEMAP_FILE_MAX);
      out.push({ seg, n: i + 1, list: part, lastmod: part.map(e => e.lastmod).filter((x): x is string => !!x).sort().pop() });
    }
  }
  return out;
}

function sitemapFileXml(unique: SitemapEntry[], origin: string): string {
  const url = (e: SitemapEntry, lang: SeoLang) => {
    const loc = `${origin}${e.path === "/" && lang === "en" ? "/" : withLang(e.path, lang)}`;
    const en = `${origin}${e.path === "/" ? "/" : e.path}`;
    const ar = `${origin}${withLang(e.path, "ar")}`;
    return `
  <url>
    <loc>${escapeHtml(loc)}</loc>${e.lastmod ? `\n    <lastmod>${e.lastmod}</lastmod>` : ""}
    <xhtml:link rel="alternate" hreflang="en" href="${escapeHtml(en)}" />
    <xhtml:link rel="alternate" hreflang="ar" href="${escapeHtml(ar)}" />
    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeHtml(en)}" />
  </url>`;
  };
  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">`;
  for (const e of unique) { xml += url(e, "en"); xml += url(e, "ar"); }
  xml += `
</urlset>`;
  return xml;
}

app.get("/sitemap.xml", (req, res) => {
  const origin = requestOrigin(req);
  const unique = sitemapEntries(readDb());
  if (unique.length <= sitemapSplitAt()) return res.type("application/xml").send(sitemapFileXml(unique, origin));
  const files = sitemapFiles(unique);
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${files.map(f => `
  <sitemap>
    <loc>${escapeHtml(`${origin}/sitemap-${f.seg}-${f.n}.xml`)}</loc>${f.lastmod ? `\n    <lastmod>${f.lastmod}</lastmod>` : ""}
  </sitemap>`).join("")}
</sitemapindex>`);
});

// One file of the split sitemap. Only exists while the sitemap is split (see sitemapSplitAt).
app.get(/^\/sitemap-([a-z]+)-(\d+)\.xml$/, (req, res, next) => {
  const unique = sitemapEntries(readDb());
  if (unique.length <= sitemapSplitAt()) return next();
  const file = sitemapFiles(unique).find(f => f.seg === req.params[0] && f.n === Number(req.params[1]));
  if (!file) return next();
  res.type("application/xml").send(sitemapFileXml(file.list, requestOrigin(req)));
});

// A plain-text map of the site for AI assistants and answer engines (llmstxt.org).
app.get("/llms.txt", (req, res) => {
  const db = readDb();
  const origin = requestOrigin(req);
  const popular = seoPopularSearches(db, "en", 20);
  res.type("text/plain").send(`# Nerou Finder

> Verified property listings in Qatar. Every agent's licence is verified and each listing's availability is confirmed before it is published. One unit, one listing. Available in English and Arabic (/ar).

## Main pages
- [Home](${origin}/): search properties for rent, for sale and off-plan
- [Plans for agents, companies and developers](${origin}/plans-pricing): unlimited listings and every feature; request a plan, or start a 60-day free trial
- [Area guides](${origin}/area-guides): neighbourhood guides for Doha and Qatar
- [Qatar property guides](${origin}${GUIDES_PATH}): renting, buying, investing and living in Qatar
- [Help Center](${origin}/help-center)
- [Is this price fair? Free price check](${origin}/price-check): compare a rent or price with the live listings in the same area
${CALC_TOOLS.map(c => `- [${c.h1.en}](${origin}${c.path}): ${c.description.en}`).join("\n")}
- [Average rent in Qatar](${origin}${reportPath("RENT", COUNTRY_SLUG)}) and [property prices in Qatar](${origin}${reportPath("SALE", COUNTRY_SLUG)}): live figures by area, bedrooms and type

## Rent and price reports by area (live figures, updated as listings change)
${buildPriceReports(db.properties, db.locations).filter(r => r.scope === "area").sort((a, b) => b.count - a.count).slice(0, 30).map(r => `- [${r.deal === "RENT" ? "Average rent" : "Property prices"} in ${r.district}](${origin}${reportPath(r.deal, r.slug)})`).join("\n") || "- (not enough listings yet)"}

## Popular searches
${popular.map(p => `- [${p.label}](${origin}${p.path})`).join("\n") || "- (no listings published yet)"}

## Area guides
${AREA_GUIDES.map(g => `- [${g.title}](${origin}/areas/${g.slug})`).join("\n")}

## Guides: renting, buying and investing in Qatar
${GUIDES.map(g => `- [${g.title.en}](${origin}${guidePath(g.slug)}): ${g.description.en}`).join("\n")}

## Operator
- Nerou Technology Services Trading, Commercial Registration (CR) No. 209013, Al Muntazah Commercial Center, Tower B, Doha, Qatar
- Nerou Finder displays properties so advertisers can reach interested people; it does not negotiate, mediate or charge brokerage commissions. See [Terms of Use](${origin}/legal).

## Contact
- info@neroutechnologyservices.com
`);
});

// IndexNow (Bing, Yandex and others): the key file proves we own the site. The key is derived from
// the server secret, so there is nothing to configure.
const indexNowKey = () => crypto.createHmac("sha256", JWT_SECRET).update("indexnow").digest("hex").slice(0, 32);
app.get(/^\/([a-f0-9]{32})\.txt$/, (req, res, next) => {
  if (req.params[0] !== indexNowKey()) return next();
  res.type("text/plain").send(indexNowKey());
});

// ---------------------------------------------------------------------------------------------
// Subscribers showcase: the companies that subscribed, shown to visitors to build trust.
// A platform admin adds each one (with the company's agreement); only published entries are public.
// ---------------------------------------------------------------------------------------------
function publicShowcaseEntry(db: DatabaseState, e: ShowcaseEntry) {
  // a link to the company's account only counts when that account is verified
  const org = e.orgId ? db.organizations.find(o => o.id === e.orgId) : undefined;
  const verified = !!org && org.verificationStatus === VerificationStatus.APPROVED;
  return {
    id: e.id,
    name: e.name,
    nameAr: e.nameAr,
    kind: e.kind,
    description: e.description,
    descriptionAr: e.descriptionAr,
    logoUrl: e.logoUrl,
    photoUrl: e.photoUrl,
    website: e.website,
    since: e.since,
    verified,
    orgId: verified ? e.orgId : undefined,
    listingCount: verified ? db.properties.filter(p => p.orgId === e.orgId && isPublishedListing(p)).length : 0
  };
}

app.get("/api/showcase", (req, res) => {
  const db = readDb();
  const entries = sortShowcase((db.showcase || []).filter(e => e.published));
  res.json({ entries: entries.map(e => publicShowcaseEntry(db, e)) });
});

app.get("/api/admin/showcase", (req, res) => {
  const db = readDb();
  res.json({
    entries: sortShowcase(db.showcase || []),
    organizations: db.organizations.map(o => ({ id: o.id, name: o.name, type: o.type, verificationStatus: o.verificationStatus }))
  });
});

function checkShowcaseOrg(db: DatabaseState, orgId?: string): string | null {
  return orgId && !db.organizations.some(o => o.id === orgId) ? "That company has no account on the platform." : null;
}

app.post("/api/admin/showcase", (req, res) => {
  const actor = getAuditActor(req);
  const checked = validateShowcaseInput(req.body || {});
  if (checked.ok === false) return res.status(400).json({ error: checked.error });
  const db = readDb();
  const orgError = checkShowcaseOrg(db, checked.value.orgId);
  if (orgError) return res.status(400).json({ error: orgError });
  if (!db.showcase) db.showcase = [];
  const now = new Date().toISOString();
  const entry: ShowcaseEntry = {
    id: `showcase-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    ...checked.value,
    sortOrder: db.showcase.reduce((m, e) => Math.max(m, e.sortOrder), 0) + 1, // new ones go last
    createdAt: now,
    updatedAt: now
  };
  db.showcase.push(entry);
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "CREATE_SHOWCASE", entry.id, "ShowcaseEntry", { name: entry.name, published: entry.published });
  res.status(201).json({ entry });
});

app.patch("/api/admin/showcase/:id", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  const entry = (db.showcase || []).find(e => e.id === req.params.id);
  if (!entry) return res.status(404).json({ error: "Entry not found." });
  // validate the merged record so a half edit can never leave it invalid
  const checked = validateShowcaseInput({ ...entry, ...(req.body || {}) });
  if (checked.ok === false) return res.status(400).json({ error: checked.error });
  const orgError = checkShowcaseOrg(db, checked.value.orgId);
  if (orgError) return res.status(400).json({ error: orgError });
  Object.assign(entry, checked.value, { updatedAt: new Date().toISOString() });
  for (const k of ["nameAr", "descriptionAr", "logoUrl", "photoUrl", "website", "orgId", "since"] as const) {
    if (checked.value[k] === undefined) delete entry[k];
  }
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "UPDATE_SHOWCASE", entry.id, "ShowcaseEntry", { published: entry.published });
  res.json({ entry });
});

app.post("/api/admin/showcase/:id/move", (req, res) => {
  const db = readDb();
  const list = sortShowcase(db.showcase || []);
  const i = list.findIndex(e => e.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: "Entry not found." });
  const dir = (req.body || {}).direction;
  const j = dir === "up" ? i - 1 : dir === "down" ? i + 1 : -1;
  if (j < 0 || j >= list.length) return res.json({ entries: list });
  [list[i], list[j]] = [list[j], list[i]];
  list.forEach((e, idx) => { e.sortOrder = idx + 1; }); // renumber so the order is always explicit
  writeDb(db);
  res.json({ entries: sortShowcase(db.showcase || []) });
});

app.delete("/api/admin/showcase/:id", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  const idx = (db.showcase || []).findIndex(e => e.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "Entry not found." });
  const [gone] = db.showcase!.splice(idx, 1);
  writeDb(db);
  logAudit(actor.id, actor.name, actor.role, "DELETE_SHOWCASE", gone.id, "ShowcaseEntry", { name: gone.name });
  res.json({ success: true });
});

// The text of a landing page for the app to show people (heading, intro, FAQ, related searches) - the
// same text the server puts in the page for search engines, so what people read matches what is indexed.
app.get("/api/seo/landing", (req, res) => {
  const parsed = parseLandingPath(String(req.query.path || ""));
  if (!parsed) return res.status(404).json({ error: "Not a landing page." });
  const lang: SeoLang = req.query.lang === "ar" ? "ar" : "en";
  const db = readDb();
  const landing = buildLandingPages(db.properties).find(l => l.path === landingPath(parsed.spec));
  if (!landing) return res.status(404).json({ error: "No listings here." });
  const { text, related, guide } = landingParts(db, landing, lang);
  res.json({
    h1: text.h1,
    intro: text.intro,
    faq: text.faq,
    related,
    areaGuide: guide ? { slug: guide.slug, title: lang === "ar" ? guide.titleAr : guide.title } : null,
    count: landing.listings.length
  });
});

// Popular searches for the footer (real links the page itself can crawl).
app.get("/api/seo/links", (req, res) => {
  const lang: SeoLang = req.query.lang === "ar" ? "ar" : "en";
  res.json({ links: seoPopularSearches(readDb(), lang, 12) });
});

// ---- Admin: how healthy is our SEO, and tell the search engines about it ----------------------
function seoAudit(db: DatabaseState) {
  const live = db.properties.filter(isPublishedListing);
  const issues: { id: string; title: string; problems: string[] }[] = [];
  for (const p of live) {
    const problems: string[] = [];
    const title = (p.title || "").trim();
    if (title.length < 20) problems.push("Title is very short (under 20 characters)");
    if (title.length > 90) problems.push("Title is too long (over 90 characters)");
    if ((p.description || "").trim().length < 120) problems.push("Description is thin (under 120 characters)");
    if (!p.images || p.images.length < 3) problems.push(`Only ${p.images?.length || 0} photo${(p.images?.length || 0) === 1 ? "" : "s"} (3 or more ranks and converts better)`);
    if (!p.district) problems.push("No district, so it cannot appear on an area page");
    if (!p.price || p.price <= 0) problems.push("No price");
    if (problems.length) issues.push({ id: p.id, title: title || "(untitled)", problems });
  }
  const landings = buildLandingPages(db.properties);
  return {
    listings: live.length,
    listingsWithIssues: issues.length,
    issues: issues.slice(0, 100),
    landingPages: landings.filter(l => l.indexable).length,
    duplicatePages: landings.filter(l => !l.indexable).length,
    sitemapUrls: (Object.keys(SEO_PAGES).length + live.length + AREA_GUIDES.length + 1 + GUIDES.length + landings.filter(l => l.indexable).length) * 2,
    languages: ["en", "ar"]
  };
}

app.get("/api/admin/seo/overview", (req, res) => {
  const db = readDb();
  const origin = requestOrigin(req);
  const landings = buildLandingPages(db.properties);
  res.json({
    ...seoAudit(db),
    origin,
    sitemap: `${origin}/sitemap.xml`,
    indexNowKeyFile: `${origin}/${indexNowKey()}.txt`,
    autoIndexNow: { on: process.env.NODE_ENV === "production" && process.env.INDEXNOW_AUTO !== "off", ...indexNowStatus },
    pages: landings.map(l => ({
      path: l.path,
      arPath: withLang(l.path, "ar"),
      label: landingLabel(l, "en", db.locations),
      labelAr: landingLabel(l, "ar", db.locations),
      listings: l.listings.length,
      indexable: l.indexable,
      canonicalPath: l.canonicalPath
    }))
  });
});

/**
 * Every public page we have, with a stamp that changes when the page's content does (a listing's last edit, how many listings a
 * landing page or report shows, a guide's updated date). The automatic IndexNow sweep compares these with what it sent last time.
 */
export function seoPathStamps(db: DatabaseState): Stamps {
  const out: Stamps = {};
  const live = db.properties.filter(isPublishedListing);
  for (const p of Object.keys(SEO_PAGES)) out[p] = "static-1";
  for (const g of AREA_GUIDES) out[`/areas/${g.slug}`] = "static-1";
  out[GUIDES_PATH] = GUIDES.map(g => g.updated).sort().pop() || "static-1";
  for (const g of GUIDES) out[guidePath(g.slug)] = g.updated;
  for (const p of live) out[`/properties/${p.id}`] = (p.updatedDate || p.createdDate || "1").slice(0, 19);
  for (const l of buildLandingPages(db.properties)) {
    if (!l.indexable) continue;
    if (flagOn("page_engine_auto_publish") && pageHidden(l.path)) continue; // the engine is holding this page back
    const newest = l.listings.map(p => (p.updatedDate || p.createdDate || "").slice(0, 19)).filter(Boolean).sort().pop() || "";
    out[l.path] = `${l.listings.length}|${newest}`;
  }
  for (const r of buildPriceReports(db.properties, db.locations)) out[reportPath(r.deal, r.slug)] = `${r.count}|${r.updated || ""}`;
  for (const u of db.users) {
    if (u.role !== UserRole.AGENT || !isPublicAgent(u, db)) continue;
    const mine = live.filter(p => p.agentId === u.id);
    if (mine.length) out[`/agents/${agentSlug(u)}`] = `${mine.length}`;
  }
  for (const o of db.organizations) {
    if (!isPublicOrg(o, db)) continue;
    const mine = live.filter(p => p.orgId === o.id);
    if (mine.length) out[`/agencies/${orgSlug(o)}`] = `${mine.length}`;
  }
  return out;
}

export const indexNowStatus = { lastRun: null as string | null, lastSubmitted: 0, lastNote: "" };

/**
 * The automatic version of the "send all pages" button: tells Bing, Yandex and the other IndexNow engines about pages that are new or
 * changed since the last successful submission, and nothing else. What was sent is remembered in a small file on the persistent disk,
 * so a restart does not repeat it. A failed send changes nothing, so the next sweep tries again. Never runs for a development address.
 */
export async function runIndexNowSweep(opts: { origin?: string; send?: typeof fetch; stateFile?: string; db?: DatabaseState } = {}): Promise<{ submitted: number; note: string }> {
  const origin = opts.origin || process.env.APP_URL || "https://neroufinder.com";
  const stateFile = opts.stateFile || path.join(uploadsDir, ".seo-indexnow.json");
  const done = (submitted: number, note: string) => {
    indexNowStatus.lastRun = new Date().toISOString();
    indexNowStatus.lastSubmitted = submitted;
    indexNowStatus.lastNote = note;
    return { submitted, note };
  };
  if (!isPublicOrigin(origin)) return done(0, "not a public address");
  try {
    const current = seoPathStamps(opts.db || readDb());
    let previous: Stamps = {};
    try { previous = parseStamps(fs.readFileSync(stateFile, "utf-8")); } catch { /* nothing sent yet */ }
    const changed = changedPaths(previous, current);
    if (changed.length === 0) return done(0, "nothing new");
    const host = new URL(origin).host;
    const send = opts.send || fetch;
    let sent = 0;
    for (const batch of inBatches(urlsFor(changed, origin))) {
      const r = await send("https://api.indexnow.org/indexnow", {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ host, key: indexNowKey(), keyLocation: `${origin}/${indexNowKey()}.txt`, urlList: batch })
      });
      if (r.status !== 200 && r.status !== 202) return done(sent, `search engines answered ${r.status}`);
      sent += batch.length;
    }
    try { fs.writeFileSync(stateFile, JSON.stringify(current)); } catch (err) { console.error("Could not save the IndexNow state:", err); }
    console.log(`IndexNow: told the search engines about ${changed.length} new or changed page(s).`);
    return done(sent, `sent ${changed.length} page(s)`);
  } catch (err) {
    console.error("IndexNow sweep failed:", err);
    return done(0, "could not reach the search engines");
  }
}

// ---- The owner's weekly report and the data guard (src/lib/weeklyReport.ts, dataGuard.ts) ----------------------

function emailWeeklyReport(db: DatabaseState, to: { email: string; fullName: string }[], origin: string, now: number) {
  const report = buildWeeklyReport(db, now);
  const search = searchConsoleState();
  for (const person of to) {
    sendMockEmail(
      person.email,
      `[Nerou Finder] تقرير الأسبوع ${report.from} - ${report.to}`,
      generateNotificationEmailHtml("تقرير الأسبوع", person.fullName, weeklyReportHtml(report, origin, search.summary && { ...search.summary, from: search.from || "", to: search.to || "" })),
      "weekly_report"
    );
  }
}

/** Sends the report to every platform admin on Sunday morning, once. What was sent is remembered on the persistent disk, so a restart does not repeat it. */
export function runWeeklyOwnerReport(now: number = Date.now(), opts: { stateFile?: string } = {}): number {
  const stateFile = opts.stateFile || path.join(uploadsDir, ".weekly-report.json");
  let lastSent: string | undefined;
  try { lastSent = JSON.parse(fs.readFileSync(stateFile, "utf-8")).lastSent; } catch { /* never sent */ }
  if (!weeklyReportDue(now, lastSent)) return 0;
  // remembered first: if the mark cannot be saved, send nothing rather than the same report every hour
  fs.writeFileSync(stateFile, JSON.stringify({ lastSent: qatarDate(now) }));
  const db = readDb();
  const admins = platformAdmins(db);
  emailWeeklyReport(db, admins, process.env.APP_URL || "https://neroufinder.com", now);
  return admins.length;
}

app.get("/api/admin/data-guard", (_req, res) => {
  const report = buildWeeklyReport(readDb());
  res.json({ ...report, issues: report.issues.map(i => ({ ...i, text: ISSUE_TEXT[i.code] })) });
});

// "Send it to me now": goes only to the admin who asked.
app.post("/api/admin/weekly-report/send", (req, res) => {
  const actor = getAuditActor(req);
  const db = readDb();
  const me = platformAdmins(db).find(u => u.id === actor.id);
  if (!me) return res.status(403).json({ error: "Forbidden: insufficient permissions." });
  emailWeeklyReport(db, [me], process.env.APP_URL || requestOrigin(req), Date.now());
  res.json({ sentTo: me.email });
});

function searchConsoleView(db: DatabaseState) {
  const account = parseServiceAccount(process.env.GSC_SERVICE_ACCOUNT_JSON);
  const state = searchConsoleState();
  return {
    configured: !!account,
    // the address the owner must add in Search Console; the key itself never leaves the server
    accountEmail: account?.email || null,
    keyUnreadable: !account && !!process.env.GSC_SERVICE_ACCOUNT_JSON,
    ...state,
    boosted: [...boostedLinks(db, "en", "", 8), ...boostedLinks(db, "ar", "", 8).map(l => ({ ...l, path: withLang(l.path, "ar") }))]
  };
}

app.get("/api/admin/search-console", (_req, res) => { res.json(searchConsoleView(readDb())); });

app.post("/api/admin/search-console/refresh", async (req, res) => {
  await refreshSearchConsole();
  const actor = getAuditActor(req);
  logAudit(actor.id, actor.name, actor.role, "SEO_SEARCH_CONSOLE_REFRESH", "search-console", "Seo", {});
  res.json(searchConsoleView(readDb()));
});

app.post("/api/admin/search-console/auto-pages", (req, res) => {
  if (typeof req.body?.on !== "boolean") return res.status(400).json({ error: "Say whether it is on or off." });
  saveSearchConsole({ ...searchConsoleState(), autoPagesOff: !req.body.on });
  const actor = getAuditActor(req);
  logAudit(actor.id, actor.name, actor.role, "SEO_AUTO_PAGES", "search-console", "Seo", { on: req.body.on });
  res.json(searchConsoleView(readDb()));
});

// ---------------------------------------------------------------------------------------------
// Growth engine (docs/seo-engine-phase0.md): its switches, jobs and what it has stored. Platform admins only (the /api/admin gate above).
// ---------------------------------------------------------------------------------------------
app.get("/api/admin/seo-engine", async (_req, res) => {
  try { res.json(await engineStatus()); } catch (err) {
    console.error("SEO engine status failed:", err);
    res.status(500).json({ error: "The growth engine's tables are not ready. Apply the latest database migration." });
  }
});

app.post("/api/admin/seo-engine/flags", async (req, res) => {
  const { name, on } = req.body || {};
  if (!isKnownFlag(name) || typeof on !== "boolean") return res.status(400).json({ error: "Say which switch, and whether it is on or off." });
  if (!isAvailableFlag(name)) return res.status(400).json({ error: "This part is not built yet." });
  const actor = getAuditActor(req);
  try {
    await setFlag(name, on, actor.id);
    logAudit(actor.id, actor.name, actor.role, "SEO_ENGINE_FLAG", name, "Seo", { on });
    // switching a job's switch on starts it now instead of waiting for the next half hour
    const job = JOBS.find(j => j.flag === name);
    if (on && job && !engineKilled()) void runJob(job.name).catch(err => console.error(`SEO job ${job.name} failed to start:`, err));
    res.json(await engineStatus());
  } catch (err) {
    console.error("SEO engine switch failed:", err);
    res.status(500).json({ error: "Could not save the switch." });
  }
});

registerSeoAdminRoutes(app, { getAuditActor, logAudit });

// -----------------------------------------------------------------------------
// LISTINGS SENT TO THE PLATFORM'S WHATSAPP NUMBER (server-whatsapp.ts)
// -----------------------------------------------------------------------------
/** A photo from WhatsApp, stored exactly as an uploaded one: real-image check, watermark, thumbnail. */
export async function saveWhatsAppPhoto(data: Buffer): Promise<string | null> {
  const kind = ([["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"]] as const).find(([mime]) => fileMatchesDeclaredType(data, mime));
  if (!kind) return null;
  const filename = `wa-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${kind[1]}`;
  const uploadedPath = path.join(uploadsDir, filename);
  const originalPath = path.join(uploadsDir, "original-" + filename);
  fs.writeFileSync(originalPath, data);
  await applyWatermark(originalPath, uploadedPath);
  if (!fs.existsSync(uploadedPath)) fs.copyFileSync(originalPath, uploadedPath);
  await generateThumbnail(uploadedPath, path.join(uploadsDir, "thumb-" + filename));
  return `/assets/uploads/${filename}`;
}
export const whatsappIntake = {
  savePhoto: saveWhatsAppPhoto,
  publishBlock: importPublishBlock,
  logAudit,
  site: () => (process.env.APP_URL || "https://neroufinder.com").replace(/\/+$/, ""),
  waiting: (p: Property) => wantedStore().alerts.filter(a => a.confirmedAt && !a.notifiedAt && matchesWanted(p, a.criteria)).length
};
const whatsappBot = createWhatsAppBot({
  intake: whatsappIntake,
  alert: message => sendAdminEmail({ subject: "WhatsApp number needs attention", title: "WhatsApp listings", body: `<p>${escapeHtml(message)}</p><p>Admin, System settings, WhatsApp listings.</p>` }, "whatsapp_alert")
});
registerWhatsAppRoutes(app, { auth: authMiddleware, actor: getAuditActor, logAudit, bot: whatsappBot });

app.post("/api/admin/seo-engine/jobs/:name/run", async (req, res) => {
  const job = JOBS.find(j => j.name === req.params.name);
  if (!job) return res.status(404).json({ error: "No such job." });
  if (engineKilled()) return res.status(409).json({ error: "The engine is switched off in the server settings (SEO_ENGINE=off)." });
  const actor = getAuditActor(req);
  logAudit(actor.id, actor.name, actor.role, "SEO_ENGINE_RUN", job.name, "Seo", {});
  try {
    const result = await runJob(job.name, { manual: true });
    res.json({ result, status: await engineStatus() });
  } catch (err) {
    console.error("SEO engine run failed:", err);
    res.status(500).json({ error: "Could not run the job." });
  }
});

app.post("/api/admin/search-console/boost", (req, res) => {
  if (typeof req.body?.on !== "boolean") return res.status(400).json({ error: "Say whether it is on or off." });
  saveSearchConsole({ ...searchConsoleState(), boostOff: !req.body.on });
  const actor = getAuditActor(req);
  logAudit(actor.id, actor.name, actor.role, "SEO_SEARCH_CONSOLE_BOOST", "search-console", "Seo", { on: req.body.on });
  res.json(searchConsoleView(readDb()));
});

// Tell Bing, Yandex and the other IndexNow engines about every public URL we have.
app.post("/api/admin/seo/indexnow", async (req, res) => {
  const db = readDb();
  const origin = requestOrigin(req);
  const host = new URL(origin).host;
  if (/^(localhost|127\.|0\.0\.0\.0)/.test(host)) return res.status(400).json({ error: "IndexNow only works on the live site (not localhost)." });
  const urlList = urlsFor(Object.keys(seoPathStamps(db)), origin);
  try {
    const r = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key: indexNowKey(), keyLocation: `${origin}/${indexNowKey()}.txt`, urlList: urlList.slice(0, 10000) })
    });
    const actor = getAuditActor(req);
    logAudit(actor.id, actor.name, actor.role, "SEO_INDEXNOW", "sitemap", "Seo", { urls: urlList.length, status: r.status });
    if (r.status === 200 || r.status === 202) return res.json({ submitted: urlList.length });
    return res.status(502).json({ error: `The search engines answered with status ${r.status}.` });
  } catch {
    return res.status(502).json({ error: "Could not reach the IndexNow service." });
  }
});

// -----------------------------------------------------------------------------
// TRUST & ENGAGEMENT: REVIEWS AND RATINGS API
// -----------------------------------------------------------------------------
// GET /api/reviews - public approved reviews
app.get("/api/reviews", (req, res) => {
  const { targetType, targetId } = req.query;
  if (!targetType || !targetId) {
    return res.status(400).json({ error: "targetType and targetId are required." });
  }
  const db = readDb();
  if (!db.reviews) db.reviews = [];
  
  const filtered = db.reviews
    .filter(r => r.targetType === targetType && r.targetId === targetId && r.status === "APPROVED")
    .map(r => {
      const reviewer = db.users.find(u => u.id === r.reviewerId);
      const name = reviewer ? (reviewer as any).fullName || reviewer.email : "Verified User";
      return {
        ...r,
        reviewerName: name
      };
    });
    
  res.json(filtered);
});

// POST /api/reviews - submit review, requires auth
app.post("/api/reviews", authMiddleware, publicWriteRateLimiter, (req, res) => {
  const { targetType, targetId, rating, comment } = req.body;
  const user = (req as any).user;
  
  if (!targetType || !targetId || !rating || !comment) {
    return res.status(400).json({ error: "All fields (targetType, targetId, rating, comment) are required." });
  }
  
  const score = Number(rating);
  if (isNaN(score) || !Number.isInteger(score) || score < 1 || score > 5) {
    return res.status(400).json({ error: "Rating must be an integer between 1 and 5." });
  }
  
  const db = readDb();
  if (!db.reviews) db.reviews = [];
  if (!db.leads) db.leads = [];
  
  // Eligibility check: does a Lead record exist between this user's email and the target?
  const hasInquiry = db.leads.some(l => {
    const isUserEmail = l.visitorEmail?.toLowerCase() === user.email?.toLowerCase();
    const matchesTarget = targetType === "AGENT" ? (l.agentId === targetId) : (l.orgId === targetId);
    // Clients an agent registered by hand do not count: otherwise an agent could add a friend's
    // email as a "client" and let them post a review.
    return isUserEmail && matchesTarget && !l.addedManually;
  });
  
  if (!hasInquiry) {
    return res.status(403).json({
      error: "Eligibility Check Failed: You can only review an agent or agency that you have actively submitted a Lead or Viewing request to."
    });
  }

  // Duplicate prevention: one review per reviewer per target (regardless of its current
  // moderation status - resubmitting after a REJECTED or while a PENDING is outstanding
  // is not allowed; use the admin edit/delete flow instead).
  const alreadyReviewed = db.reviews.some(
    r => r.reviewerId === user.id && r.targetType === targetType && r.targetId === targetId
  );
  if (alreadyReviewed) {
    return res.status(400).json({
      error: "You have already submitted a review for this profile."
    });
  }

  const id = `review-${Date.now()}`;
  const newReview = {
    id,
    reviewerId: user.id,
    targetType,
    targetId,
    rating: score,
    comment,
    createdDate: new Date().toISOString(),
    status: "PENDING" as "PENDING" | "APPROVED" | "REJECTED"
  };
  
  db.reviews.unshift(newReview);
  writeDb(db);

  // FIX 9/10: notify the reviewed agent/agency of the new review immediately (not just on
  // eventual admin approval).
  const targetContact = targetType === "AGENT"
    ? db.users.find(u => u.id === targetId)
    : db.organizations.find(o => o.id === targetId);
  if (targetContact?.email) {
    sendMockEmail(
      targetContact.email,
      "[Nerou Finder] You Received a New Review",
      generateNotificationEmailHtml(
        "New Review Received",
        (targetContact as any).fullName || (targetContact as any).name,
        `<p>You received a new ${score}-star review: "${comment}". It's pending admin moderation before it appears publicly.</p>`
      ),
      "new_review"
    );
  }

  // Thank the reviewer themself for submitting it - previously only the reviewed agent/agency
  // was ever emailed; the buyer who wrote the review got no acknowledgment at all.
  if (user.email) {
    sendMockEmail(
      user.email,
      "[Nerou Finder] Thanks for your review",
      generateNotificationEmailHtml(
        "Review Received",
        user.fullName,
        `<p>Thanks for sharing your experience! Your ${score}-star review is now pending moderation and will appear publicly once approved.</p>`
      ),
      "review_submitted"
    );
  }

  res.status(201).json({ success: true, message: "Review submitted for admin moderation.", review: newReview });
});

// FIX 10: aggregated rating summary (average, count, star distribution) for an agent/agency
// or a property - computed server-side once so every surface (public profile, agent
// dashboard reviews tab, admin moderation) shows the exact same numbers.
app.get("/api/reviews/summary", (req, res) => {
  const { targetType, targetId } = req.query;
  if (!targetType || !targetId) {
    return res.status(400).json({ error: "targetType and targetId are required." });
  }
  const db = readDb();
  if (!db.reviews) db.reviews = [];

  const approved = db.reviews.filter(r => r.targetType === targetType && r.targetId === targetId && r.status === "APPROVED");
  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const r of approved) {
    const bucket = Math.min(5, Math.max(1, Math.round(r.rating))) as 1 | 2 | 3 | 4 | 5;
    distribution[bucket]++;
  }
  const average = approved.length > 0 ? approved.reduce((sum, r) => sum + r.rating, 0) / approved.length : 0;

  res.json({ average: Math.round(average * 10) / 10, count: approved.length, distribution });
});

// FIX 10: agent/agency replies publicly to a review they received.
app.patch("/api/reviews/:id/reply", authMiddleware, (req, res) => {
  const { id } = req.params;
  const { text } = req.body as { text?: string };
  if (!text || !text.trim()) return res.status(400).json({ error: "text is required." });

  const db = readDb();
  if (!db.reviews) db.reviews = [];
  const review = db.reviews.find(r => r.id === id);
  if (!review) return res.status(404).json({ error: "Review not found." });

  const authReq = req as AuthenticatedRequest;
  const actor = db.users.find(u => u.id === authReq.user?.id);
  if (!actor) return res.status(404).json({ error: "User not found." });

  const isTargetAgent = review.targetType === "AGENT" && review.targetId === actor.id;
  const isTargetAgencyAdmin = review.targetType === "AGENCY" && review.targetId === actor.orgId &&
    (actor.role === UserRole.AGENCY_ADMIN || actor.role === UserRole.DEVELOPER_ADMIN);
  if (!isTargetAgent && !isTargetAgencyAdmin) {
    return res.status(403).json({ error: "You may only reply to reviews about you or your agency." });
  }

  review.reply = { text: text.trim(), createdDate: new Date().toISOString() };
  writeDb(db);

  logAudit(actor.id, actor.fullName, actor.role, "REPLY_TO_REVIEW", id, "Review", { text: review.reply.text });

  // FIX 9/10: notify the original reviewer that the agent/agency replied.
  const reviewer = db.users.find(u => u.id === review.reviewerId);
  if (reviewer?.email) {
    sendMockEmail(
      reviewer.email,
      "[Nerou Finder] You Received a Reply to Your Review",
      generateNotificationEmailHtml(
        "Reply to Your Review",
        reviewer.fullName,
        `<p>${actor.fullName} replied to your review: "${review.reply.text}"</p>`
      ),
      "review_reply"
    );
  }
  if (reviewer) {
    notifyUser(db, reviewer.id, {
      type: "review_reply",
      title: "Reply to Your Review",
      body: `${actor.fullName} replied to your review.`
    });
  }
  writeDb(db);

  res.json({ success: true, review });
});

// FIX 10: report a review as abusive/policy-violating - surfaces in the admin moderation
// queue's "reported" filter without auto-hiding it (admin still decides).
app.post("/api/reviews/:id/report", authMiddleware, (req, res) => {
  const { id } = req.params;
  const db = readDb();
  if (!db.reviews) db.reviews = [];
  const review = db.reviews.find(r => r.id === id);
  if (!review) return res.status(404).json({ error: "Review not found." });

  review.reportCount = (review.reportCount || 0) + 1;
  writeDb(db);

  const authReq = req as AuthenticatedRequest;
  logAudit(authReq.user?.id || "unknown", authReq.user?.fullName || "User", (authReq.user?.role as UserRole) || UserRole.REGISTERED, "REPORT_REVIEW", id, "Review", {});

  res.json({ success: true, review });
});

// Admin Review Moderation endpoints
app.get("/api/admin/reviews", authMiddleware, requireRole([UserRole.PLATFORM_ADMIN]), (req, res) => {
  const db = readDb();
  if (!db.reviews) db.reviews = [];
  
  const reviewsWithNames = db.reviews.map(r => {
    const reviewer = db.users.find(u => u.id === r.reviewerId);
    const name = reviewer ? (reviewer as any).fullName || reviewer.email : "Unknown User";
    return {
      ...r,
      reviewerName: name
    };
  });
  
  res.json(reviewsWithNames);
});

app.put("/api/admin/reviews/:id", authMiddleware, requireRole([UserRole.PLATFORM_ADMIN]), (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  
  if (!["APPROVED", "REJECTED"].includes(status)) {
    return res.status(400).json({ error: "Invalid status. Must be APPROVED or REJECTED." });
  }
  
  const db = readDb();
  if (!db.reviews) db.reviews = [];
  
  const idx = db.reviews.findIndex(r => r.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: "Review not found." });
  }
  
  db.reviews[idx].status = status;
  writeDb(db);

  // Tell the reviewer their review was moderated - it previously changed status with no
  // notification at all, so a reviewer would only ever find out by checking the app again.
  const reviewer = db.users.find(u => u.id === db.reviews[idx].reviewerId);
  if (reviewer?.email) {
    const isApproved = status === "APPROVED";
    sendMockEmail(
      reviewer.email,
      isApproved ? "[Nerou Finder] Your review is now live" : "[Nerou Finder] Your review was not approved",
      generateNotificationEmailHtml(
        isApproved ? "Review Published" : "Review Not Approved",
        reviewer.fullName,
        isApproved
          ? `<p>Your review has been approved and is now visible publicly.</p>`
          : `<p>Your review didn't meet our moderation guidelines and was not published. Contact support if you believe this was a mistake.</p>`
      ),
      "review_moderated"
    );
  }
  if (reviewer) {
    const isApproved = status === "APPROVED";
    notifyUser(db, reviewer.id, {
      type: "review_moderated",
      title: isApproved ? "Review Published" : "Review Not Approved",
      body: isApproved ? "Your review has been approved and is now visible publicly." : "Your review was not approved."
    });
    writeDb(db);
  }

  res.json({ success: true, review: db.reviews[idx] });
});

app.delete("/api/admin/reviews/:id", authMiddleware, requireRole([UserRole.PLATFORM_ADMIN]), (req, res) => {
  const { id } = req.params;
  const db = readDb();
  if (!db.reviews) db.reviews = [];

  const idx = db.reviews.findIndex(r => r.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: "Review not found." });
  }

  const [removed] = db.reviews.splice(idx, 1);
  writeDb(db);

  const authReq = req as AuthenticatedRequest;
  logAudit(
    authReq.user?.id || "unknown",
    authReq.user?.fullName || "Admin",
    (authReq.user?.role as UserRole) || UserRole.PLATFORM_ADMIN,
    "DELETE_REVIEW",
    id,
    "Review",
    { targetId: removed.targetId, targetType: removed.targetType }
  );

  res.json({ success: true });
});

// -----------------------------------------------------------------------------
// ERROR LOGGING & MONITORING INFRASTRUCTURE
// -----------------------------------------------------------------------------

// Helper for structured JSON logging of unhandled errors
function logStructuredError(route: string, error: any, req?: any) {
  const logData = {
    severity: "ERROR",
    timestamp: new Date().toISOString(),
    message: error?.message || String(error),
    stack: error?.stack,
    route,
    method: req?.method,
    headers: req ? {
      "user-agent": req.headers["user-agent"],
      "host": req.headers["host"],
    } : undefined,
    query: req?.query,
    body: req?.body ? { ...req.body, password: req.body.password ? "***" : undefined } : undefined
  };
  console.error(JSON.stringify(logData));
}

// Global process exception handlers
process.on("unhandledRejection", (reason: any) => {
  const logData = {
    severity: "CRITICAL",
    timestamp: new Date().toISOString(),
    message: `Unhandled Rejection: ${reason?.message || String(reason)}`,
    stack: reason?.stack,
  };
  console.error(JSON.stringify(logData));
});

process.on("uncaughtException", (error: Error) => {
  const logData = {
    severity: "CRITICAL",
    timestamp: new Date().toISOString(),
    message: `Uncaught Exception: ${error.message}`,
    stack: error.stack,
  };
  console.error(JSON.stringify(logData));
});

// Admin-only JSON export of database
app.get("/api/admin/export", (req, res, next) => {
  try {
    const db = readDb();
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", "attachment; filename=nerou_database_export.json");
    res.json(db);
  } catch (error) {
    next(error);
  }
});

// Express Error Handling Middleware (must be after routes but before static files)
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logStructuredError(req.originalUrl || req.path, err, req);
  res.status(500).json({
    error: "Internal Server Error",
    message: process.env.NODE_ENV === "production" ? "An unexpected error occurred." : err.message
  });
});

// -----------------------------------------------------------------------------
// VITE OR STATIC FILE MIDDLEWARE
// -----------------------------------------------------------------------------
async function startServer() {
  try {
    await initDb();
    console.log("PostgreSQL database initialized successfully.");
  } catch (err) {
    // Postgres is the sole source of truth now (no more data.json fallback store), so a
    // failed init means the app has nowhere to read or persist real data - starting anyway
    // would silently serve/collect data that goes nowhere. Fail the boot instead.
    console.error("FATAL: Failed to initialize the database on startup. Refusing to start.", err);
    process.exit(1);
  }

  // Listings saved through the form before the two furnishing fields were kept in step: put them right once (idempotent).
  try {
    const db = readDb();
    const fixed = repairFurnishing(db.properties);
    if (fixed > 0) { writeDb(db); console.log(`Corrected the furnishing of ${fixed} listing(s).`); }
  } catch (err) {
    console.error("Furnishing repair failed:", err);
  }

  // Move any identity documents uploaded before private storage existed out of the public folder.
  try {
    const moved = migrateLegacyVerificationDocuments();
    if (moved > 0) console.log(`Moved ${moved} verification document(s) into private storage.`);
  } catch (err) {
    console.error("Verification document privacy migration failed:", err);
  }

  // Sales Desk reminders (follow-ups, viewings): hourly, plus once shortly after boot so a restart
  // never means a missed morning. Each lead/viewing is flagged when reminded, so repeats are safe.
  const crmSweep = () => {
    try { runCrmReminders(); } catch (err) { console.error("CRM reminder sweep failed:", err); }
    try { runProspectReminders(); } catch (err) { console.error("Prospect reminder sweep failed:", err); }
    try { runWeeklyOwnerReport(); } catch (err) { console.error("Weekly owner report failed:", err); }
  };
  setTimeout(crmSweep, 2 * 60 * 1000);
  setInterval(crmSweep, 60 * 60 * 1000);

  // Google Search Console results, once a day when the owner has connected it (Google's figures change daily).
  // "Tell me when one is listed": every 10 minutes, email the people whose wanted home was just published.
  const wantedSweep = () => { try { runWantedSweep(); } catch (err) { console.error("Property alert sweep failed:", err); } };
  setTimeout(wantedSweep, 60 * 1000);
  setInterval(wantedSweep, 10 * 60 * 1000);

  searchConsoleState(); // reads the saved results now, which also switches on the pages real searches asked for
  const searchSweep = () => {
    const last = Date.parse(searchConsoleState().fetchedAt || "");
    if (!(Date.now() - last < 20 * 3600_000)) void refreshSearchConsole();
  };
  setTimeout(searchSweep, 5 * 60 * 1000);
  setInterval(searchSweep, 6 * 60 * 60 * 1000);

  // Growth engine: its switches are read now (all off until an admin turns them on); a job whose switch is on runs when due, checked
  // every half hour. A failing job emails the platform admins, at most once a day.
  setEngineHooks({
    notifyFailure: (job, error) => {
      const db = readDb();
      for (const admin of platformAdmins(db)) {
        sendMockEmail(admin.email, `[Nerou Finder] Growth engine job failed: ${job.en}`,
          generateNotificationEmailHtml("Growth engine", admin.fullName, `<p>The job "${escapeHtml(job.en)}" failed.</p><p><code>${escapeHtml(error)}</code></p><p>It tries again by itself. Details: Admin, SEO Center, Growth engine.</p>`), "seo_engine_failure");
      }
    },
    // problems the monitor found: one email listing the new ones
    notifyAlerts: alerts => {
      const list = alerts.map(a => `<li><strong>${a.severity === "critical" ? "Serious: " : ""}${escapeHtml(a.title)}</strong><br/>${escapeHtml(a.detail)}</li>`).join("");
      for (const admin of platformAdmins(readDb())) {
        sendMockEmail(admin.email, `[Nerou Finder] ${alerts.length} new site problem${alerts.length === 1 ? "" : "s"}`,
          generateNotificationEmailHtml("Site check", admin.fullName, `<p>The daily check found:</p><ul>${list}</ul><p>Each problem is reported once and closes by itself when it is fixed. Details: Admin, SEO Center, Growth engine, Alerts.</p>`), "seo_engine_alert");
      }
    },
    // every week: what people search for that we have too few homes for, so agents can be asked to add them
    sendDigest: items => {
      const origin = (process.env.APP_URL || "https://neroufinder.com").replace(/\/$/, "");
      const rows = items.map(i => `<li><strong>${escapeHtml(i.keyword)}</strong>: ${i.impressions} Google views in 28 days, we have ${i.homes} home${i.homes === 1 ? "" : "s"} (need ${i.needed})${i.path ? ` - <a href="${origin}${i.path}">page</a>` : ""}</li>`).join("");
      for (const admin of platformAdmins(readDb())) {
        sendMockEmail(admin.email, "[Nerou Finder] Homes people search for that we do not have yet",
          generateNotificationEmailHtml("Homes to find", admin.fullName, `<p>These searches bring people to Google results where we have too few homes. Ask agents to list them:</p><ul>${rows}</ul><p>Real Search Console figures. The full list: Admin, SEO Center, Growth engine, Demand.</p>`), "seo_engine_digest");
      }
    }
  });
  void loadFlags().then(() => Promise.all([ensureJobRows(), loadPageBlocks()])).catch(err => console.error("SEO engine start-up failed:", err));
  const engineSweep = () => { void runDueJobs().catch(err => console.error("SEO engine sweep failed:", err)); };
  setTimeout(engineSweep, 4 * 60 * 1000);
  setInterval(engineSweep, 10 * 60 * 1000);

  // the WhatsApp number, if an admin has connected one
  void whatsappBot.start().catch(err => console.error("WhatsApp start-up failed:", err));

  // Verification document expiry sweep: flags EXPIRED docs and sends 30/7-day reminder emails.
  checkDocumentExpiryAndReminders();
  setInterval(checkDocumentExpiryAndReminders, 24 * 60 * 60 * 1000);

  // Trial / subscription ending: reminders 7 days and 1 day before, and a notice when it has ended. A few minutes after boot (so a
  // restart never skips a day), then daily.
  const subscriptionSweep = () => {
    try { checkSubscriptionExpiryAndReminders(); } catch (err) { console.error("Subscription reminder sweep failed:", err); }
  };
  setTimeout(subscriptionSweep, 3 * 60 * 1000);
  setInterval(subscriptionSweep, 24 * 60 * 60 * 1000);

  // Listing availability staleness sweep: 14-day "please confirm" reminder emails and 30-day
  // auto-pause. Same interval/pattern as the verification document expiry sweep above.
  checkPropertyStalenessAndReminders();
  setInterval(checkPropertyStalenessAndReminders, 24 * 60 * 60 * 1000);

  // Partner Feed Import sweep: syncs every ACTIVE FeedSource every 6 hours. Same
  // interval-job pattern as the two sweeps above.
  runFeedSourceSyncSweep();
  setInterval(runFeedSourceSyncSweep, 6 * 60 * 60 * 1000);

  // Agents' own connected listing feeds: read again every six hours (the first pass waits a few minutes after boot).
  setTimeout(runAgentFeedSweep, 5 * 60 * 1000);
  setInterval(runAgentFeedSweep, 6 * 60 * 60 * 1000);

  // Search engines are told about new and changed pages by themselves: a few minutes after boot (so a deploy that adds pages is
  // announced) and then every three hours. Only the live site; INDEXNOW_AUTO=off switches it off.
  if (process.env.NODE_ENV === "production" && process.env.INDEXNOW_AUTO !== "off") {
    setTimeout(() => { void runIndexNowSweep(); }, 4 * 60 * 1000);
    setInterval(() => { void runIndexNowSweep(); }, 3 * 60 * 60 * 1000);
  }

  // Dynamic SEO meta tags for properties
  app.get("/properties/:id", (req, res, next) => {
    const { id } = req.params;
    const db = readDb();
    const property = db.properties.find(p => p.id === id);
    if (!property) {
      return next();
    }

    let indexPath = path.join(process.cwd(), "dist", "index.html");
    if (!fs.existsSync(indexPath)) {
      indexPath = path.join(process.cwd(), "index.html");
    }

    if (fs.existsSync(indexPath)) {
      try {
        let html = fs.readFileSync(indexPath, "utf-8");
        // escapeHtml on both: property.title and property.description are agent-supplied and
        // were interpolated raw into <title> and into content="..." attributes. The area-guide
        // handler below already escapes (its content is curated, so the risk is lower there) -
        // this one handled the attacker-controlled strings and didn't. A title containing
        // "> closed the attribute and injected markup into every crawler and social preview.
        // .trim() because titles arrive with leading whitespace (the one live listing renders
        // as "<title> Office For Rent In Qatar | Nerou Finder").
        const rawTitle = (property.title || "Property").trim();
        // The tab title is built from the listing's facts ("2-Bed Villa for Rent in Al Markhiya - QAR 40,000/mo"), not the
        // agent's headline, which is often cut short or generic. The page's own heading keeps the agent's words.
        const lang: SeoLang = (res.locals.seoLang as SeoLang) || "en";
        const title = escapeHtml(listingTitle(property, "en", db.locations));
        // Social cards can carry the agent's own prose; search snippets get the structured
        // line (see buildListingMetaDescription). Both are escaped.
        const socialDesc = escapeHtml(
          (property.description || "").replace(/\s+/g, " ").trim().slice(0, 300) ||
            "Verified property listing in Qatar on Nerou Finder."
        );
        const metaDesc = buildListingMetaDescription(property);
        const coverImage = property.images && property.images.length > 0
          ? property.images[0]
          : "/assets/images/hero-doha-skyline.jpg";

        const origin = requestOrigin(req);
        const absoluteCoverImage = coverImage.startsWith("http")
          ? coverImage
          : `${origin}${coverImage}`;

        html = html.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`);
        html = html.replace(/<meta property="og:title" content="[^"]*"\s*\/?>/g, `<meta property="og:title" content="${title}" />`);
        html = html.replace(/<meta property="og:description" content="[^"]*"\s*\/?>/g, `<meta property="og:description" content="${socialDesc}" />`);
        html = html.replace(/<meta property="og:image" content="[^"]*"\s*\/?>/g, `<meta property="og:image" content="${absoluteCoverImage}" />`);
        html = html.replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/g, `<meta name="twitter:title" content="${title}" />`);
        html = html.replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/g, `<meta name="twitter:description" content="${socialDesc}" />`);
        html = html.replace(/<meta name="twitter:image" content="[^"]*"\s*\/?>/g, `<meta name="twitter:image" content="${absoluteCoverImage}" />`);
        // The listing's own image dimensions are unknown here, so drop the homepage's
        // hardcoded og:image:width/height rather than assert wrong ones.
        html = html.replace(/\s*<meta property="og:image:(?:width|height)" content="[^"]*"\s*\/?>/g, "");
        html = applyMetaDescription(html, metaDesc);

        // Structured data (schema.org RealEstateListing) so search engines can render this
        // listing as a rich result (price, address, photo) instead of a plain blue link - the
        // single highest-leverage SEO gap this app had, since sitemap.xml/robots.txt already
        // advertise every one of these URLs and this route already computes everything the
        // JSON-LD block needs. Injected server-side (not just client-side) so it's present in
        // the very first response a crawler sees, with no JS execution required.
        const permalink = `${origin}${withLang(`/properties/${property.id}`, lang)}`;
        html = applyCanonicalUrls(html, permalink);
        // The search pages this listing belongs to: its breadcrumb, and crawlable links up to them.
        const own = buildLandingPages(db.properties).filter(l => l.indexable && l.listings.some(x => x.id === property.id));
        const crumbs = (l: SeoLang) => listingCrumbs(property, own, l, db.locations, listingTitle(property, l, db.locations).replace(/\s*[|]\s*(Nerou Finder|نيرو فايندر)$/, ""));
        const structuredData = {
          "@context": "https://schema.org",
          "@type": "RealEstateListing",
          name: rawTitle,
          description: (property.description || "").trim() || metaDesc,
          inLanguage: lang,
          url: permalink,
          image: (property.images && property.images.length > 0 ? property.images : [absoluteCoverImage])
            .map(img => (img.startsWith("http") ? img : `${origin}${img}`)),
          datePosted: property.createdDate,
          address: {
            "@type": "PostalAddress",
            addressLocality: property.district,
            addressRegion: property.city,
            addressCountry: "QA"
          },
          offers: {
            "@type": "Offer",
            price: property.price,
            priceCurrency: property.currency || "QAR",
            availability: isPublishedListing(property) ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
            businessFunction: property.transactionType === "FOR_RENT"
              ? "http://purl.org/goodrelations/v1#LeaseOut"
              : "http://purl.org/goodrelations/v1#Sell"
          },
          numberOfRooms: property.bedrooms,
          numberOfBathroomsTotal: property.bathrooms,
          floorSize: {
            "@type": "QuantitativeValue",
            value: property.area,
            unitCode: property.sizeUnit === "SQFT" ? "FTK" : "MTK"
          }
        };
        const jsonLdScript = [structuredData, breadcrumbJsonLd(crumbs(lang), lang, origin)]
          .map(d => `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, "\\u003c")}</script>`)
          .join("");
        html = html.includes("</head>")
          ? html.replace("</head>", `${jsonLdScript}</head>`)
          : html + jsonLdScript;

        // Links up to the landing pages this listing belongs to (crawlable internal links), then the
        // Arabic variant / alternates and a readable body for crawlers.
        const propDeal = dealOf(property.transactionType);
        const propReport = propDeal ? findReport(buildPriceReports(db.properties, db.locations), propDeal, canonicalAreaSlug(property.district || "")) : undefined;
        const linksFor = (l: SeoLang) => [
          ...(propReport ? [{ path: reportPath(propReport.deal, propReport.slug), label: l === "ar" ? (propReport.deal === "RENT" ? `متوسط الإيجار في ${propReport.districtAr}` : `أسعار العقارات في ${propReport.districtAr}`) : (propReport.deal === "RENT" ? `Average rent in ${propReport.district}` : `Property prices in ${propReport.district}`) }] : []),
          ...own
            .sort((x, y) => y.listings.length - x.listings.length)
            .slice(0, 6)
            .map(x => ({ path: x.path, label: landingLabel(x, l, db.locations) }))
        ];
        return res.send(seoFinish(html, req, res, {
          enPath: `/properties/${property.id}`,
          arTitle: listingTitle(property, "ar", db.locations),
          arDesc: listingMetaAr(property, db.locations),
          image: absoluteCoverImage,
          // a paused, rented or removed listing stays reachable for people with the link, but is no longer offered to search engines
          noindex: !isPublishedListing(property),
          body: { en: propertyBodyHtml(property, "en", linksFor("en"), crumbs("en")), ar: propertyBodyHtml(property, "ar", linksFor("ar"), crumbs("ar")) }
        }));
      } catch (err) {
        console.error("SEO dynamic meta hydration failed:", err);
      }
    }
    next();
  });

  // Dynamic SEO meta tags for area guides - same pattern as GET /properties/:id above (must
  // also be registered before the Vite/static-file catch-all below for the same reason).
  app.get("/areas/:slug", (req, res, next) => {
    const guide = getAreaGuideBySlug(req.params.slug);
    if (!guide) {
      return next();
    }

    let indexPath = path.join(process.cwd(), "dist", "index.html");
    if (!fs.existsSync(indexPath)) {
      indexPath = path.join(process.cwd(), "index.html");
    }

    if (fs.existsSync(indexPath)) {
      try {
        let html = fs.readFileSync(indexPath, "utf-8");
        const title = escapeHtml(`${guide.title} | Nerou Finder`);
        // Kept unescaped alongside the escaped copy: applyMetaDescription escapes its own
        // input, so passing the pre-escaped string would double-encode (& -> &amp;amp;).
        const rawDesc = guide.overview.slice(0, 200).trim() + (guide.overview.length > 200 ? "…" : "");
        const desc = escapeHtml(rawDesc);

        html = html.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`);
        html = html.replace(/<meta property="og:title" content="[^"]*"\s*\/?>/g, `<meta property="og:title" content="${title}" />`);
        html = html.replace(/<meta property="og:description" content="[^"]*"\s*\/?>/g, `<meta property="og:description" content="${desc}" />`);
        html = html.replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/g, `<meta name="twitter:title" content="${title}" />`);
        html = html.replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/g, `<meta name="twitter:description" content="${desc}" />`);
        html = applyMetaDescription(html, rawDesc);

        const areaLang: SeoLang = (res.locals.seoLang as SeoLang) || "en";
        const origin = requestOrigin(req);
        const permalink = `${origin}${withLang(`/areas/${guide.slug}`, areaLang)}`;
        html = applyCanonicalUrls(html, permalink);
        const areaCrumbs = (l: SeoLang) => [
          { name: l === "ar" ? "الرئيسية" : "Home", path: "/" },
          { name: l === "ar" ? "أدلة المناطق" : "Area guides", path: "/area-guides" },
          { name: l === "ar" ? guide.titleAr : guide.title, path: `/areas/${guide.slug}` }
        ];
        const structuredData = {
          "@context": "https://schema.org",
          "@type": "Place",
          name: areaLang === "ar" ? guide.titleAr : guide.title,
          description: areaLang === "ar" ? guide.overviewAr : guide.overview,
          inLanguage: areaLang,
          url: permalink,
          address: {
            "@type": "PostalAddress",
            addressLocality: guide.district,
            addressRegion: guide.cityLabel,
            addressCountry: "QA"
          }
        };
        const jsonLdScript = [structuredData, breadcrumbJsonLd(areaCrumbs(areaLang), areaLang, origin)]
          .map(d => `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, "\\u003c")}</script>`)
          .join("");
        html = html.includes("</head>")
          ? html.replace("</head>", `${jsonLdScript}</head>`)
          : html + jsonLdScript;

        const areaDb = readDb();
        const areaSlug = canonicalAreaSlug(guide.district);
        const areaLinks = (l: SeoLang) => buildLandingPages(areaDb.properties)
          .filter(x => x.indexable && x.spec.area === areaSlug)
          .map(x => ({ path: x.path, label: landingLabel(x, l, areaDb.locations) }));
        // Every area page also leads on: this area's price reports (only where the live listings back one up), the
        // whole-Qatar searches, the other area guides and the guides. A guide with no listings used to be a dead end.
        const areaReports = buildPriceReports(areaDb.properties, areaDb.locations);
        const areaSections = (l: SeoLang) => {
          const ar = l === "ar";
          const reportLinks = (["RENT", "SALE"] as const)
            .map(deal => findReport(areaReports, deal, areaSlug))
            .filter((r): r is PriceReport => !!r)
            .map(r => ({ path: reportPath(r.deal, r.slug), label: ar ? (r.deal === "RENT" ? `متوسط الإيجار في ${r.districtAr}` : `أسعار العقارات في ${r.districtAr}`) : (r.deal === "RENT" ? `Average rent in ${r.district}` : `Property prices in ${r.district}`) }));
          const qatarWide = buildLandingPages(areaDb.properties)
            .filter(x => x.indexable && !x.spec.area && !x.spec.type)
            .map(x => ({ path: x.path, label: landingLabel(x, l, areaDb.locations) }));
          return [
            { heading: ar ? "أسعار هذه المنطقة" : "Prices in this area", links: reportLinks },
            { heading: ar ? "ابحث في كل قطر" : "Search all of Qatar", links: [...qatarWide, { path: "/price-check", label: ar ? "هل السعر عادل؟ افحصه مجاناً" : "Is this price fair? Check it for free" }, ...CALC_TOOLS.map(c => ({ path: c.path, label: calcPick(c.h1, l) }))] },
            { heading: ar ? "مناطق أخرى" : "Other area guides", links: AREA_GUIDES.filter(g => g.slug !== guide.slug).map(g => ({ path: `/areas/${g.slug}`, label: ar ? g.titleAr : g.title })) },
            { heading: ar ? "أدلة قطر العقارية" : "Qatar property guides", links: [{ path: GUIDES_PATH, label: hubText(l).h1 }] }
          ];
        };
        const arOverview = guide.overviewAr.slice(0, 200).trim() + (guide.overviewAr.length > 200 ? "…" : "");
        return res.send(seoFinish(html, req, res, {
          enPath: `/areas/${guide.slug}`,
          arTitle: `${guide.titleAr} | ${SITE_NAME_AR}`,
          arDesc: arOverview,
          body: {
            en: areaBodyHtml({ title: guide.title, overview: guide.overview, highlights: guide.highlights, lang: "en", links: areaLinks("en"), crumbs: areaCrumbs("en"), sections: areaSections("en") }),
            ar: areaBodyHtml({ title: guide.titleAr, overview: guide.overviewAr, highlights: guide.highlightsAr, lang: "ar", links: areaLinks("ar"), crumbs: areaCrumbs("ar"), sections: areaSections("ar") })
          }
        }));
      } catch (err) {
        console.error("SEO dynamic meta hydration failed (area guide):", err);
      }
    }
    next();
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    
    // Serve static files with production cache control headers
    app.use(express.static(distPath, {
      maxAge: "1y",
      etag: true,
      setHeaders: (res, filePath) => {
        // hashed build files: kept a year; files that keep their name (sw.js, manifest.json, pages): always re-checked
        const rule = cacheControlFor(filePath);
        if (rule) res.setHeader("Cache-Control", rule);
        else if (!/\/assets\//.test(filePath.replace(/\\/g, "/"))) res.setHeader("Cache-Control", "no-cache");
      }
    }));

    // A script/style file of an OLD version that no longer exists must answer a plain 404, not the page's HTML:
    // the browser reads HTML-as-a-script as a crash ("Failed to fetch dynamically imported module").
    app.get("/assets/*", (_req, res) => {
      res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Not found");
    });

    // Every unmatched path used to fall through here and return 200 with the SPA shell, so
    // any string at all was a valid page: GET /nonexistent-page-xyz answered 200 OK. Soft
    // 404s let crawlers mint unlimited duplicate URLs off typos and stale links, burning
    // crawl budget on a site whose sitemap is small enough to matter.
    //
    // Known SPA paths still get the shell (React routes them client-side - see
    // STATIC_TAB_PATHS in VisitorExperience.tsx); /properties/:id and /areas/:slug reach
    // this point only when their handlers above called next(), i.e. the id or slug does not
    // exist, which is a genuine 404. Anything else is a 404 too.
    app.get("*", (req, res) => {
      if (SPA_PATHS.has(normalizePath(req.path))) {
        return res.sendFile(path.join(distPath, "index.html"));
      }
      // Genuine 404: correct status, plus noindex so a crawler that followed a stale link
      // never files the SPA shell under that URL.
      try {
        const shell = fs.readFileSync(path.join(distPath, "index.html"), "utf-8");
        return res
          .status(404)
          .type("html")
          .send(shell.replace("</head>", `<meta name="robots" content="noindex" /></head>`));
      } catch {
        return res.status(404).sendFile(path.join(distPath, "index.html"));
      }
    });
  }

  // Must be registered after every route/middleware above (so it actually sees their errors)
  // and is itself a no-op when SENTRY_DSN isn't set, matching Sentry.init()'s own dormant gate.
  if (process.env.SENTRY_DSN) {
    Sentry.setupExpressErrorHandler(app);
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });

  // Real-time notification push, sharing the same HTTP server/port as the REST API (no
  // separate port to open on Render). Auth happens on the handshake itself via a `?token=`
  // query param carrying the same JWT as every other authenticated request - a WebSocket
  // connection from the browser can't attach a custom Authorization header the way fetch() can.
  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (ws, req) => {
    let userId: string | undefined;
    try {
      const token = new URL(req.url || "", "http://localhost").searchParams.get("token");
      if (!token) throw new Error("Missing token");
      userId = (jwt.verify(token, JWT_SECRET) as any).id;
    } catch {
      ws.close(4001, "Invalid or missing token");
      return;
    }
    if (!wsConnections.has(userId!)) wsConnections.set(userId!, new Set());
    wsConnections.get(userId!)!.add(ws);
    ws.on("close", () => {
      const set = wsConnections.get(userId!);
      set?.delete(ws);
      if (set && set.size === 0) wsConnections.delete(userId!);
    });
  });

  // On a redeploy/restart (e.g. Render sends SIGTERM), stop accepting new connections and
  // wait for any already-queued database writes to finish before exiting, so a request that
  // already got a 200 response never silently loses its write.
  const shutdown = (signal: string) => {
    console.log(`${signal} received: draining pending writes before shutdown...`);
    void whatsappBot.stop().catch(() => {});
    server.close(() => {
      flushPendingWrites()
        .catch(() => {})
        .finally(() => process.exit(0));
    });
    // Safety net in case something hangs indefinitely.
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

// Skipped under the test runner (Vitest sets NODE_ENV=test automatically) - tests import
// `app` directly and drive it with supertest, calling initDb() themselves against a test
// database instead of binding a real port or starting the interval-based background sweeps.
if (process.env.NODE_ENV !== "test") {
  startServer();
}
