// The owner's weekly report: what happened in the last seven days beside the seven before, what people looked at, and which
// listings need fixing. Counts come from the platform's own records. Clients an agent typed in by hand are private to the agent and
// are never counted. Pure functions, unit tested; the server emails it to the platform admins every Sunday morning.

import type { Lead, Property, User } from "../types.js";
import { qatarDate, qatarHour, addDaysToDate } from "./crm.js";
import { ISSUE_TEXT, findDataIssues } from "./dataGuard.js";
import type { DataIssue } from "./dataGuard.js";
import type { SearchSummary } from "./searchConsole.js";
import { isPublishedListing } from "./seo.js";

export interface Compared { now: number; before: number }

export interface WeeklyReport {
  /** first and last day counted, YYYY-MM-DD in Qatar */
  from: string;
  to: string;
  liveListings: number;
  newListings: Compared;
  views: Compared;
  calls: Compared;
  whatsapp: Compared;
  inquiries: Compared;
  signups: Compared;
  /** people who added or changed a listing */
  activeAgents: Compared;
  topListings: { id: string; title: string; views: number }[];
  issues: DataIssue[];
}

interface Source { properties: Property[]; leads: Lead[]; users: User[] }

export function buildWeeklyReport(db: Source, now: number = Date.now()): WeeklyReport {
  // seven whole days ending yesterday, and the seven before them
  const to = addDaysToDate(qatarDate(now), -1);
  const from = addDaysToDate(to, -6);
  const prevTo = addDaysToDate(from, -1);
  const prevFrom = addDaysToDate(prevTo, -6);
  const dayOf = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? qatarDate(Date.parse(iso)) : "");
  const within = (day: string, a: string, b: string) => day >= a && day <= b;
  const compare = <T>(list: T[], date: (x: T) => string | undefined): Compared => ({
    now: list.filter(x => within(dayOf(date(x)), from, to)).length,
    before: list.filter(x => within(dayOf(date(x)), prevFrom, prevTo)).length
  });
  const viewsIn = (p: Property, a: string, b: string) => Object.entries(p.viewsByDay || {}).reduce((s, [d, n]) => (within(d, a, b) ? s + n : s), 0);

  const leads = db.leads.filter(l => !l.addedManually);
  const by = (m: Lead["contactMethod"]) => compare(leads.filter(l => l.contactMethod === m), l => l.createdDate);
  const platformStaff = ["PLATFORM_ADMIN", "SUPER_ADMIN"];
  const members = db.users.filter(u => !platformStaff.includes(String(u.role)));
  const activeIn = (a: string, b: string) => new Set(db.properties.filter(p => within(dayOf(p.createdDate), a, b) || within(dayOf(p.updatedDate), a, b)).map(p => p.agentId)).size;

  return {
    from,
    to,
    liveListings: db.properties.filter(isPublishedListing).length,
    newListings: compare(db.properties, p => p.createdDate),
    views: { now: db.properties.reduce((s, p) => s + viewsIn(p, from, to), 0), before: db.properties.reduce((s, p) => s + viewsIn(p, prevFrom, prevTo), 0) },
    calls: by("CALL"),
    whatsapp: by("WHATSAPP"),
    inquiries: by("INQUIRY"),
    signups: compare(members, u => u.createdDate),
    activeAgents: { now: activeIn(from, to), before: activeIn(prevFrom, prevTo) },
    topListings: db.properties.map(p => ({ id: p.id, title: (p.title || "").trim(), views: viewsIn(p, from, to) })).filter(x => x.views > 0).sort((a, b) => b.views - a.views).slice(0, 5),
    issues: findDataIssues(db.properties)
  };
}

