// Places that people (agents, mostly) write in more than one way: misspelt, shortened, or in Arabic. Each used to make its own
// search page and price report, splitting one area's listings between several weak pages - and an area typed in Arabic had no
// page at all, because an address cannot be built from Arabic letters. Every spelling listed here is the same one place.
// Only add a spelling when it certainly means that place: a wrong merge puts homes on the wrong area's page.

export interface KnownArea {
  /** the one address of this area */
  slug: string;
  en: string;
  ar: string;
  /** other ways it is written, English or Arabic */
  also: string[];
}

export const KNOWN_AREAS: KnownArea[] = [
  { slug: "al-waab", en: "Al Waab", ar: "الوعب", also: ["Alwaab", "الوعب"] },
  { slug: "birkat-al-awamer", en: "Birkat Al Awamer", ar: "بركة العوامر", also: ["Birkat Al Wamer", "Birkat Al Awamir", "Birkat Alawamer", "بركة العوامر"] },
  { slug: "fox-hills-lusail", en: "Fox Hills, Lusail", ar: "فوكس هيلز، لوسيل", also: ["Fox Hills", "Foxhills", "Fox Hills Lusail", "Lusail Fox Hills", "فوكس هيلز"] },
  { slug: "al-duhail", en: "Al Duhail", ar: "الدحيل", also: ["Duhail", "الدحيل"] },
  { slug: "umm-qarn", en: "Umm Qarn", ar: "أم قرن", also: ["Umm Garn", "Um Garn", "أم قرن"] },
  { slug: "the-pearl-qatar", en: "The Pearl-Qatar", ar: "اللؤلؤة", also: ["The Pearl", "Pearl Qatar", "اللؤلؤة", "اللؤلؤة قطر"] },
  { slug: "al-gharrafa", en: "Al Gharrafa", ar: "الغرافة", also: ["Gharrafa", "Al Gharafa", "الغرافة"] },
  { slug: "izghawa", en: "Izghawa", ar: "إزغوى", also: ["Izghawah", "ازغوى", "ازغوى الغرافة"] },
  { slug: "al-sakhama", en: "Al Sakhama", ar: "الصخامة", also: ["Al Sakhamah", "الصخامة"] },
  { slug: "al-aziziya", en: "Al Aziziya", ar: "العزيزية", also: ["Al Aziziyah", "Aziziya", "العزيزية"] },
  { slug: "umm-al-amad", en: "Umm Al Amad", ar: "أم العمد", also: ["Um Al Amad", "أم العمد"] },
  { slug: "muaither-south", en: "Muaither South", ar: "معيذر الجنوبي", also: ["South Muaither", "معيذر الجنوبي"] },
  { slug: "al-mansoura", en: "Al Mansoura", ar: "المنصورة", also: ["Mansoura", "المنصورة"] },
  { slug: "al-kharaitiyat", en: "Al Kharaitiyat", ar: "الخريطيات", also: ["Kharaitiyat", "الخريطيات"] },
  { slug: "al-sadd", en: "Al Sadd", ar: "السد", also: ["السد"] },
  { slug: "al-mamoura", en: "Al Mamoura", ar: "المعمورة", also: ["Al Maamoura", "المعمورة"] },
  { slug: "bin-mahmoud", en: "Bin Mahmoud", ar: "بن محمود", also: ["Fereej Bin Mahmoud", "بن محمود", "فريج بن محمود"] },
  { slug: "old-airport", en: "Old Airport", ar: "المطار القديم", also: ["المطار القديم"] },
  { slug: "al-nasr", en: "Al Nasr", ar: "النصر", also: ["النصر"] }
];

/** One spelling reduced to what matters: case, spacing, dashes, Arabic diacritics and the forms of alef, ya and ta marbuta. */
export function areaKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[ً-ْٰـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^a-z0-9ء-ي]+/g, " ")
    .trim();
}

const BY_KEY: Map<string, KnownArea> = new Map(
  KNOWN_AREAS.flatMap(a => [a.slug, a.en, a.ar, ...a.also].map(n => [areaKey(n), a] as [string, KnownArea]))
);

export const findKnownArea = (name: string): KnownArea | undefined => BY_KEY.get(areaKey(name));

/** "FOX  HILLS" -> "Fox Hills". A name typed with any small letters is left as it was written (spaces tidied). */
export function tidyAreaName(name: string): string {
  const s = name.replace(/\s+/g, " ").trim();
  if (!/[A-Z]/.test(s) || /[a-z]/.test(s)) return s;
  return s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, gap: string, c: string) => gap + c.toUpperCase());
}
