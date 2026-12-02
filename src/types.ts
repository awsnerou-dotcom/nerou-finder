/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export enum UserRole {
  VISITOR = "VISITOR",
  REGISTERED = "REGISTERED",
  AGENT = "AGENT",
  AGENCY_ADMIN = "AGENCY_ADMIN",
  DEVELOPER_ADMIN = "DEVELOPER_ADMIN",
  PLATFORM_ADMIN = "PLATFORM_ADMIN",
  SUPER_ADMIN = "SUPER_ADMIN"
}

export enum VerificationStatus {
  PENDING = "PENDING",
  APPROVED = "APPROVED",
  REJECTED = "REJECTED",
  SUSPENDED = "SUSPENDED"
}

// Splits AGENT accounts into agents affiliated with an agency (invited, no personal
// subscription) vs. independent agents (self-signed-up, carry their own subscription).
export enum AgentType {
  INDEPENDENT_AGENT = "INDEPENDENT_AGENT",
  AGENCY_AGENT = "AGENCY_AGENT"
}

// Signup-forward onboarding/approval pipeline. Only meaningful for new-signup AGENT
// (INDEPENDENT_AGENT only), AGENCY_ADMIN, and DEVELOPER_ADMIN accounts - REGISTERED/VISITOR
// and AGENCY_AGENT accounts never get gated by this. IMPORTANT: undefined always means
// "grandfathered / fully active" for accounts created before this pipeline existed - never
// treat undefined as "not yet approved".
export enum ApplicationStatus {
  PENDING_APPROVAL = "PENDING_APPROVAL",
  AWAITING_PAYMENT = "AWAITING_PAYMENT",
  AWAITING_DOCUMENTS = "AWAITING_DOCUMENTS",
  UNDER_VERIFICATION = "UNDER_VERIFICATION",
  ACTIVE = "ACTIVE"
}

export enum TransactionType {
  FOR_SALE = "FOR_SALE",
  FOR_RENT = "FOR_RENT",
  OFF_PLAN = "OFF_PLAN",
  COMMERCIAL_SALE = "COMMERCIAL_SALE",
  COMMERCIAL_LEASE = "COMMERCIAL_LEASE",
  LAND_SALE = "LAND_SALE"
}

export enum PropertyType {
  APARTMENT = "APARTMENT",
  VILLA = "VILLA",
  TOWNHOUSE = "TOWNHOUSE",
  PENTHOUSE = "PENTHOUSE",
  COMPOUND = "COMPOUND",
  STUDIO = "STUDIO",
  ROOM = "ROOM",
  OFFICE = "OFFICE",
  RETAIL = "RETAIL",
  SHOP = "SHOP",
  WAREHOUSE = "WAREHOUSE",
  BUILDING = "BUILDING",
  LAND = "LAND",
  HOTEL_APARTMENT = "HOTEL_APARTMENT",
  COMMERCIAL = "COMMERCIAL",
  RESIDENTIAL = "RESIDENTIAL",
  FARM = "FARM",
  CHALET = "CHALET",
  OTHER = "OTHER"
}

export interface LocationItem {
  id: string;
  name: string;
  nameAr: string;
  type: "COUNTRY" | "MUNICIPALITY" | "CITY" | "AREA" | "DISTRICT" | "SUB_AREA";
  parentId?: string;
  latitude?: number;
  longitude?: number;
  seoSlug?: string;
  isActive: boolean;
}

export enum ListingStatus {
  DRAFT = "DRAFT",
  PENDING_REVIEW = "PENDING_REVIEW",
  PUBLISHED = "PUBLISHED",
  PAUSED = "PAUSED",
  SOLD = "SOLD",
  RENTED = "RENTED",
  SUSPENDED = "SUSPENDED"
}

export enum LeadStatus {
  NEW = "NEW",
  ASSIGNED = "ASSIGNED",
  CONTACTED = "CONTACTED",
  VIEWING_REQUESTED = "VIEWING_REQUESTED",
  VIEWING_SCHEDULED = "VIEWING_SCHEDULED",
  NEGOTIATION = "NEGOTIATION",
  CONVERTED = "CONVERTED",
  LOST = "LOST"
}

export enum OrganizationType {
  AGENCY = "AGENCY",
  DEVELOPER = "DEVELOPER"
}

