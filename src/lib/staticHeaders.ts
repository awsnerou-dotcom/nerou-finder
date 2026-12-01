// What a browser may keep of each file the site serves from its build folder. The script and style files the build makes carry a hash in
// their name (a new version is a new name), so they are kept for a year. The files that keep their name from one version to the next (the
// service worker, the app manifest, the page itself) must be asked for again every time, or a phone keeps the old copy for a year and the
// site can never update it.

export function cacheControlFor(filePath: string): string | null {
  const name = filePath.replace(/\\/g, "/");
  if (/\.html$/.test(name)) return "no-cache, no-store, must-revalidate";
  if (/(^|\/)(sw\.js|manifest\.json|manifest\.webmanifest|robots\.txt|sitemap\.xml)$/.test(name)) return "no-cache";
  if (/\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.(js|css|woff2?|svg|png|jpe?g|webp|avif|gif|ico)$/.test(name)) return "public, max-age=31536000, immutable";
  return null; // anything else: the folder's default
}
