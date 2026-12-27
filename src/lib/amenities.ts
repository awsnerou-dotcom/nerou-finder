// The features an ad mentions (pool, gym, parking...), read from Arabic or English and shown in both. A listing stores the English
// name (search and the landing pages rely on it); the Arabic pages translate it for display. Nothing is guessed: "no pool" and
// "بدون مسبح" add nothing, and neither does a park or a gym that is only nearby. Pure, unit tested.

interface Amenity {
  /** what the listing stores */
  name: string;
  /** inside an English sentence */
  en: string;
  ar: string;
  /** Arabic wordings, written the way foldText leaves them (ه for ة, ا for أ, ي for ى) */
  arWords: string[];
  enPattern: string;
  /** other stored spellings that mean the same, for translating older listings */
  also?: string[];
}

const AMENITIES: Amenity[] = [
  { name: "Pool", en: "pool", ar: "مسبح", also: ["swimming pool", "private pool"], arWords: ["مسبح", "مسبحين", "مسابح", "حمام سباحه", "حمامات سباحه", "بركه سباحه"], enPattern: "\\b(?:swimming )?pools?\\b" },
  { name: "Gym", en: "gym", ar: "نادي رياضي", arWords: ["جيم", "نادي رياضي", "نادي صحي", "صاله رياضيه", "صاله رياضه", "صاله العاب رياضيه"], enPattern: "\\bgym(?:nasium)?\\b|\\bfitness\\b|\\bhealth club\\b" },
  { name: "Parking", en: "parking", ar: "موقف سيارات", arWords: ["موقف", "موقفين", "موقفان", "مواقف", "باركن", "باركنج", "باركينج", "كراج", "قراج", "جراج"], enPattern: "\\bparking\\b|\\bgarage\\b" },
  { name: "Garden", en: "garden", ar: "حديقة", arWords: ["حديقه", "جنينه"], enPattern: "\\bgarden\\b|\\bback ?yard\\b" },
  { name: "Balcony", en: "balcony", ar: "بلكونة", arWords: ["بلكونه", "بلكون", "بلكونتين", "بلكونات", "بالكونه", "شرفه", "شرفتين", "تراس"], enPattern: "\\bbalcon(?:y|ies)\\b|\\bterrace\\b" },
  { name: "Elevator", en: "elevator", ar: "مصعد", arWords: ["مصعد", "مصعدين", "مصاعد", "اصانسير", "اسانسير"], enPattern: "\\belevators?\\b|\\blifts?\\b" },
  { name: "Security", en: "security", ar: "حراسة أمنية", arWords: ["حراسه", "حارس", "امن وحراسه", "امن 24", "خدمه امن", "سكيورتي", "سيكيورتي"], enPattern: "(?<!\\bmonths? )(?<!\\bmonth's )\\bsecurity\\b(?!\\s+(?:deposit|cheque|check|money|amount|bond))" },
  { name: "Maids Room", en: "maid's room", ar: "غرفة خادمة", also: ["maid room"], arWords: ["غرفه خادمه", "غرفه للخادمه", "غرفه خدم", "غرفه للخدم", "غرفه شغاله", "غرفه عامله"], enPattern: "\\bmaid(?:'|’)?s?(?:'|’)? ?room\\b|\\+ ?maid\\b" },
  { name: "Sea View", en: "sea view", ar: "إطلالة بحرية", arWords: ["اطلاله بحريه", "اطلاله علي البحر", "مطل علي البحر", "مطله علي البحر", "تطل علي البحر", "يطل علي البحر"], enPattern: "\\bsea[- ]?views?\\b|\\bsea[- ]facing\\b" },
  { name: "Marina View", en: "marina view", ar: "إطلالة على المارينا", arWords: ["اطلاله علي المارينا", "مطل علي المارينا", "مطله علي المارينا", "تطل علي المارينا"], enPattern: "\\bmarina[- ]views?\\b|\\bview of the marina\\b" },
  { name: "City View", en: "city view", ar: "إطلالة على المدينة", arWords: ["اطلاله علي المدينه", "مطل علي المدينه", "مطله علي المدينه", "تطل علي المدينه"], enPattern: "\\bcity[- ]views?\\b" },
  { name: "Central AC", en: "central AC", ar: "تكييف مركزي", arWords: ["تكييف مركزي", "تكيف مركزي", "مكيف مركزي"], enPattern: "\\bcentral (?:a\\.?/?c\\b|air)" },
  { name: "Kitchen Appliances", en: "kitchen appliances", ar: "أجهزة المطبخ", arWords: ["اجهزه المطبخ", "مطبخ مجهز", "مطبخ مع الاجهزه"], enPattern: "\\bkitchen appliances\\b|\\b(?:fitted|equipped) kitchen\\b" },
  { name: "Smart Home", en: "smart home", ar: "منزل ذكي", arWords: ["بيت ذكي", "منزل ذكي", "سمارت هوم"], enPattern: "\\bsmart home\\b" },
  { name: "Play Area", en: "children's play area", ar: "منطقة ألعاب أطفال", arWords: ["العاب اطفال", "العاب للاطفال", "منطقه العاب", "منطقه اطفال", "ملعب اطفال", "ملعب للاطفال"], enPattern: "\\bplay(?:ing)? ?(?:area|ground)\\b|\\bkids'? area\\b" },
  { name: "Jacuzzi", en: "jacuzzi", ar: "جاكوزي", arWords: ["جاكوزي"], enPattern: "\\bjacuzzi\\b" },
  { name: "Sauna", en: "sauna", ar: "ساونا", arWords: ["ساونا"], enPattern: "\\bsauna\\b" },
  { name: "Internet", en: "internet", ar: "إنترنت", arWords: ["انترنت", "واي فاي"], enPattern: "\\binternet\\b|\\bwi-?fi\\b" },
  { name: "Utilities Included", en: "utilities included", ar: "شامل الكهرباء والماء", arWords: ["شامل كهرماء", "شامل الكهرباء", "شامل كهرباء", "شامل الفواتير", "شامل كل الفواتير", "شامل الماء والكهرباء", "شامل المياه والكهرباء"], enPattern: "\\b(?:bills?|utilities|kahramaa) included\\b|\\bincluding (?:all )?(?:bills|utilities|kahramaa)\\b" },
  { name: "Pets Allowed", en: "pets allowed", ar: "يسمح بالحيوانات الأليفة", arWords: ["يسمح بالحيوانات", "مسموح بالحيوانات", "مسموح الحيوانات"], enPattern: "\\bpets? (?:are )?(?:allowed|friendly)\\b|\\bpet-friendly\\b" }
];

