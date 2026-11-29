// Applications and verification in one screen: the counts for each step (press one to filter), a ruled table of applicants with the
// next thing to do on each line, and a window per applicant with their documents, subscription and every admin action.
import React, { useState } from "react";
import { CheckCheck, CreditCard, Download, Eye, FileSearch, Mail, MessageCircle, Phone, RefreshCw, Search, Send, Trash2, UserCheck } from "lucide-react";
import type { SubscriptionPlan } from "../types.js";
import { ApplicationStatus, VerificationStatus } from "../types.js";
import type { ApplicantCardData, ApplicantDoc } from "../lib/applicants.js";
import { matchesApplicantSearch } from "../lib/applicants.js";
import { STAGES, applicantsCsv, deskStage, docProgress, registeredDate, sortCards, stageInfo, waitingDays, DOC_NAMES } from "../lib/applicationsDesk.js";
import type { DeskSort, DeskStage } from "../lib/applicationsDesk.js";
import { hasExpired } from "../lib/documentExpiry.js";
import ApplicantCard from "./ApplicantCard.js";
import type { SubscriptionForm } from "./ApplicantCard.js";
import { Button } from "./ui/Button.js";
import { Modal } from "./ui/Modal.js";
import { ConfirmDialog } from "./ui/ConfirmDialog.js";

export interface ApplicationsDeskProps {
  cards: ApplicantCardData[];
  plans: SubscriptionPlan[];
  isRtl: boolean;
  onViewDoc: (doc: ApplicantDoc, label: string) => void;
  onReviewDoc: (docId: string, status: "APPROVED" | "REJECTED", reason?: string, expiryDate?: string) => void | Promise<void>;
  onSetStatus: (userId: string, status: ApplicationStatus) => void | Promise<void>;
  onSaveSubscription: (card: ApplicantCardData, form: SubscriptionForm) => Promise<boolean>;
  onVerifyOrg: (orgId: string, status: VerificationStatus) => void;
  /** resolves with the message to show */
  onRemind: (userId: string, message: string) => Promise<{ ok: boolean; text: string }>;
  onDelete: (userId: string) => void;
  onRefresh: () => void | Promise<void>;
}

const TONE: Record<DeskStage, string> = {
  new: "bg-sky-100 text-sky-800", review: "bg-amber-100 text-amber-800", payment: "bg-violet-100 text-violet-800",
  fix: "bg-rose-100 text-rose-800", documents: "bg-surface-2 text-ink-muted", done: "bg-emerald-100 text-emerald-800"
};
const TYPE: Record<string, { en: string; ar: string }> = { AGENT: { en: "Agent", ar: "وسيط" }, AGENCY: { en: "Agency", ar: "مكتب" }, DEVELOPER: { en: "Developer", ar: "مطور" } };
const APP_STEPS: { id: ApplicationStatus; en: string; ar: string }[] = [
  { id: ApplicationStatus.PENDING_APPROVAL, en: "Awaiting approval", ar: "بانتظار الموافقة" },
  { id: ApplicationStatus.AWAITING_PAYMENT, en: "Awaiting payment", ar: "بانتظار الدفع" },
  { id: ApplicationStatus.AWAITING_DOCUMENTS, en: "Awaiting documents", ar: "بانتظار المستندات" },
  { id: ApplicationStatus.UNDER_VERIFICATION, en: "Under verification", ar: "قيد التوثيق" },
  { id: ApplicationStatus.ACTIVE, en: "Active", ar: "نشط" }
];

const iconBtn = "inline-flex items-center justify-center w-8 h-8 rounded-lg border border-border bg-surface text-ink hover:bg-surface-2 cursor-pointer";
const wa = (phone?: string) => { const d = (phone || "").replace(/\D/g, ""); return d ? `https://wa.me/${d.length === 8 ? `974${d}` : d}` : ""; };

