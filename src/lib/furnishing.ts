// A listing says how furnished it is in two fields: the older `furnished` (YES / PARTLY / NO, which the search filter and the details
// card read) and `furnishingStatus` (FULLY_FURNISHED / SEMI_FURNISHED / UNFURNISHED, which the listing form writes). When only the
// second was filled in, the first stayed at its default "NO", so a fully furnished listing showed "Unfurnished" in its details and
// was missed by the furnished filter. They are now always kept in step. `furnishingStatus` wins when both are given. Pure functions.

export type Furnished = "YES" | "PARTLY" | "NO";
export type FurnishingStatus = "FULLY_FURNISHED" | "SEMI_FURNISHED" | "UNFURNISHED";

const TO_FURNISHED: Record<FurnishingStatus, Furnished> = { FULLY_FURNISHED: "YES", SEMI_FURNISHED: "PARTLY", UNFURNISHED: "NO" };
const TO_STATUS: Record<Furnished, FurnishingStatus> = { YES: "FULLY_FURNISHED", PARTLY: "SEMI_FURNISHED", NO: "UNFURNISHED" };

const isStatus = (v: unknown): v is FurnishingStatus => typeof v === "string" && v in TO_FURNISHED;
const isFurnished = (v: unknown): v is Furnished => typeof v === "string" && v in TO_STATUS;

export function furnishedFromStatus(status: unknown): Furnished | undefined {
  return isStatus(status) ? TO_FURNISHED[status] : undefined;
}

/** Whether either field holds a value we understand. */
export const knowsFurnishing = (o: { furnished?: unknown; furnishingStatus?: unknown }): boolean => isStatus(o.furnishingStatus) || isFurnished(o.furnished);

/** Both fields, agreeing. Nothing known gives the old default: unfurnished, with no status. */
export function syncFurnishing(o: { furnished?: unknown; furnishingStatus?: unknown }): { furnished: Furnished; furnishingStatus: FurnishingStatus | undefined } {
  if (isStatus(o.furnishingStatus)) return { furnished: TO_FURNISHED[o.furnishingStatus], furnishingStatus: o.furnishingStatus };
  if (isFurnished(o.furnished)) return { furnished: o.furnished, furnishingStatus: TO_STATUS[o.furnished] };
  return { furnished: "NO", furnishingStatus: undefined };
}

/** What a listing is, whichever field was filled in. */
export const furnishedOf = (p: { furnished?: unknown; furnishingStatus?: unknown }): Furnished => syncFurnishing(p).furnished;

/** Puts right every listing whose two fields disagree (the status is the one to trust). Returns how many were changed. */
export function repairFurnishing(properties: { furnished?: unknown; furnishingStatus?: unknown }[]): number {
  let changed = 0;
  for (const p of properties) {
    const fixed = furnishedFromStatus(p.furnishingStatus);
    if (fixed && p.furnished !== fixed) { (p as { furnished: Furnished }).furnished = fixed; changed++; }
  }
  return changed;
}
