import { describe, it, expect } from "vitest";
import { furnishedOf, furnishedFromStatus, knowsFurnishing, repairFurnishing, syncFurnishing } from "../../src/lib/furnishing.js";

describe("how furnished a listing is, in either field", () => {
  it("follows the status the listing form writes", () => {
    expect(syncFurnishing({ furnishingStatus: "FULLY_FURNISHED" })).toEqual({ furnished: "YES", furnishingStatus: "FULLY_FURNISHED" });
    expect(syncFurnishing({ furnishingStatus: "SEMI_FURNISHED" })).toEqual({ furnished: "PARTLY", furnishingStatus: "SEMI_FURNISHED" });
    expect(syncFurnishing({ furnishingStatus: "UNFURNISHED" })).toEqual({ furnished: "NO", furnishingStatus: "UNFURNISHED" });
  });
  it("trusts the status when the two disagree, as the form's listings did (status full, old field left at NO)", () => {
    expect(syncFurnishing({ furnished: "NO", furnishingStatus: "FULLY_FURNISHED" }).furnished).toBe("YES");
    expect(furnishedOf({ furnished: "NO", furnishingStatus: "FULLY_FURNISHED" })).toBe("YES");
  });
  it("fills in the status from the old field, and falls back to unfurnished with nothing", () => {
    expect(syncFurnishing({ furnished: "PARTLY" })).toEqual({ furnished: "PARTLY", furnishingStatus: "SEMI_FURNISHED" });
    expect(syncFurnishing({})).toEqual({ furnished: "NO", furnishingStatus: undefined });
    expect(syncFurnishing({ furnished: "maybe", furnishingStatus: "" })).toEqual({ furnished: "NO", furnishingStatus: undefined });
    expect(knowsFurnishing({ furnishingStatus: "" })).toBe(false);
    expect(knowsFurnishing({ furnished: "YES" })).toBe(true);
    expect(furnishedFromStatus(undefined)).toBeUndefined();
  });
  it("puts right the listings that already disagree, and touches nothing else", () => {
    const list = [{ furnished: "NO", furnishingStatus: "FULLY_FURNISHED" }, { furnished: "YES", furnishingStatus: "FULLY_FURNISHED" }, { furnished: "YES" }, { furnished: "NO" }, {}];
    expect(repairFurnishing(list)).toBe(1);
    expect(list.map(p => p.furnished)).toEqual(["YES", "YES", "YES", "NO", undefined]);
    expect(repairFurnishing(list)).toBe(0);
  });
});
