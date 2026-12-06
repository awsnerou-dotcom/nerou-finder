import { describe, it, expect } from "vitest";
import { isStockPhoto, listingFace, realPhoto } from "../../src/lib/stockPhotos.js";

const STOCK_ADMIN = "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=200&h=200&q=80";
const STOCK_AGENT = "https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=200&h=200&q=80";
const STOCK_BUILDING = "https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=200&h=200&q=80";
const LOGO = "/uploads/company-logo.png";
const FACE = "/uploads/admin-face.jpg";

describe("stand-in pictures are never shown as a real photo", () => {
  it("recognises the pictures sign-up used to hand out", () => {
    for (const u of [STOCK_ADMIN, STOCK_AGENT, STOCK_BUILDING]) { expect(isStockPhoto(u)).toBe(true); expect(realPhoto(u)).toBe(""); }
  });
  it("keeps a real upload and treats nothing as nothing", () => {
    expect(realPhoto(LOGO)).toBe(LOGO);
    expect(realPhoto("https://images.unsplash.com/photo-9999999999-abc")).toContain("9999999999");
    for (const none of [undefined, null, ""]) expect(realPhoto(none)).toBe("");
  });
});

describe("the face on a listing", () => {
  it("a company admin's listing shows the company logo, not the admin's stand-in picture (the reported bug)", () => {
    expect(listingFace({ isAgent: false, avatarUrl: STOCK_ADMIN, logoUrl: LOGO })).toBe(LOGO);
  });
  it("a company admin who set only their own photo still shows it; a company with neither shows nothing", () => {
    expect(listingFace({ isAgent: false, avatarUrl: FACE, logoUrl: STOCK_BUILDING })).toBe(FACE);
    expect(listingFace({ isAgent: false, avatarUrl: STOCK_ADMIN, logoUrl: STOCK_BUILDING })).toBeNull();
  });
  it("an agent shows their own face first, then the company logo", () => {
    expect(listingFace({ isAgent: true, avatarUrl: FACE, logoUrl: LOGO })).toBe(FACE);
    expect(listingFace({ isAgent: true, avatarUrl: STOCK_AGENT, logoUrl: LOGO })).toBe(LOGO);
    expect(listingFace({ isAgent: true })).toBeNull();
  });
});
