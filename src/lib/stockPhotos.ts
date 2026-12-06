// Sign-up used to give every new account a ready-made stock picture (a man in a suit for an admin, a building for a company). Those are
// placeholders, not anyone's real photo: they must never be shown as a person's or a company's picture. Accounts created before the
// fix still carry them in the database, so they are recognised here instead of being rewritten.
const STOCK_PHOTO_IDS = [
  "1560250097-0b93528c311a", // placeholder person (agent)
  "1472099645785-5658abf4ff4e", // placeholder person (admin)
  "1560518883-ce09059eeffa", // placeholder agency building
  "1486406146926-c627a92ad1ab" // placeholder developer building
];

export const isStockPhoto = (url?: string | null): boolean => !!url && STOCK_PHOTO_IDS.some(id => url.includes(`photo-${id}`));

/** The picture if it is a real one, otherwise an empty string (callers then show initials or the other picture). */
export const realPhoto = (url?: string | null): string => (url && !isStockPhoto(url) ? url : "");

/** Who stands for a listing: a company admin posts for the company, so the company logo comes first; an agent shows their own face. */
export function listingFace(opts: { isAgent: boolean; avatarUrl?: string | null; logoUrl?: string | null }): string | null {
  const own = realPhoto(opts.avatarUrl);
  const logo = realPhoto(opts.logoUrl);
  return (opts.isAgent ? own || logo : logo || own) || null;
}
