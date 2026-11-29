// @vitest-environment node
import { describe, it, expect } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { buildApplicantCards } from "../../src/lib/applicants.js";
import { STAGES, applicantsCsv, deskStage, docProgress, isAdminTurn, sortCards, waitingDays } from "../../src/lib/applicationsDesk.js";
import ApplicationsDesk from "../../src/components/ApplicationsDesk.js";
import type { Organization, User } from "../../src/types.js";

const user = (id: string, o: Record<string, unknown> = {}) => ({ id, fullName: `Person ${id}`, email: `${id}@x.test`, phone: "+974 5555 0000", role: "AGENT", createdDate: "2026-11-20T08:00:00Z", ...o }) as unknown as User;
const doc = (userId: string, status: string, n = 1) => ({ id: `${userId}-${status}-${n}`, context: "AGENT", userId, documentType: "QID_FRONT", status, submittedDate: "2026-11-25T08:00:00Z" });
const cardsFor = (users: User[], docs: ReturnType<typeof doc>[] = [], orgs: Organization[] = []) => buildApplicantCards(docs, users, orgs);
const one = (u: User, docs: ReturnType<typeof doc>[] = []) => cardsFor([u], docs)[0];

describe("which step an applicant is at, and whose turn it is", () => {
  it("follows the application, with documents to review coming before payment", () => {
    expect(deskStage(one(user("a", { applicationStatus: "PENDING_APPROVAL" })))).toBe("new");
    expect(deskStage(one(user("b", { applicationStatus: "AWAITING_PAYMENT" })))).toBe("payment");
    expect(deskStage(one(user("c", { applicationStatus: "AWAITING_PAYMENT" }), [doc("c", "PENDING")]))).toBe("review");
    expect(deskStage(one(user("d", { applicationStatus: "AWAITING_DOCUMENTS" })))).toBe("documents");
    expect(deskStage(one(user("e", { applicationStatus: "UNDER_VERIFICATION" })))).toBe("review");
    expect(deskStage(one(user("f", { applicationStatus: "ACTIVE" }), [doc("f", "EXPIRED")]))).toBe("fix");
    expect(deskStage(one(user("g", { applicationStatus: "ACTIVE" }), [doc("g", "APPROVED")]))).toBe("done");
  });
  it("counts as the admin's turn only when the admin has something to do", () => {
    expect(isAdminTurn(one(user("a", { applicationStatus: "PENDING_APPROVAL" })))).toBe(true);
    expect(isAdminTurn(one(user("d", { applicationStatus: "AWAITING_DOCUMENTS" })))).toBe(false);
  });
  it("lists a company waiting to be verified even when it sent nothing", () => {
    const org = { id: "o1", name: "Acme", type: "AGENCY", verificationStatus: "PENDING", email: "o@x.test", createdDate: "2026-11-01" } as unknown as Organization;
    const cards = cardsFor([user("boss", { role: "AGENCY_ADMIN", orgId: "o1", applicationStatus: "ACTIVE" })], [], [org]);
    expect(cards).toHaveLength(1);
    expect(deskStage(cards[0])).toBe("review");
  });
  it("measures documents and waiting, and puts the most urgent first", () => {
    const c = one(user("h", { applicationStatus: "UNDER_VERIFICATION" }), [doc("h", "APPROVED"), doc("h", "PENDING", 2), doc("h", "REJECTED", 3)]);
    expect(docProgress(c)).toEqual({ approved: 1, pending: 1, problem: 1, total: 3 });
    expect(waitingDays(c, Date.parse("2026-11-29T09:00:00Z"))).toBe(4);
    const all = cardsFor([user("done", { applicationStatus: "ACTIVE" }), user("pay", { applicationStatus: "AWAITING_PAYMENT" }), user("new", { applicationStatus: "PENDING_APPROVAL" })], [doc("done", "APPROVED")]);
    expect(sortCards(all, "waiting").map(x => x.user!.id)).toEqual(["new", "pay", "done"]);
  });
  it("exports a spreadsheet that cannot run a formula from a name", () => {
    const csv = applicantsCsv(cardsFor([user("x", { fullName: "=1+1", applicationStatus: "PENDING_APPROVAL" })]), "en");
    expect(csv).toContain("Name,Type,Company");
    expect(csv).not.toMatch(/(^|\n)=1\+1/);
  });
});

describe("the screen", () => {
  const props = { plans: [], onViewDoc: () => {}, onReviewDoc: () => {}, onSetStatus: () => {}, onSaveSubscription: async () => true, onVerifyOrg: () => {}, onRemind: async () => ({ ok: true, text: "" }), onDelete: () => {}, onRefresh: () => {} };
  const cards = cardsFor([user("n", { applicationStatus: "PENDING_APPROVAL" }), user("p", { applicationStatus: "AWAITING_PAYMENT" }), user("w", { applicationStatus: "AWAITING_DOCUMENTS" })]);
  for (const isRtl of [false, true]) {
    it(`shows a count for every step and one line per applicant waiting for the admin (${isRtl ? "Arabic" : "English"})`, () => {
      const html = renderToString(React.createElement(ApplicationsDesk, { ...props, cards, isRtl }));
      for (const s of STAGES) expect(html).toContain(isRtl ? s.ar : s.en);
      expect(html.match(/data-testid="application-row"/g)).toHaveLength(2); // the one waiting for documents is not the admin's turn
      expect(html).toContain("Person n");
      expect(html).toContain(isRtl ? "تأكيد الدفع" : "Confirm payment");
      expect(html).toContain("https://wa.me/97455550000");
    });
  }
});