export interface User {
  id: string;
  /** visits to this person's public page by day (YYYY-MM-DD), kept for 120 days; private to the owner */
  profileViewsByDay?: Record<string, number>;
  /** a link to the person's own listings feed (CSV, JSON or XML) that is read again every few hours; private to the owner */
  listingFeed?: {
    url: string;
    active: boolean;
    /** publish the complete listings as they arrive, or keep them as drafts to review first */
    autoPublish: boolean;
    connectedDate: string;
    lastSyncDate?: string;
    lastSyncStats?: { created: number; updated: number; drafts: number; skipped: number };
    lastError?: string;
  };
  email: string;
  fullName: string;
  phone: string;
  whatsapp?: string;
  role: UserRole;
  orgId?: string; // Optional reference to Organization
  avatarUrl?: string;
  bio?: string;
  languages?: string[];
  specialties?: string[]; // e.g. areas or property types
  verificationStatus: VerificationStatus;
  /** an admin approved this account by hand: the document checklist no longer takes the approval back */
  verifiedByAdmin?: boolean;
  createdDate: string;
  password?: string;
  isExpat?: boolean; // Determines whether PASSPORT is a required verification document for AGENT role
  agentType?: AgentType; // Only meaningful when role === UserRole.AGENT
  // Declared licensed agency/brokerage an INDEPENDENT_AGENT operates under (Qatar regulation
  // requires this even when billing independently) - a text companion to the
  // AGENCY_AUTHORIZATION_LETTER upload, since the letter itself isn't queryable/displayable.
  affiliatedAgencyName?: string;
  applicationStatus?: ApplicationStatus; // Onboarding pipeline state - undefined means grandfathered/active
  // Automatic follow-up / viewing reminder emails from the sales desk. On unless set to false.
  followUpRemindersEnabled?: boolean;
  // Platform admins: where the sales-pipeline emails go. Empty = the email they sign in with.
  prospectReminderEmail?: string;
  // Independent-agent subscription fields (same shape as Organization's equivalents below).
  // Only meaningful for an AGENT whose effective AgentType is INDEPENDENT_AGENT - an
  // AGENCY_AGENT's access is governed entirely by their agency Organization's subscription.
  subscriptionPlanId?: string;
  subscriptionExpiry?: string;
  subscriptionStatus?: "ACTIVE" | "SUSPENDED" | "CANCELLED" | "PENDING_APPROVAL";
  subscriptionActivationMethod?: "MANUAL" | "BANK_TRANSFER" | "INVOICE" | "OTHER";
  /** see Organization.subscriptionReminders */
  subscriptionReminders?: { d7?: string; d1?: string; expired?: string };
  subscriptionNotes?: string;
  // First-time contextual onboarding tour (Agent/Agency Admin/Developer Admin dashboards) -
  // true once the user has dismissed/finished it, so it only auto-shows once. Undefined is
  // treated the same as false (never seen it) for every pre-existing account.
  hasSeenOnboardingTour?: boolean;
  // Edition of the tour last seen (see TOUR_VERSION in src/lib/tour.ts). Accounts that finished an
  // older edition (undefined/0 counts as edition 1) get a short "what's new" tour once.
  onboardingTourVersion?: number;
  // ---------------------------------------------------------------------------
  // Referral Program
  // ---------------------------------------------------------------------------
  // Short, unique, human-shareable code generated for every new user at signup (see
  // generateUniqueReferralCode() in server.ts). Optional only because accounts created
  // before this feature existed won't have one until a future backfill.
  referralCode?: string;
  // The referralCode of whoever referred this user, captured once at signup time from an
  // optional `?ref=` query param. Undefined for organic signups.
  referredByCode?: string;
  // How many other users have successfully signed up using this user's own referralCode.
  // Incremented on the REFERRING user at the moment a new signup redeems their code.
  successfulReferralsCount?: number;
  // Free ad-boost activations earned via the referral reward ladder (see
  // AGENT_REFERRALS_PER_BOOST_CREDIT below) - consumed one at a time by POST /api/ad-charges
  // instead of charging AD_CHARGE_PRICES when available.
  bonusBoostCredits?: number;
  // ---------------------------------------------------------------------------
  // Email ownership verification (OTP sent at signup, see POST /api/auth/signup
  // and /verify-otp/resend-otp in server.ts)
  // ---------------------------------------------------------------------------
  // Undefined/true for every account created before this feature existed (grandfathered -
  // never forced to retroactively re-verify) and for invitation-based signups (clicking a
  // link mailed to that exact address already proves inbox ownership). Explicitly false only
  // for a brand-new self-service signup until they confirm the code emailed to them; login is
  // blocked while this is false.
  emailVerified?: boolean;
  // bcrypt hash of the current pending 6-digit code - never the plaintext code itself, and
  // never sent to the client (stripped by sanitizeUser). Cleared once verified or superseded.
  pendingEmailOtpHash?: string;
  pendingEmailOtpExpiresAt?: string;
  // Wrong-code attempts against the current pendingEmailOtpHash - resets to 0 on every resend.
  pendingEmailOtpAttempts?: number;
  // ---------------------------------------------------------------------------
  // Forgot-password flow (see POST /api/auth/forgot-password and /reset-password)
  // ---------------------------------------------------------------------------
  // Single-use token, stored the same plaintext-but-random way as Invitation.token - it's a
  // high-entropy 32-byte value, not a low-entropy code like the email OTP above, so unlike the
  // OTP hash it doesn't need bcrypt. Cleared once used or superseded by a newer request.
  passwordResetToken?: string;
  passwordResetExpiresAt?: string;
  lastAdminReminderAt?: string;
}

// Referral reward ladder: every this-many successful referrals grants the referring
// AGENT/AGENCY_ADMIN/DEVELOPER_ADMIN one bonusBoostCredits unit (see POST /api/auth/signup's
// referral redemption and POST /api/ad-charges's credit-consumption logic in server.ts).
export const REFERRALS_PER_BOOST_CREDIT = 3;

// Resolves an AGENT's effective type defensively: existing accounts created before
// AgentType existed have agentType === undefined, so we derive it from orgId rather
// than treating undefined as an error or defaulting everyone to one fixed value.
export function getEffectiveAgentType(user: { role: UserRole; orgId?: string; agentType?: AgentType }): AgentType {
  if (user.agentType) return user.agentType;
  return user.orgId ? AgentType.AGENCY_AGENT : AgentType.INDEPENDENT_AGENT;
}

// FIX 4: the verified badge must reflect the agent's actual company, never imply Nerou
// itself employs them - Nerou is the platform, not the agent's employer. Shared between
// server (agent-info endpoint) and client (profile/search/listing surfaces) so the exact
// same label logic runs everywhere. Callers are responsible for only showing this when
// verificationStatus === APPROVED.
export function getVerifiedBadgeLabel(
  user: { role: UserRole; orgId?: string; agentType?: AgentType; affiliatedAgencyName?: string },
  orgName: string | undefined,
  isRtl: boolean
): string {
  const effectiveType = getEffectiveAgentType(user);

  if (effectiveType === AgentType.AGENCY_AGENT && orgName) {
    return isRtl ? `✓ موثّق — ${orgName}` : `✓ Verified — ${orgName}`;
  }

  if (effectiveType === AgentType.INDEPENDENT_AGENT && user.affiliatedAgencyName) {
    return isRtl
      ? `✓ موثّق — يعمل تحت ${user.affiliatedAgencyName}`
      : `✓ Verified — Operating under ${user.affiliatedAgencyName}`;
  }

  // Edge case: no agency affiliation on file at all.
  return isRtl ? "✓ وكيل مستقل موثّق" : "✓ Verified Independent Agent";
}

export interface Organization {
  id: string;
  /** visits to the public page by day (YYYY-MM-DD), kept for 120 days; private to the owner */
  profileViewsByDay?: Record<string, number>;
  name: string;
  nameAr?: string;
  type: OrganizationType;
  logoUrl: string;
  email: string;
  phone: string;
  whatsapp?: string;
  website?: string;
  verificationStatus: VerificationStatus;
  /** an admin approved this organisation by hand: the document checklist no longer takes the approval back */
  verifiedByAdmin?: boolean;
  subscriptionPlanId: string;
  subscriptionExpiry: string;
  createdDate: string;
  subscriptionStartDate?: string;
  subscriptionStatus?: "ACTIVE" | "SUSPENDED" | "CANCELLED" | "PENDING_APPROVAL";
  subscriptionNotes?: string;
  subscriptionActivationMethod?: "MANUAL" | "BANK_TRANSFER" | "INVOICE" | "OTHER";
  /** which "your subscription is ending" emails were sent, each for the expiry date it was sent for (a new date starts over) */
  subscriptionReminders?: { d7?: string; d1?: string; expired?: string };
  leadRoutingPolicy?: "ROUND_ROBIN" | "AREA_BASED" | "PERFORMANCE";
}

