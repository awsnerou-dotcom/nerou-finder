// The admin's single "Applications and verification" screen: which step each applicant is at, whose turn it is, how far their
// documents are, and the rows for the export. Built on the applicant cards (see applicants.ts). Pure functions, unit tested.

import type { ApplicantCardData } from "./applicants.js";
import { ApplicationStatus, VerificationStatus } from "../types.js";
import { toCsv } from "./crm.js";

export type DeskStage = "new" | "review" | "payment" | "fix" | "documents" | "done";

export const STAGES: { id: DeskStage; en: string; ar: string; turn: "admin" | "applicant" | "none" }[] = [
  { id: "new", en: "New application", ar: "طلب جديد", turn: "admin" },
  { id: "review", en: "To review", ar: "بانتظار مراجعتك", turn: "admin" },
  { id: "payment", en: "Awaiting payment", ar: "بانتظار الدفع", turn: "admin" },
  { id: "fix", en: "Needs a new document", ar: "يحتاج مستنداً جديداً", turn: "applicant" },
  { id: "documents", en: "Awaiting documents", ar: "بانتظار المستندات", turn: "applicant" },
  { id: "done", en: "Complete", ar: "مكتمل", turn: "none" }
];

export const stageInfo = (id: DeskStage) => STAGES.find(s => s.id === id)!;

/** Arabic and English names of the documents an applicant can be asked for. */
export const DOC_NAMES: Record<string, { en: string; ar: string }> = {
  QID_FRONT: { en: "Qatar ID (front)", ar: "البطاقة القطرية (الأمام)" },
  QID_BACK: { en: "Qatar ID (back)", ar: "البطاقة القطرية (الخلف)" },
  PASSPORT: { en: "Passport", ar: "جواز السفر" },
  AGENCY_AUTHORIZATION_LETTER: { en: "Agency authorization letter", ar: "خطاب تفويض المكتب" },
  COMMERCIAL_REGISTRATION: { en: "Commercial registration", ar: "السجل التجاري" },
  TRADE_LICENSE: { en: "Trade licence", ar: "الرخصة التجارية" },
  BROKERAGE_PERMIT: { en: "Brokerage permit", ar: "تصريح الوساطة العقارية" },
  SIGNATORY_ID: { en: "Authorised signatory ID", ar: "هوية المفوض بالتوقيع" }
};

export interface DocProgress { approved: number; pending: number; problem: number; total: number }

export function docProgress(card: ApplicantCardData): DocProgress {
  const count = (...s: string[]) => card.docs.filter(d => s.includes(d.status)).length;
  return { approved: count("APPROVED"), pending: count("PENDING"), problem: count("REJECTED", "EXPIRED"), total: card.docs.length };
}

export function deskStage(card: ApplicantCardData): DeskStage {
  const app = card.user?.applicationStatus;
  const d = docProgress(card);
  if (app === ApplicationStatus.PENDING_APPROVAL) return "new";
  if (d.pending > 0) return "review";
  if (app === ApplicationStatus.AWAITING_PAYMENT) return "payment";
  if (d.problem > 0) return "fix";
  if (app === ApplicationStatus.AWAITING_DOCUMENTS) return "documents";
  if (app === ApplicationStatus.UNDER_VERIFICATION) return "review";
  if (card.context !== "AGENT" && card.org?.verificationStatus === VerificationStatus.PENDING) return "review";
  return "done";
}

export const isAdminTurn = (card: ApplicantCardData) => stageInfo(deskStage(card)).turn === "admin";

export const registeredDate = (card: ApplicantCardData): string => String(card.user?.createdDate || card.org?.createdDate || "").slice(0, 10);

/** Whole days since the applicant (or their documents) last moved. */
export function waitingDays(card: ApplicantCardData, now: number = Date.now()): number {
  return card.lastActivity ? Math.max(0, Math.floor((now - card.lastActivity) / 864e5)) : 0;
}

export type DeskSort = "waiting" | "newest" | "name";

export function sortCards(cards: ApplicantCardData[], sort: DeskSort): ApplicantCardData[] {
  const order = STAGES.map(s => s.id);
  return [...cards].sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name);
    if (sort === "newest") return registeredDate(b).localeCompare(registeredDate(a)) || a.name.localeCompare(b.name);
    // the admin's own queue first, in the order of the steps, the longest waiting at the top
    return order.indexOf(deskStage(a)) - order.indexOf(deskStage(b)) || a.lastActivity - b.lastActivity;
  });
}

export function applicantsCsv(cards: ApplicantCardData[], lang: "en" | "ar"): string {
  const ar = lang === "ar";
  const head = ar
    ? ["الاسم", "النوع", "الشركة", "الإيميل", "الجوال", "المرحلة", "مستندات معتمدة", "مستندات معلقة", "تاريخ التسجيل", "أيام الانتظار"]
    : ["Name", "Type", "Company", "Email", "Mobile", "Step", "Documents approved", "Documents pending", "Registered", "Days waiting"];
  return toCsv(head, cards.map(c => {
    const d = docProgress(c);
    return [c.name, c.context, c.org?.name || "", c.email, c.user?.phone || c.org?.phone || "", stageInfo(deskStage(c))[lang], d.approved, d.pending, registeredDate(c), waitingDays(c)];
  }));
}