export default function ApplicationsDesk(p: ApplicationsDeskProps) {
  const { cards, plans, isRtl } = p;
  const t = (en: string, ar: string) => (isRtl ? ar : en);
  const [filter, setFilter] = useState<DeskStage | "all" | "mine">("mine");
  const [type, setType] = useState("");
  const [sort, setSort] = useState<DeskSort>("waiting");
  const [search, setSearch] = useState("");
  const [openKey, setOpenKey] = useState("");
  const [openSubscription, setOpenSubscription] = useState(false);
  const [remind, setRemind] = useState<ApplicantCardData | null>(null);
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState<{ title: string; message: string; run: () => void | Promise<void> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const count = (s: DeskStage) => cards.filter(c => deskStage(c) === s).length;
  const mine = cards.filter(c => stageInfo(deskStage(c)).turn === "admin").length;
  const shown = sortCards(cards.filter(c =>
    matchesApplicantSearch(c, search) && (!type || c.context === type) &&
    (filter === "all" || (filter === "mine" ? stageInfo(deskStage(c)).turn === "admin" : deskStage(c) === filter))), sort);
  const open = cards.find(c => c.key === openKey);

  const show = (c: ApplicantCardData, subscription = false) => { setNote(null); setOpenSubscription(subscription); setOpenKey(c.key); };
  const phoneOf = (c: ApplicantCardData) => c.user?.whatsapp || c.org?.whatsapp || c.user?.phone || c.org?.phone;

  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([applicantsCsv(shown, isRtl ? "ar" : "en")], { type: "text/csv;charset=utf-8" }));
    a.download = `nerou-applications-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const refresh = async () => { setBusy(true); try { await p.onRefresh(); } finally { setBusy(false); } };
  const sendReminder = async () => {
    if (!remind?.user) return;
    setBusy(true);
    try {
      const r = await p.onRemind(remind.user.id, message);
      setNote({ text: r.text, bad: !r.ok });
      if (r.ok) { setRemind(null); setMessage(""); }
    } finally { setBusy(false); }
  };
  /** pending documents whose date has not passed: the ones that can be approved as they are */
  const approvable = (c: ApplicantCardData) => c.docs.filter(d => d.status === "PENDING" && !hasExpired(typeof d.expiryDate === "string" ? d.expiryDate : undefined));
  const askApproveAll = (c: ApplicantCardData) => {
    const list = approvable(c);
    setConfirm({
      title: t("Approve all pending documents?", "اعتماد كل المستندات المعلقة؟"),
      message: t(`${list.length} document(s) for ${c.name}: `, `${list.length} مستند لـ${c.name}: `) + list.map(d => (isRtl ? DOC_NAMES[d.documentType]?.ar : DOC_NAMES[d.documentType]?.en) || d.documentType).join(isRtl ? "، " : ", ") + t(". Open and check each one first.", ". تأكد أنك اطلعت على كل منها."),
      run: async () => { for (const d of list) await p.onReviewDoc(d.id, "APPROVED"); }
    });
  };

  const nextAction = (c: ApplicantCardData) => {
    const stage = deskStage(c);
    const primary = "!w-full justify-center whitespace-nowrap";
    if (stage === "new" && c.user) return <Button size="sm" className={primary} leftIcon={<UserCheck size={13} />} onClick={() => setConfirm({ title: t("Accept this application?", "قبول هذا الطلب؟"), message: t(`${c.name} moves to “awaiting payment” and is emailed.`, `ينتقل ${c.name} إلى «بانتظار الدفع» ويصله إيميل.`), run: () => p.onSetStatus(c.user!.id, ApplicationStatus.AWAITING_PAYMENT) })}>{t("Accept", "قبول الطلب")}</Button>;
    if (stage === "payment") return <Button size="sm" className={primary} leftIcon={<CreditCard size={13} />} onClick={() => show(c, true)}>{t("Confirm payment", "تأكيد الدفع")}</Button>;
    if (stage === "review") return <Button size="sm" className={primary} leftIcon={<FileSearch size={13} />} onClick={() => show(c)}>{t("Review", "مراجعة")}</Button>;
    if ((stage === "documents" || stage === "fix") && c.user) return <Button size="sm" variant="outline" className={primary} leftIcon={<Send size={13} />} onClick={() => { setNote(null); setMessage(""); setRemind(c); }}>{t("Remind", "تذكير")}</Button>;
    return <Button size="sm" variant="ghost" className={primary} onClick={() => show(c)}>{t("Open", "فتح")}</Button>;
  };

  const tile = (id: DeskStage | "all" | "mine", label: string, value: number, strong = false) => (
    <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={filter === id}
      className={`text-start rounded-xl border p-3 cursor-pointer transition-colors ${filter === id ? "border-gold bg-gold-soft/60 ring-1 ring-gold" : "border-border bg-surface hover:border-gold"}`}>
      <span className={`block font-serif text-2xl font-semibold leading-none tabular-nums ${strong && value > 0 ? "text-gold-active" : "text-ink"}`}>{value}</span>
      <span className="block mt-1.5 text-[11px] font-semibold text-ink-muted leading-snug">{label}</span>
    </button>
  );
  const th = "px-2.5 py-2.5 text-start font-bold border-b border-border whitespace-nowrap";
  const td = "px-2.5 py-2.5 align-middle border-b border-border";

  return (
    <div className="space-y-4 text-xs" data-testid="applications-desk">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="font-serif text-lg font-semibold text-ink">{t("Applications and verification", "طلبات الانضمام والتوثيق")}</h3>
          <p className="text-ink-muted mt-0.5">{t("Every applicant in one list, from sign-up to verified.", "كل المتقدمين في قائمة واحدة، من التسجيل حتى التوثيق.")}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" leftIcon={<RefreshCw size={13} />} loading={busy && !remind} onClick={refresh}>{t("Refresh", "تحديث")}</Button>
          <Button size="sm" variant="outline" leftIcon={<Download size={13} />} disabled={shown.length === 0} onClick={download}>{t("Export (CSV)", "تصدير CSV")}</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
        {tile("mine", t("Waiting for you", "بانتظارك"), mine, true)}
        {STAGES.map(s => tile(s.id, isRtl ? s.ar : s.en, count(s.id), s.turn === "admin"))}
        {tile("all", t("Everyone", "الجميع"), cards.length)}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <label className="relative flex-1 min-w-[220px] max-w-sm">
          <Search size={14} className="absolute top-1/2 -translate-y-1/2 start-2.5 text-ink-muted pointer-events-none" aria-hidden />
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t("Search name, email, mobile or company", "ابحث بالاسم أو الإيميل أو الجوال أو الشركة")} className="w-full ps-8 pe-3 py-2 bg-surface border border-border rounded-lg" />
        </label>
        <select value={type} onChange={e => setType(e.target.value)} aria-label={t("Type", "النوع")} className="px-2.5 py-2 bg-surface border border-border rounded-lg">
          <option value="">{t("All types", "كل الأنواع")}</option>
          {Object.entries(TYPE).map(([id, v]) => <option key={id} value={id}>{isRtl ? v.ar : v.en}</option>)}
        </select>
        <select value={sort} onChange={e => setSort(e.target.value as DeskSort)} aria-label={t("Order", "الترتيب")} className="px-2.5 py-2 bg-surface border border-border rounded-lg">
          <option value="waiting">{t("Most urgent first", "الأكثر إلحاحاً أولاً")}</option>
          <option value="newest">{t("Newest first", "الأحدث أولاً")}</option>
          <option value="name">{t("By name", "حسب الاسم")}</option>
        </select>
        <span className="text-ink-muted ms-auto tabular-nums">{shown.length} / {cards.length}</span>
      </div>

      {note && !remind && !open && <p role="status" className={`p-2.5 rounded-lg ${note.bad ? "bg-danger-soft text-danger" : "bg-success-soft text-success"}`}>{note.text}</p>}

      <div className="bg-surface border border-border rounded-xl overflow-x-auto">
        {shown.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="font-semibold text-ink">{filter === "mine" && !search && !type ? t("Nothing is waiting for you.", "لا شيء بانتظارك الآن.") : t("No applicant matches.", "لا يوجد متقدم مطابق.")}</p>
            {filter !== "all" && <button type="button" onClick={() => { setFilter("all"); setSearch(""); setType(""); }} className="font-bold text-gold-active hover:underline cursor-pointer">{t("Show everyone", "اعرض الجميع")}</button>}
          </div>
        ) : (
          <table className="w-full min-w-[760px] border-collapse">
            <thead className="bg-canvas text-[11px] text-ink-muted">
              <tr>
                <th className={th}>{t("Applicant", "المتقدم")}</th><th className={th}>{t("Step", "المرحلة")}</th>
                <th className={th}>{t("Documents", "المستندات")}</th><th className={th}>{t("Subscription", "الاشتراك")}</th><th className={th}>{t("Registered · waiting", "التسجيل · الانتظار")}</th>
                <th className={th}>{t("Next step", "الخطوة التالية")}</th><th className={th}>{t("Contact", "تواصل")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(c => {
                const stage = deskStage(c);
                const d = docProgress(c);
                const sub = c.org ?? c.user;
                const plan = plans.find(x => x.id === sub?.subscriptionPlanId);
                const days = waitingDays(c);
                const phone = phoneOf(c);
                return (
                  <tr key={c.key} className="odd:bg-surface even:bg-canvas/60 hover:bg-gold-soft/30" data-testid="application-row">
                    <td className={`${td} max-w-[210px]`}>
                      <button type="button" onClick={() => show(c)} className="text-start cursor-pointer max-w-full">
                        <span className="block font-bold text-ink truncate hover:underline">{c.name}</span>
                        <span className="inline-block my-0.5 px-1.5 rounded bg-surface-2 text-[10px] font-bold text-ink-muted">{isRtl ? TYPE[c.context]?.ar : TYPE[c.context]?.en}</span>
                        <span className="block text-ink-muted truncate" dir="ltr">{c.email || "—"}</span>
                        {c.org?.name && c.org.name !== c.name && <span className="block text-ink-muted truncate">{c.org.name}</span>}
                      </button>
                    </td>
                    <td className={td}><span className={`inline-block px-2 py-1 rounded-full text-[11px] font-bold whitespace-nowrap ${TONE[stage]}`}>{isRtl ? stageInfo(stage).ar : stageInfo(stage).en}</span></td>
                    <td className={td}>
                      {d.total === 0 ? <span className="text-ink-muted">{t("None", "لا يوجد")}</span> : (
                        <div className="min-w-[110px]">
                          <span className="tabular-nums font-semibold text-ink">{d.approved}/{d.total}</span> <span className="text-ink-muted">{t("approved", "معتمد")}</span>
                          <div className="mt-1 h-1.5 rounded-full bg-surface-2 overflow-hidden flex"><span className="bg-emerald-500" style={{ width: `${(d.approved / d.total) * 100}%` }} /><span className="bg-amber-400" style={{ width: `${(d.pending / d.total) * 100}%` }} /><span className="bg-rose-500" style={{ width: `${(d.problem / d.total) * 100}%` }} /></div>
                        </div>
                      )}
                    </td>
                    <td className={td}>{c.context === "AGENT" && c.org ? <span className="text-ink-muted">{t("Via agency", "عبر المكتب")}</span> : sub?.subscriptionStatus ? <><span className="block font-semibold text-ink">{plan?.name || "—"}</span><span className="block text-ink-muted">{sub.subscriptionStatus.replace(/_/g, " ")}</span></> : <span className="text-ink-muted">—</span>}</td>
                    <td className={`${td} whitespace-nowrap`}>
                      <span className="block tabular-nums text-ink" dir="ltr">{registeredDate(c) || "—"}</span>
                      {stage !== "done" && <span className={`block tabular-nums font-semibold ${days >= 3 ? "text-danger" : "text-ink-muted"}`}>{days === 0 ? t("Today", "اليوم") : t(`waiting ${days}d`, `ينتظر ${days} يوم`)}</span>}
                    </td>
                    <td className={`${td} w-[140px]`}>{nextAction(c)}</td>
                    <td className={td}>
                      <div className="grid grid-cols-2 gap-1.5 w-max">
                        <button type="button" onClick={() => show(c)} className={iconBtn} title={t("Open the file", "فتح الملف")} aria-label={t("Open the file", "فتح الملف")}><Eye size={14} /></button>
                        {wa(phone) && <a href={wa(phone)} target="_blank" rel="noopener noreferrer" className={`${iconBtn} !text-emerald-700`} title="WhatsApp" aria-label="WhatsApp"><MessageCircle size={14} /></a>}
                        {phone && <a href={`tel:${phone.replace(/\s/g, "")}`} className={iconBtn} title={t("Call", "اتصال")} aria-label={t("Call", "اتصال")}><Phone size={14} /></a>}
                        {c.email && <a href={`mailto:${c.email}`} className={iconBtn} title={t("Email", "إيميل")} aria-label={t("Email", "إيميل")}><Mail size={14} /></a>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {open && (
        <Modal open onClose={() => setOpenKey("")} isRtl={isRtl} size="xl" title={`${open.name} · ${isRtl ? stageInfo(deskStage(open)).ar : stageInfo(deskStage(open)).en}`}>
          <div className="space-y-3 text-xs" data-testid="applicant-window">
            <div className="flex items-center gap-2 flex-wrap p-3 rounded-xl bg-canvas border border-border">
              {open.user && (
                <label className="flex items-center gap-1.5">
                  <span className="font-semibold text-ink-muted">{t("Move to step", "نقل إلى مرحلة")}</span>
                  <select value={open.user.applicationStatus || ApplicationStatus.ACTIVE} className="px-2 py-1.5 bg-surface border border-border rounded-lg"
                    onChange={e => {
                      const to = APP_STEPS.find(s => s.id === e.target.value)!;
                      setConfirm({ title: t("Change the step?", "تغيير المرحلة؟"), message: t(`${open.name} moves to “${to.en}” and is emailed about it.`, `ينتقل ${open.name} إلى «${to.ar}» ويُبلَّغ بالإيميل.`), run: () => p.onSetStatus(open.user!.id, to.id) });
                    }}>
                    {APP_STEPS.map(s => <option key={s.id} value={s.id}>{isRtl ? s.ar : s.en}</option>)}
                  </select>
                </label>
              )}
              {approvable(open).length > 0 && <Button size="sm" leftIcon={<CheckCheck size={13} />} onClick={() => askApproveAll(open)}>{t(`Approve all pending (${approvable(open).length})`, `اعتماد كل المعلقة (${approvable(open).length})`)}</Button>}
              {open.user && <Button size="sm" variant="outline" leftIcon={<Send size={13} />} onClick={() => { setNote(null); setMessage(""); setRemind(open); }}>{t("Send reminder or message", "إرسال تذكير أو رسالة")}</Button>}
              {open.user && <Button size="sm" variant="ghost" className="ms-auto !text-danger" leftIcon={<Trash2 size={13} />} onClick={() => { setOpenKey(""); p.onDelete(open.user!.id); }}>{t("Delete account", "حذف الحساب")}</Button>}
            </div>
            {note && !remind && <p role="status" className={`p-2.5 rounded-lg ${note.bad ? "bg-danger-soft text-danger" : "bg-success-soft text-success"}`}>{note.text}</p>}
            <ApplicantCard
              key={`${open.key}:${openSubscription}`}
              card={open}
              plans={plans}
              isRtl={isRtl}
              startSubscriptionOpen={openSubscription}
              onViewDoc={p.onViewDoc}
              onReviewDoc={p.onReviewDoc}
              onMoveToAwaitingPayment={id => p.onSetStatus(id, ApplicationStatus.AWAITING_PAYMENT)}
              onSaveSubscription={p.onSaveSubscription}
              onVerifyOrg={p.onVerifyOrg}
            />
          </div>
        </Modal>
      )}

      {remind && (
        <Modal open onClose={() => setRemind(null)} isRtl={isRtl} size="md" title={t(`Message to ${remind.name}`, `رسالة إلى ${remind.name}`)}>
          <div className="space-y-3 text-xs">
            <p className="text-ink-muted">{t("An email goes to", "يُرسل إيميل إلى")} <bdi dir="ltr">{remind.email}</bdi>. {t("It lists what is still needed (payment, missing or rejected documents). Add your own words if you wish.", "يذكر ما ينقصه (الدفع أو المستندات الناقصة أو المرفوضة). أضف كلامك إن أردت.")}</p>
            <textarea value={message} onChange={e => setMessage(e.target.value)} rows={4} maxLength={1000} placeholder={t("Your message (optional)", "رسالتك (اختياري)")} className="w-full bg-surface border border-border rounded-lg px-3 py-2 text-sm" />
            {note && <p role="alert" className="p-2.5 rounded-lg bg-danger-soft text-danger">{note.text}</p>}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setRemind(null)}>{t("Cancel", "إلغاء")}</Button>
              <Button size="sm" loading={busy} leftIcon={<Send size={13} />} onClick={sendReminder}>{t("Send", "إرسال")}</Button>
            </div>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title || ""}
        description={confirm?.message || ""}
        confirmLabel={t("Yes", "نعم")}
        cancelLabel={t("Cancel", "إلغاء")}
        isRtl={isRtl}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => { const c = confirm; setConfirm(null); await c?.run(); }}
      />
    </div>
  );
}