export interface PriceHistoryItem {
  price: number;
  date: string;
}

export type NearbyPlaceType = "SCHOOL" | "HOSPITAL" | "MALL" | "SUPERMARKET" | "MOSQUE" | "PARK" | "BEACH" | "METRO" | "RESTAURANT" | "OTHER";
export type NearbyDistanceUnit = "WALK_MIN" | "DRIVE_MIN" | "KM";
export interface NearbyPlace {
  type: NearbyPlaceType;
  name: string;
  nameAr?: string;
  value: number; // minutes for WALK_MIN / DRIVE_MIN, kilometres for KM
  unit: NearbyDistanceUnit;
}

export interface Property {
  id: string;
  listingId: string;
  title: string;
  titleAr?: string;
  description: string;
  descriptionAr?: string;
  propertyType: PropertyType;
  transactionType: TransactionType;
  price: number;
  currency: string; // e.g. QAR, USD
  rentalPeriod?: "MONTHLY" | "YEARLY" | "WEEKLY" | "DAILY";
  area: number; // in square meters
  sizeUnit: "SQM" | "SQFT";
  city: string; // e.g. Doha, Lusail, Al Rayyan
  district: string; // e.g. Marina District, West Bay, Pearl Qatar
  latitude: number;
  longitude: number;
  bedrooms: number;
  bathrooms: number;
  furnished: "YES" | "NO" | "PARTLY";
  parking: boolean;
  amenities: string[];
  images: string[];
  videoUrl?: string;
  // A link to a 3D / virtual tour, opened in a new tab; https only (see src/lib/virtualTour.ts).
  virtualTourUrl?: string;
  /** true only when the agent placed the exact pin on the map; otherwise latitude/longitude are a placeholder (see src/lib/mapPin.ts) */
  exactLocation?: boolean;
  // Added to search results (never stored): where the price stands against the market around it (src/lib/marketPosition.ts).
  marketPosition?: { percent: number; position: "below" | "in-line" | "above" };
  agentId: string;
  orgId: string; // Agency or Developer organization ID
  projectId?: string; // If off-plan / developer project
  verificationStatus: VerificationStatus;
  listingStatus: ListingStatus;
  qualityScore: number; // Listing quality score out of 100
  createdDate: string;
  updatedDate: string;
  lastVerifiedDate?: string;
  // Availability refresh cycle: baseline is set to createdDate at creation time (see
  // POST /api/properties) so every listing starts "fresh" instead of immediately stale.
  // Reset by PATCH /api/properties/:id/confirm-available. Staleness tiers (computed live,
  // never stored) are: 0-13d normal, 14-20d due-for-confirmation reminder window, 21-29d
  // "Availability Unconfirmed" (public badge + modest search ranking penalty), 30+d
  // auto-paused. See getAvailabilityStaleDays()/AVAILABILITY_* constants below.
  lastConfirmedAvailableDate?: string;
  // Guards the 14-20 day reminder email from resending on every sweep - set when sent,
  // cleared whenever lastConfirmedAvailableDate is refreshed via confirm-available.
  staleReminderSentDate?: string;
  // Set only when the staleness sweep auto-pauses a listing at 30+ days unconfirmed -
  // records the listingStatus it held immediately before, so confirm-available can restore
  // it exactly rather than guessing a default. Cleared once restored.
  staleAutoPausedFromStatus?: ListingStatus;
  priceHistory: PriceHistoryItem[];
  // Extended Professional Specifications & Qatar Localization
  referenceNumber?: string;
  subtype?: string;
  deposit?: number;
  commissions?: number;
  kahramaa?: boolean; // electricity/water inclusion
  internet?: boolean;
  cooling?: boolean; // cooling included
  cheques?: number;
  contractLength?: string;
  builtUpArea?: number;
  grossArea?: number;
  netArea?: number;
  plotArea?: number;
  floorNumber?: number;
  unitNumber?: string;
  buildingName?: string;
  buildingNumber?: string;
  viewType?: string; // Sea, City, Marina, Lagoon, Street, Garden, Golf, Skyline
  serviceCharges?: number;
  villaType?: string; // standalone, compound, semi-detached
  majlis?: boolean;
  backyard?: boolean;
  privatePool?: boolean;
  outdoorKitchen?: boolean;
  maidRoom?: boolean;
  driverRoom?: boolean;
  laundryRoom?: boolean;
  centralAc?: boolean;
  districtCooling?: boolean;
  smartHome?: boolean;
  appliancesIncluded?: boolean;
  elevator?: boolean;
  concierge?: boolean;
  commercialUsage?: string;
  officeGrade?: string; // Grade A, B, C
  fittedStatus?: string; // Fitted, Shell & Core
  loadingBay?: boolean;
  coldStorage?: boolean;
  industrialPower?: string;
  commercialLicense?: string;
  suitability?: string;
  landZoning?: string;
  maxHeight?: string;
  floorAreaRatio?: number;
  roadAccess?: string;
  utilitiesConnected?: boolean;
  developer?: string;
  constructionStatus?: string;
  completionDate?: string;
  paymentPlan?: { reservation: number; installments: string; details: string };
  floorPlans?: string[];
  // Entered by the agent who lists the property (see src/lib/propertyNearby.ts); shown only when present.
  nearbyPlaces?: NearbyPlace[];
  savedCount?: number;
  reportCount?: number;
  imageCategories?: string[];
  // Qatar-specific specification fields
  completionYear?: number; // Year the building was/will be completed (off-plan vs ready)
  // Richer furnishing detail alongside the existing `furnished` YES/NO/PARTLY field
  // (kept for backward compatibility - forms should use furnishingStatus going forward).
  furnishingStatus?: "FULLY_FURNISHED" | "SEMI_FURNISHED" | "UNFURNISHED";
  metroStation?: string; // Nearest Doha Metro station
  metroWalkingMinutes?: number; // Approximate walking time to the metro station, in minutes
  utilitiesIncluded?: "YES" | "NO" | "PARTIAL";
  parkingType?: "COVERED" | "UNCOVERED" | "GARAGE" | "NONE";
  parkingSpaces?: number;
  tenureType?: "FREEHOLD" | "USUFRUCT" | "LOCAL_OWNERSHIP_ONLY";
  // FIX 1: last time the agent explicitly changed listingStatus (Active/Sold/Rented/
  // Unavailable/Draft) via PATCH /api/properties/:id/status, or the listing was created.
  statusChangedDate?: string;
  // FIX 3: after-the-fact admin moderation flag, distinct from suspending (which fully
  // unpublishes) - lets admin mark a live listing "under review" without hiding it.
  flaggedForReview?: boolean;
  flagReason?: string;
  flaggedDate?: string;
  // FIX 8: real view tracking. recentViewers is a short, continuously-pruned window (30 min)
  // used only for unique-view dedup - never grows unbounded.
  views?: number;
  uniqueViews?: number;
  viewsByDay?: Record<string, number>;
  /** visits that arrived through a link someone shared (the link carries ?sh=1), by day */
  shareVisitsByDay?: Record<string, number>;
  /** for a listing that came from a file or a feed: whether its photos are still being downloaded */
  importPhotos?: "PENDING" | "DONE" | "PARTIAL" | "FAILED";
  /** came in from a file or feed with something missing (size, bedrooms, a known area): stays a draft until the agent edits it */
  importIncomplete?: boolean;
  /** the same unit offered the other way (for sale and for rent): the id of the other listing, set on both. See src/lib/twinListing.ts */
  twinId?: string;
  recentViewers?: { fingerprint: string; ts: number }[];
  // ---------------------------------------------------------------------------
  // Partner Feed Import
  // ---------------------------------------------------------------------------
  // Set only when this listing originated from an automated FeedSource sync (see FeedSource
  // below) rather than being manually created through the listing wizard. sourceFeedId +
  // externalListingId together are the re-sync match key: the same feedUrl entry always
  // updates this same Property in place instead of creating a duplicate.
  sourceFeedId?: string;
  externalListingId?: string;
  isFeedImported?: boolean;
  // The raw external image URLs last seen from the partner's feed entry (before being
  // downloaded and watermarked into local /assets/uploads/ copies for `images` above) - kept
  // only so a re-sync can tell whether the partner actually changed their photos, and skip
  // re-downloading/re-watermarking identical images on every 6-hour sweep. Never shown to users.
  sourceFeedImageUrls?: string[];
}