export const AMENITY_NAMES: string[] = AMENITIES.map(a => a.name);

// an Arabic word may carry "and", "with" or "the" in front of it: ومسبح، بالمسبح، النادي الرياضي
const arPattern = (words: string) => `(?<!\\p{L})(?:و|ب|وب)?${words.split(" ").map(w => `(?:ال)?${w}`).join(" ")}(?!\\p{L})`;

const PATTERNS = AMENITIES.map(a => ({ name: a.name, re: new RegExp([...a.arWords.map(arPattern), a.enPattern].join("|"), "gu") }));

// "and" may be stuck to the front of either: ولا، وبدون، ومقابل
const NOT = /(?<!\p{L})و?(?:بدون|بلا|لا يوجد|لا توجد|مافي|ما في|ما فيه|ما فيها|غير|لا|no|not|without)[ -]+(?:(?:اي|a|an|any) )?$/u;
const NEARBY = /(?<!\p{L})و?(?:قرب|بالقرب من|قريب من|قريبه من|بجانب|جانب|جنب|بجوار|جوار|مقابل|خلف|امام|near|near to|next to|close to|opposite|behind|walk to|walking distance to|minutes from) (?:(?:a|an|the) )?$/u;

/** `folded` is the ad as foldText leaves it. The names come back in the order above, each once. */
export function matchAmenities(folded: string): string[] {
  const hits = PATTERNS.flatMap(p => [...folded.matchAll(p.re)].map(m => ({ name: p.name, at: m.index!, end: m.index! + m[0].length }))).sort((a, b) => a.at - b.at);
  const found = new Set<string>();
  let refusedEnd = -1;
  for (const h of hits) {
    const before = folded.slice(0, h.at);
    // "no pool or gym" refuses both
    const refused = NOT.test(before) || (refusedEnd >= 0 && /^ ?(?:or|او) ?$/.test(folded.slice(refusedEnd, h.at)));
    if (refused) refusedEnd = h.end;
    else if (!NEARBY.test(before)) found.add(h.name);
  }
  return AMENITIES.filter(a => found.has(a.name)).map(a => a.name);
}

const known = (name: string) => {
  const n = name.trim().toLowerCase();
  return AMENITIES.find(a => a.name.toLowerCase() === n || a.also?.includes(n));
};

/** How a stored feature reads on the page. Anything we do not know is shown as the agent wrote it. */
export function amenityLabel(name: string, isRtl: boolean): string {
  if (!isRtl) return name.trim();
  return known(name)?.ar || (name.trim().toLowerCase() === "compound" ? "مجمع سكني" : name.trim());
}

/** The same, inside a sentence in one language. */
export const amenityWords = (names: string[], lang: "ar" | "en") => names.map(n => known(n)?.[lang] || n.trim()).filter(Boolean);