/** Sunday from 8 in the morning, Qatar time, once: `lastSent` is the day the last one went out. */
export function weeklyReportDue(now: number, lastSent: string | undefined): boolean {
  const today = qatarDate(now);
  return new Date(`${today}T00:00:00Z`).getUTCDay() === 0 && qatarHour(now) >= 8 && lastSent !== today;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The body of the email, in Arabic, ready for the platform's email frame. `search` is added when Google is connected. */
export function weeklyReportHtml(r: WeeklyReport, origin: string, search?: SearchSummary & { from: string; to: string }): string {
  const cell = "padding:8px 6px;border-bottom:1px solid #eee;";
  const arrow = (c: Compared) => (c.now > c.before ? `▲ ${c.now - c.before}` : c.now < c.before ? `▼ ${c.before - c.now}` : "=");
  const row = (label: string, c: Compared) => `<tr><td style="${cell}">${label}</td><td style="${cell}"><strong>${c.now}</strong></td><td style="${cell}color:#666;">${c.before}</td><td style="${cell}">${arrow(c)}</td></tr>`;
  const link = (id: string, title: string) => `<a href="${esc(origin)}/properties/${encodeURIComponent(id)}">${esc(title.slice(0, 70))}</a>`;
  const issues = r.issues.slice(0, 15).map(i => `<li style="margin-bottom:6px;">${i.severity === "price" ? "🔴 " : ""}${link(i.propertyId, i.title)}<br/><span style="color:#666;font-size:12px;">${ISSUE_TEXT[i.code].ar}${i.severity === "price" ? ` (${esc(String(i.price))} ر.ق)` : ""}</span></li>`).join("");
  return `<div dir="rtl" style="text-align:right;">
    <p>الفترة من ${r.from} إلى ${r.to}. العقارات المنشورة الآن: <strong>${r.liveListings}</strong>.</p>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <tr><th style="${cell}text-align:right;">المؤشر</th><th style="${cell}text-align:right;">هذا الأسبوع</th><th style="${cell}text-align:right;">السابق</th><th style="${cell}text-align:right;">الفرق</th></tr>
      ${row("عقارات جديدة", r.newListings)}${row("مشاهدات العقارات", r.views)}${row("ضغطات اتصال", r.calls)}${row("ضغطات واتساب", r.whatsapp)}${row("استفسارات", r.inquiries)}${row("تسجيلات جديدة", r.signups)}${row("ناشرون نشطون", r.activeAgents)}
    </table>
    ${r.topListings.length ? `<h3>الأكثر مشاهدة</h3><ol>${r.topListings.map(t => `<li>${link(t.id, t.title)} — ${t.views}</li>`).join("")}</ol>` : ""}
    ${search ? `<h3>في بحث Google (${search.from} إلى ${search.to})</h3>
    <p>ظهر الموقع <strong>${search.impressions}</strong> مرة، وضُغط <strong>${search.clicks}</strong> مرة، عبر ${search.pages} صفحة.</p>
    ${search.topQueries.length ? `<p>أكثر ما بحث عنه الناس:</p><ol>${search.topQueries.slice(0, 7).map(q => `<li><bdi>${esc(q.query)}</bdi> — ظهور ${q.impressions}، الترتيب ${q.position}</li>`).join("")}</ol>` : ""}
    ${search.nearFirstPage.length ? `<p>صفحات قريبة من الصفحة الأولى:</p><ul>${search.nearFirstPage.slice(0, 7).map(p => `<li><a href="${esc(origin)}${esc(encodeURI(p.path))}"><bdi>${esc(p.query || p.path)}</bdi></a> — الترتيب ${p.position}</li>`).join("")}</ul>` : ""}` : ""}
    <h3>تحتاج تصحيحاً (${r.issues.length})</h3>
    ${r.issues.length ? `<ul style="padding-right:18px;">${issues}</ul>${r.issues.length > 15 ? `<p>و${r.issues.length - 15} غيرها في لوحة الإدارة، مركز السيو.</p>` : ""}<p style="color:#666;font-size:12px;">🔴 سعر خاطئ: يُستبعد من متوسطات الأسعار حتى يُصحَّح.</p>` : "<p>لا شيء يحتاج تصحيحاً.</p>"}
  </div>`;
}