// ---------------------------------------------------------------------------
// Listing Availability Refresh Cycle
// ---------------------------------------------------------------------------

// Days since lastConfirmedAvailableDate before a listing is due for a "please confirm"
// reminder email (14-20 days = reminder window; below this is considered fresh/normal).
export const AVAILABILITY_CONFIRM_DUE_DAYS = 14;
// Days since lastConfirmedAvailableDate at which a listing is marked "Availability
// Unconfirmed" publicly (badge + modest search ranking penalty). 21-29 days.
export const AVAILABILITY_UNCONFIRMED_DAYS = 21;
// Days since lastConfirmedAvailableDate at which a listing is automatically paused until
// the agent reconfirms it. 30+ days.
export const AVAILABILITY_AUTO_PAUSE_DAYS = 30;

// Whole days elapsed since a listing's availability was last confirmed. Falls back to
// undefined/missing dates as "0 days" (fresh) rather than throwing, since older records
// created before this feature existed may not have the field populated yet in every path.
// True when a listing's availability was reconfirmed recently enough to say so out loud.
// Requires an actual confirmation date: getAvailabilityStaleDays() treats a missing date as
// 0 days (fresh) so old records don't get flagged, but "never confirmed" is not the same
// claim as "confirmed this week" and must not borrow the positive badge.
export function isAvailabilityConfirmed(lastConfirmedAvailableDate?: string): boolean {
  if (!lastConfirmedAvailableDate) return false;
  if (isNaN(Date.parse(lastConfirmedAvailableDate))) return false;
  return getAvailabilityStaleDays(lastConfirmedAvailableDate) < AVAILABILITY_UNCONFIRMED_DAYS;
}

// Short day+month for the availability badge ("2 Nov" / "٢ نوفمبر"). Deliberately omits the
// year: the badge only ever renders inside the 21-day confirmation window.
export function formatConfirmedDate(dateIso: string | undefined, isRtl: boolean): string {
  if (!dateIso) return "";
  const d = new Date(dateIso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString(isRtl ? "ar" : "en-GB", { day: "numeric", month: "short" });
}

export function getAvailabilityStaleDays(lastConfirmedAvailableDate?: string): number {
  if (!lastConfirmedAvailableDate) return 0;
  const then = Date.parse(lastConfirmedAvailableDate);
  if (isNaN(then)) return 0;
  const diffMs = Date.now() - then;
  if (diffMs < 0) return 0;
  return Math.floor(diffMs / (24 * 60 * 60 * 1000));
}

// A representation request: an AGENT/AGENCY_ADMIN asking a platform-developer's Project owner
// to authorize them to attach Property listings to it. Only meaningful/actionable when the
// target Project has isPlatformDeveloper === true. Embedded directly on the Project's own JSON
// blob, mirroring how LeadNote[] is embedded on Lead and PriceHistoryItem[] on Property, rather
// than introducing a new top-level DatabaseState collection for what is a small related-record
// array.
export interface RepresentationRequest {
  id: string;
  requesterUserId: string;
  requesterOrgId?: string;
  requesterName: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedDate: string;
}

export interface Project {
  id: string;
  // Organization id this project is attributed to. Only meaningful as a real platform account
  // reference when isPlatformDeveloper === true - when false, this may be undefined (the
  // developer has no platform account at all; developerName is the only identity on file).
  developerId?: string;
  // Free-text display name of the developer - ALWAYS present, regardless of whether the
  // developer is a real platform account. For a platform DEVELOPER_ADMIN this defaults to
  // their Organization's real name at creation time; for an agent/agency entering a
  // real-world project on behalf of a developer with no platform account, this is whatever
  // name the submitting agent/agency typed in (full responsibility for accuracy sits with
  // them, same as any other listing field they publish).
  developerName: string;
  developerNameAr?: string;
  // True only when `developerId` actually resolves to a real DEVELOPER_ADMIN Organization on
  // the platform (set exclusively by the server, never trusted from client input) - gates the
  // authorizedAgentIds/authorizedOrgIds/representationRequests authorization flow below. False
  // means this project was entered by a representing agent/agency on behalf of an off-platform
  // developer, and any listing-creator role may freely attach Property listings to it.
  isPlatformDeveloper: boolean;
  // Whoever actually submitted this Project record - the developer themselves (isPlatformDeveloper
  // true) or the representing agent/agency (isPlatformDeveloper false). Always the authenticated
  // actor, never client-supplied. Drives the public "Represented by" badge and the ownership
  // check on editing the project itself.
  createdByUserId: string;
  createdByOrgId?: string;
  name: string;
  nameAr?: string;
  description: string;
  city: string;
  district: string;
  status: "PLANNING" | "UNDER_CONSTRUCTION" | "COMPLETED";
  deliveryDate?: string;
  images: string[];
  brochureUrl?: string;
  createdDate: string;
  // The platform-developer's approved list of agents/agencies allowed to attach Property
  // listings to this project. Only meaningful/enforced when isPlatformDeveloper === true.
  authorizedAgentIds?: string[];
  authorizedOrgIds?: string[];
  // Pending/resolved representation requests from agents/agencies wanting to market this
  // platform-developer's project. Only meaningful when isPlatformDeveloper === true.
  representationRequests?: RepresentationRequest[];
}

// Where a client the agent registered by hand came from.
export type LeadSource =
  | "WHATSAPP"
  | "PHONE_CALL"
  | "WALK_IN"
  | "REFERRAL"
  | "INSTAGRAM"
  | "FACEBOOK"
  | "OTHER_PORTAL"
  | "OTHER";

export interface Lead {
  id: string;
  propertyId?: string;
  projectId?: string;
  visitorName: string;
  visitorPhone: string;
  visitorWhatsapp?: string;
  visitorEmail?: string;
  preferredLanguage?: string;
  message: string;
  contactMethod: "WHATSAPP" | "CALL" | "INQUIRY";
  status: LeadStatus;
  agentId?: string;
  orgId?: string;
  createdDate: string;
  updatedDate: string;
  attribution?: {
    source?: string;
    campaign?: string;
    utmSource?: string;
    // The first page of the visit this inquiry came from (see src/lib/attribution.ts). Only set when the admin switched it on.
    touch?: import("./lib/attribution.js").Touch;
  };
  // FIX 2: timestamped notes an agent leaves on a lead, newest first.
  notes?: LeadNote[];
  // FIX 2: soft-close - preserves history, unlike a hard delete. Archived leads are hidden
  // from the default lead list with a toggle to reveal them.
  isArchived?: boolean;
  // In-app Lead Notification Center: whether the owning agent/org has actually opened this
  // lead yet (distinct from `status`, which tracks the sales pipeline stage, not whether
  // anyone has looked at it). Defaults to false at creation in POST /api/leads. Undefined
  // (leads created before this field existed) is treated as read, never as unread, so old
  // leads don't suddenly all show up as unread noise the first time this ships - see
  // GET /api/leads/unread-count.
  readByRecipient?: boolean;

  // --- Sales desk (CRM) ---------------------------------------------------------------------
  // When the agent plans to contact this client next (ISO timestamp). Drives the "Follow-ups"
  // list and the automatic reminder email; cleared by setting it to null.
  nextFollowUpDate?: string;
  // Automatic reminder bookkeeping, so the same lead is never nagged twice for the same reason:
  // when the last reminder email covered it, and how many "no activity" nudges were sent.
  lastReminderAt?: string;
  reminderCount?: number;
  // Why a lead was lost (free text, optional) - shown on the board and in reports.
  lostReason?: string;
  // A client the agent registered by hand (a call, a walk-in, a referral, a social media chat...),
  // as opposed to an inquiry that came through the platform. These are the agent's private
  // records: platform admins do not see them, they never count toward platform statistics,
  // ad performance or review eligibility, and the client is never emailed by the platform.
  addedManually?: boolean;
  source?: LeadSource;
  budget?: number; // QAR, what the client says they can spend
  interest?: string; // free text: what the client is looking for
  // Every pipeline move, oldest first - the lead's timeline.
  stageHistory?: LeadStageChange[];
}

export interface LeadStageChange {
  status: LeadStatus;
  date: string;
  byName: string;
}

export interface LeadNote {
  id: string;
  text: string;
  authorId: string;
  authorName: string;
  createdDate: string;
}

export interface ViewingRequest {
  id: string;
  leadId: string;
  propertyId: string;
  agentId: string;
  preferredDate: string;
  preferredTimeSlot: string;
  status: "REQUESTED" | "CONFIRMED" | "RESCHEDULED" | "COMPLETED" | "CANCELLED";
  notes?: string;
  createdDate: string;
  // Set when the AGENT put the viewing in their calendar (as opposed to the visitor asking).
  scheduledByAgent?: boolean;
  // The day-before reminder emails (to the agent and the client) go out once per date/time:
  // this holds the "preferredDate|preferredTimeSlot" they were sent for, so rescheduling re-arms it.
  reminderSentFor?: string;
}

// A closed transaction in the agent's own books, with the commission they earn on it.
// This is the AGENT's bookkeeping - Nerou Finder is a discovery platform and neither brokers
// deals nor collects commissions (see the AI disclaimers), so nothing here is platform revenue.
export type DealType = "SALE" | "RENT";
export type DealStatus = "CLOSED" | "CANCELLED";
export type CommissionStatus = "EXPECTED" | "RECEIVED";
export interface Deal {
  id: string;
  agentId: string; // who earned it
  orgId?: string;
  leadId?: string;
  propertyId?: string;
  propertyTitle: string; // snapshot, so the record survives the listing being edited or removed
  clientName: string;
  dealType: DealType;
  dealValue: number; // sale price, or total rent for the contract
  currency: string;
  commissionRate?: number; // percent, e.g. 2 for 2%
  commissionAmount: number; // what the agent earns (derived from rate when not entered directly)
  commissionStatus: CommissionStatus;
  commissionReceivedDate?: string;
  status: DealStatus;
  closedDate: string; // ISO date of the closing
  notes?: string;
  createdDate: string;
  updatedDate: string;
  // Rentals only: when the contract ends. Drives the automatic renewal reminders (90/60/30 days
  // before) - a renewal is a new commission with no marketing cost.
  contractEndDate?: string; // YYYY-MM-DD
  renewalStatus?: RenewalStatus; // PENDING until the agent says what happened
  renewalRemindersSent?: number[]; // which of 90/60/30 have already been emailed
  renewsDealId?: string; // set on the NEW deal that renews an earlier one
}

export type RenewalStatus = "PENDING" | "RENEWED" | "NOT_RENEWING";

// A to-do the agent scheduled for themselves (call the owner, collect a cheque, shoot a listing...)
// with a date and time, reminded by email, optionally tied to a client or a deal.
export type TaskStatus = "OPEN" | "DONE";
export interface Task {
  id: string;
  agentId: string;
  orgId?: string;
  title: string;
  notes?: string;
  dueAt: string; // ISO timestamp (the agent picks a Qatar date and time)
  // "Remind me later": the reminder is moved to this moment instead (the due date stays as set).
  snoozedUntil?: string;
  leadId?: string;
  dealId?: string;
  status: TaskStatus;
  doneAt?: string;
  // Reminder bookkeeping: when the last reminder email covered it and how many were sent.
  lastReminderAt?: string;
  reminderCount?: number;
  createdDate: string;
  updatedDate: string;
}

export interface SupportReport {
  id: string;
  propertyId?: string;
  userId?: string;
  reporterEmail: string;
  reporterName: string;
  reason: "fake_listing" | "incorrect_price" | "unavailable" | "scam" | "misleading" | "other";
  details: string;
  status: "OPEN" | "INVESTIGATING" | "RESOLVED" | "DISMISSED";
  createdDate: string;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  priceMonthly: number;
  priceYearly: number;
  // These four limits are informational only - shown to admins/users as the plan's advertised
  // capacity, but nothing in server.ts actually enforces a hard cap against any of them. -1 is
  // the "unlimited" sentinel (see plan-trial in server-db.ts's DEFAULT_SUB_PLANS) - every place
  // that displays one of these renders -1 as "Unlimited" rather than the raw number.
  propertyLimit: number;
  agentLimit: number;
  aiLimit: number; // search / descriptions count per month
  analyticsAccess: boolean;
  featuredListingsLimit: number;
}

export interface AdCampaign {
  id: string;
  orgId: string;
  propertyId?: string;
  projectId?: string;
  type: "FEATURED_LISTING" | "SPONSORED_SEARCH" | "BANNER_AD";
  budget: number;
  startDate: string;
  endDate: string;
  status: "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "PAUSED" | "COMPLETED";
  metrics: {
    impressions: number;
    clicks: number;
    saves: number;
    leads: number;
    spend: number;
  };
  createdDate: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  targetId: string;
  targetType: string;
  metadata?: any;
  timestamp: string;
}

export interface SystemHealthStatus {
  api: "OPERATIONAL" | "DEGRADED" | "ERROR";
  database: "OPERATIONAL" | "DEGRADED" | "ERROR";
  ai: "OPERATIONAL" | "DEGRADED" | "ERROR";
  payment: "OPERATIONAL" | "DEGRADED" | "ERROR";
  whatsapp: "OPERATIONAL" | "DEGRADED" | "ERROR";
  lastCheck: string;
}

export interface LegalDocument {
  id: string;
  slug: string;
  title: string;
  titleAr: string;
  content: string;
  contentAr: string;
  version: string;
  effectiveDate: string;
  lastUpdated: string;
  status: "DRAFT" | "PUBLISHED" | "SCHEDULED" | "ARCHIVED";
  author: string;
  legalReviewStatus: "PENDING" | "APPROVED" | "REVISION_REQUIRED";
}

export interface HelpArticle {
  id: string;
  category: "VISITORS" | "AGENTS" | "AGENCIES" | "DEVELOPERS" | "SUBSCRIPTIONS" | "SECURITY";
  title: string;
  titleAr: string;
  content: string;
  contentAr: string;
  isPublished: boolean;
  viewCount: number;
}

export interface SupportTicket {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  category: "TECHNICAL" | "BILLING" | "VERIFICATION" | "REPORT_ABUSE" | "OTHER";
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  subject: string;
  description: string;
  status: "OPEN" | "IN_PROGRESS" | "WAITING_FOR_USER" | "RESOLVED" | "CLOSED";
  createdDate: string;
  replies: {
    id: string;
    senderId: string;
    senderName: string;
    senderRole: string;
    message: string;
    createdDate: string;
  }[];
}

export interface JobListing {
  id: string;
  title: string;
  titleAr: string;
  department: string;
  departmentAr: string;
  location: string;
  locationAr: string;
  type: string;
  typeAr: string;
  description: string;
  descriptionAr: string;
  requirements: string[];
  requirementsAr: string[];
}

export interface PressRelease {
  id: string;
  title: string;
  titleAr: string;
  date: string;
  summary: string;
  summaryAr: string;
  content: string;
  contentAr: string;
}

export interface PartnershipRequest {
  id: string;
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  type: "DEVELOPER" | "AGENCY" | "TECHNOLOGY" | "MEDIA" | "OTHER";
  message: string;
  status: "NEW" | "UNDER_REVIEW" | "APPROVED" | "REJECTED";
  createdDate: string;
}

export interface Review {
  id: string;
  reviewerId: string;
  targetType: "AGENT" | "AGENCY";
  targetId: string;
  rating: number;
  comment: string;
  createdDate: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  // FIX 10: public reply from the reviewed agent/agency, shown below the original review.
  reply?: { text: string; createdDate: string };
  // FIX 10: number of times visitors have reported this review as abusive/policy-violating.
  reportCount?: number;
}

export interface Invitation {
  id: string;
  email: string;
  orgId: string;
  invitedRole: UserRole;
  token: string;
  status: "PENDING" | "ACCEPTED" | "EXPIRED";
  createdDate: string;
  expiresDate: string;
}

// ---------------------------------------------------------------------------
// Partner Feed Import
// ---------------------------------------------------------------------------
// A recurring bulk-listing import configured by a platform admin on behalf of one already-
// consenting, already-onboarded Organization (see PARTNER_FEED_FORMAT.md at the repo root
// for the exact JSON shape feedUrl must return). Never created automatically and never
// pointed at a third-party platform the org hasn't agreed to share data with - see the
// business context on the syncFeedSource() implementation in server.ts.
export interface FeedSource {
  id: string;
  orgId: string; // the consenting AGENCY/DEVELOPER Organization this feed belongs to
  name: string; // display label, e.g. "Al Fardan Properties - Live Feed"
  feedUrl: string; // the org's own hosted JSON feed URL
  status: "ACTIVE" | "PAUSED" | "ERROR";
  createdByUserId: string; // platform admin who set it up
  createdDate: string;
  lastSyncDate?: string;
  lastSyncStats?: { imported: number; updated: number; skipped: number; errors: number };
  lastError?: string;
}

// In-app notification: persisted so a user has a real history to browse, and pushed live over
// the WebSocket connection in server.ts's `notifyUser()` when the recipient is online - a
// disconnected/offline user simply sees it the next time GET /api/notifications loads. `link`
// is a client-side route/tab hint (e.g. a lead id, a property id) the frontend already knows
// how to resolve per notification `type`, kept generic here rather than a full URL.
export interface Notification {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  link?: string;
  read: boolean;
  createdDate: string;
}

export interface JobApplication {
  id: string;
  jobId: string;
  applicantName: string;
  applicantEmail: string;
  applicantPhone: string;
  cvUrl?: string;
  coverLetter?: string;
  status: "PENDING" | "REVIEWED" | "ACCEPTED" | "REJECTED";
  createdDate: string;
}

// ---------------------------------------------------------------------------
// Document Verification System
// ---------------------------------------------------------------------------

export enum DocumentType {
  QID_FRONT = "QID_FRONT",
  QID_BACK = "QID_BACK",
  PASSPORT = "PASSPORT",
  AGENCY_AUTHORIZATION_LETTER = "AGENCY_AUTHORIZATION_LETTER",
  COMMERCIAL_REGISTRATION = "COMMERCIAL_REGISTRATION",
  TRADE_LICENSE = "TRADE_LICENSE",
  BROKERAGE_PERMIT = "BROKERAGE_PERMIT",
  SIGNATORY_ID = "SIGNATORY_ID",
  MUNICIPALITY_PROJECT_PERMIT = "MUNICIPALITY_PROJECT_PERMIT",
  LAND_OR_MASTER_DEVELOPER_AUTHORIZATION = "LAND_OR_MASTER_DEVELOPER_AUTHORIZATION",
  ESCROW_CONFIRMATION = "ESCROW_CONFIRMATION"
}

export enum DocumentStatus {
  PENDING = "PENDING",
  APPROVED = "APPROVED",
  REJECTED = "REJECTED",
  EXPIRED = "EXPIRED"
}

// The verification "context" an applicant belongs to - drives which document
// checklist applies. AGENT documents are owned by a User; AGENCY/DEVELOPER
// documents are owned by an Organization.
export type VerificationContext = "AGENT" | "AGENCY" | "DEVELOPER";

export interface VerificationDocument {
  id: string;
  context: VerificationContext;
  userId?: string; // set when context === "AGENT"
  orgId?: string; // set when context === "AGENCY" | "DEVELOPER"
  documentType: DocumentType;
  fileUrl: string;
  status: DocumentStatus;
  rejectionReason?: string;
  expiryDate?: string;
  submittedDate: string;
  reviewedDate?: string;
  reviewedBy?: string;
  reminder30SentDate?: string;
  reminder7SentDate?: string;
  // Proof the submitter ticked the accuracy declaration (DOCUMENT_DECLARATION below) when they
  // uploaded this exact file - kept on the document itself so a later dispute over a forged or
  // outdated paper can show who attested, when, and against which wording.
  declarationAcceptedAt?: string;
  declarationVersion?: string;
  declarationAcceptedBy?: string;
}

// The accuracy declaration every verification-document upload must be accompanied by. Lives
// here (not in the component) so the server can reject an upload made against a stale wording
// and so the exact text a user agreed to can always be recovered from `version`. Bump `version`
// whenever the wording changes - old documents keep the version they were attested under.
export const DOCUMENT_DECLARATION = {
  version: "2026-11-v1",
  titleEn: "Declaration of accuracy",
  titleAr: "إقرار بصحة المعلومات والمستندات",
  checkboxEn: "I have read and agree to the declaration above.",
  checkboxAr: "لقد قرأتُ الإقرار أعلاه وأوافق عليه.",
  en: [
    "I declare that every document I upload is authentic, complete, a true copy of the original, and currently valid, and that all information in it is accurate.",
    "I am the rightful holder of these documents, or I am duly authorised to submit them on behalf of the person or company they belong to.",
    "I accept full legal responsibility for any false, forged, misleading or expired information, and I understand that Nerou Finder may verify these documents with the competent authorities, reject the application, suspend or terminate the account, and report any violation as the law requires, without liability to the platform.",
    "I consent to my documents being processed for verification purposes only, in accordance with the Privacy Policy and Qatar Law No. 13 of 2016 on Personal Data Privacy Protection."
  ],
  ar: [
    "أقرّ بأن جميع المستندات التي أرفعها أصلية وكاملة وصورة طبق الأصل من النسخة الأصلية وسارية المفعول، وأن جميع البيانات الواردة فيها صحيحة.",
    "وأقرّ بأنني الحائز الشرعي لهذه المستندات، أو أنني مفوَّض نظاماً بتقديمها نيابةً عن الشخص أو الشركة صاحبة الشأن.",
    "وأتحمّل المسؤولية القانونية الكاملة عن أي معلومات غير صحيحة أو مزوّرة أو مضلِّلة أو منتهية الصلاحية، وأدرك أن لمنصة نيرو فايندر الحق في التحقق من هذه المستندات لدى الجهات المختصة، ورفض الطلب، وتعليق الحساب أو إنهائه، والإبلاغ عن أي مخالفة وفق ما يقتضيه القانون، دون أي مسؤولية على المنصة.",
    "وأوافق على معالجة مستنداتي لأغراض التحقق فقط، وفقاً لسياسة الخصوصية والقانون القطري رقم (13) لسنة 2016 بشأن حماية خصوصية البيانات الشخصية."
  ]
} as const;

// Required document checklist per verification context. AGENT's PASSPORT
// requirement is conditional on User.isExpat and is handled separately by
// getRequiredDocumentTypes() below rather than being listed unconditionally here.
export const REQUIRED_DOCUMENTS_BY_CONTEXT: Record<VerificationContext, DocumentType[]> = {
  AGENT: [DocumentType.QID_FRONT, DocumentType.QID_BACK, DocumentType.AGENCY_AUTHORIZATION_LETTER],
  AGENCY: [
    DocumentType.COMMERCIAL_REGISTRATION,
    DocumentType.TRADE_LICENSE,
    DocumentType.BROKERAGE_PERMIT,
    DocumentType.SIGNATORY_ID
  ],
  DEVELOPER: [
    DocumentType.COMMERCIAL_REGISTRATION,
    DocumentType.MUNICIPALITY_PROJECT_PERMIT,
    DocumentType.LAND_OR_MASTER_DEVELOPER_AUTHORIZATION,
    DocumentType.ESCROW_CONFIRMATION
  ]
};

export function getRequiredDocumentTypes(context: VerificationContext, isExpat?: boolean): DocumentType[] {
  const base = REQUIRED_DOCUMENTS_BY_CONTEXT[context];
  if (context === "AGENT" && isExpat) {
    return [...base, DocumentType.PASSPORT];
  }
  return base;
}

// ---------------------------------------------------------------------------
// Self-Service Ad Boosts & Billing Ledger
// ---------------------------------------------------------------------------

export type AdChargeType = "BUMP" | "FEATURED";

export interface AdCharge {
  id: string;
  orgId: string;
  propertyId: string;
  type: AdChargeType;
  amount: number;
  createdDate: string;
  billingPeriod: string; // "YYYY-MM"
  settled: boolean;
  settledDate?: string;
  settledBy?: string;
}

export const AD_CHARGE_PRICES: Record<AdChargeType, number> = {
  BUMP: 49,
  FEATURED: 299
};

// Monthly self-service boost cap per subscription plan id. Adjustable by PLATFORM_ADMIN
// via PlatformConfig.adBoostCaps (falls back to this default when unset).
export const DEFAULT_MONTHLY_BOOST_CAPS: Record<string, number> = {
  "plan-basic": 3,
  "plan-premium": 15,
  "plan-developer": 25
};

export const DEFAULT_BOOST_CAP_FALLBACK = 3;

// Doha Metro stations (Red, Green and Gold lines) - used to populate the
// metroStation dropdown on the listing form. Free text is still accepted server-side,
// this is just a convenience list of real station names.
export const DOHA_METRO_STATIONS: string[] = [
  // Red Line
  "Lusail", "Lusail QNCC", "Legtaifiya", "Msheireb", "Al Sadd",
  "Al Bidda", "Corniche", "Union", "Al Mansoura", "Souq Waqif",
  "National Museum of Qatar", "Sports City", "Katara", "Ras Bu Aboud",
  "Free Zone", "Ras Bu Fantas", "Al Wakrah", "Al Wukair", "Mesaieed",
  // Green Line
  "Al Riffa", "Bin Mahmoud", "Dafna", "Umm Ghuwailina", "Hamad Hospital",
  "Al Aziziyah", "Al Waab", "Al Gharrafa", "Al Markhiya",
  "Qatar National Library", "Qatar University", "Al Messila",
  // Gold Line
  "Rawdat Al Khail", "Al Matar Al Qadeem (Old Airport)", "Bani Hajer",
  "Salwa Road", "Ezdan Oasis", "Al Shaqab", "Al Wajba",
  "Hamad International Airport"
];


// ---------------------------------------------------------------------------------------------
// Platform sales pipeline (admin only): the people and companies the Nerou team is trying to sign
// up as subscribers. Separate from the agents' own Sales Desk - these are PROSPECTS for the
// platform, not clients of an agent.
// ---------------------------------------------------------------------------------------------

export type ProspectStage = "NEW" | "CONTACTED" | "DEMO" | "TRIAL" | "NEGOTIATION" | "WON" | "LOST";
export type ProspectKind = "AGENT" | "AGENCY" | "DEVELOPER" | "OTHER";
export type ProspectSource = "REFERRAL" | "WEBSITE" | "WHATSAPP" | "PHONE" | "EVENT" | "SOCIAL" | "COLD_OUTREACH" | "SIGNUP" | "OTHER";
export type ProspectActivityType = "created" | "note" | "call" | "whatsapp" | "email" | "meeting" | "stage" | "followup" | "edit";

export interface ProspectActivity {
  id: string;
  at: string; // ISO
  by: string; // admin's name
  type: ProspectActivityType;
  text: string;
}

export interface Prospect {
  id: string;
  name: string;
  company?: string;
  kind: ProspectKind;
  email?: string;
  phone?: string;
  whatsapp?: string;
  source: ProspectSource;
  stage: ProspectStage;
  ownerId: string; // the admin responsible - gets the reminder emails
  interestedPlanId?: string;
  expectedMonthly?: number; // QAR per month this prospect would pay
  nextFollowUp?: string; // YYYY-MM-DD (Qatar)
  followUpNote?: string;
  notes?: string;
  lostReason?: string;
  activity: ProspectActivity[];
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  lastContactAt?: string;
  wonAt?: string;
  lastReminderAt?: string;
  reminderCount?: number; // stale-prospect nudges sent since the last activity
  contracts?: ProspectContract[]; // signed agreements on file (the files themselves are private, admin-only)
}

// A signed agreement attached to a prospect who subscribed. The scan/PDF sits in private storage; `fileRef` is the
// opaque reference to it and is never sent to the browser (the file is opened through an admin-only download route).
export type ContractKind = "SUBSCRIPTION" | "RENEWAL" | "ADDENDUM" | "OTHER";
export interface ProspectContract {
  id: string;
  title: string;
  kind: ContractKind;
  planId?: string;
  signedDate?: string; // YYYY-MM-DD
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  monthlyValue?: number; // QAR per month
  notes?: string;
  fileRef?: string; // server-side only
  fileName: string;
  mimeType: string;
  size: number;
  uploadedBy: string;
  uploadedAt: string;
}

// ---------------------------------------------------------------------------------------------
// Subscribers showcase: the real-estate companies that subscribed to the platform, shown to visitors
// to build trust. Curated by a platform admin (each entry is added with the company's agreement) -
// a card with the company's logo, a group photo taken with them, and a short description.
// ---------------------------------------------------------------------------------------------
export type ShowcaseKind = "AGENCY" | "BROKERAGE" | "DEVELOPER" | "OTHER";

export interface ShowcaseEntry {
  id: string;
  name: string;
  nameAr?: string;
  kind: ShowcaseKind;
  description: string;
  descriptionAr?: string;
  logoUrl?: string;
  photoUrl?: string; // the group photo with the company
  website?: string;
  orgId?: string; // the company's account on the platform: adds a verified badge, its listing count and a profile link
  since?: string; // YYYY-MM the company subscribed
  published: boolean;
  sortOrder: number; // smaller shows first
  createdAt: string;
  updatedAt: string;
}
