import { describe, expect, it } from "vitest";
import type { ExpectedCharge, Key } from "../eval/cases";
import { scoreReport } from "../eval/score";
import type { Report, ReportedCharge } from "../src/report";

const cited = (clauseId: string) => ({ clauseId, label: `clause ${clauseId}`, ours: false, page: null, quote: "" });

const expected = (patch: Partial<ExpectedCharge> = {}): ExpectedCharge => ({
  name: "Trash fee", category: "trash", clauses: ["6"], handling: "accept", kind: "scheduled",
  amount: { type: "dollars", value: 20 }, timing: "monthly", basis: "per_unit", optional: false, applies: true, ...patch,
});
const got = (patch: Partial<ReportedCharge> = {}): ReportedCharge => ({
  name: "Trash service", category: "trash", kind: "scheduled", trigger: "", amount: { type: "dollars", value: 20 }, dollars: 20,
  timing: "monthly", basis: "per_unit", citation: cited("6"), refund: null, optional: false, chargedPer: null, quantity: null, ...patch,
});
const key = (charges: ExpectedCharge[], patch: Partial<Key> = {}): Key => ({
  status: "draft", set: "tuning", covers: [], answers: [], term: { months: 12, clause: "2", quote: "" }, charges,
  monthlyCost: null, costWorking: "", rules: { deposit_cap: "no_issue_found", late_charge: "no_issue_found", itemization: "no_issue_found" }, ...patch,
});
const report = (patch: Partial<Report> = {}): Report => ({
  complete: true, incompleteReason: null, cost: { available: false, reasons: [] }, leftOut: [], scheduled: [], conditional: [],
  needsReview: [], questions: [],
  rules: (["deposit_cap", "late_charge", "itemization"] as const).map((id) => ({
    id, title: "", outcome: "no_issue_found", explanation: "", statute: { label: "", url: "" }, citations: [],
  })),
  ...patch,
});
const review = (patch = {}) => ({ name: "Trash", category: "trash" as const, reason: "", clauses: [{ id: "6", label: "clause 6", text: "" }], ...patch });
const asked = (patch = {}) => ({ question: "?", citation: cited("6"), charge: "Trash fee", askedBy: "claude" as const, answer: "yes", ...patch });

describe("scoring a report", () => {
  it("counts a charge as found, with its clause and handling, under a similar name", () => {
    expect(scoreReport(key([expected()]), report({ scheduled: [got()] }))).toMatchObject({
      found: ["Trash fee"], missed: [], wrong: [], invented: [], clauses: { right: 1, of: 1 }, choices: { right: 1, of: 1 },
    });
  });

  it("counts a charge that isn't in the report as missed", () => {
    const s = scoreReport(key([expected()]), report());
    expect(s).toMatchObject({ found: [], missed: ["Trash fee"], choices: { right: 0, of: 1 } });
  });

  it("counts a found charge with the wrong amount, timing or kind as wrong", () => {
    for (const patch of [{ amount: { type: "dollars" as const, value: 30 } }, { timing: "annual" as const }, { basis: "per_person" as const }]) {
      expect(scoreReport(key([expected()]), report({ scheduled: [got(patch)] })).wrong).toHaveLength(1);
    }
    expect(scoreReport(key([expected()]), report({ conditional: [got({ kind: "conditional" })] })).wrong).toHaveLength(1);
  });

  it("counts an accepted charge that isn't in the key, or a second copy, as invented", () => {
    const pool = got({ name: "Pool fee", category: "amenity", citation: cited("9"), amount: { type: "dollars", value: 45 } });
    expect(scoreReport(key([expected()]), report({ scheduled: [got(), pool, got({ name: "Trash again" })] })).invented).toEqual(["Pool fee", "Trash again"]);
  });

  it("notes a wrong clause without calling the charge missed", () => {
    expect(scoreReport(key([expected()]), report({ scheduled: [got({ citation: cited("9") })] }))).toMatchObject({
      found: ["Trash fee"], clauses: { right: 0, of: 1 },
    });
  });

  it("wants every clause of a contradiction shown", () => {
    const k = key([expected({ handling: "needs_review", clauses: ["6", "11"] })]);
    expect(scoreReport(k, report({ needsReview: [review()] })).clauses.right).toBe(0);
    const both = review({ clauses: [{ id: "6", label: "", text: "" }, { id: "11", label: "", text: "" }] });
    expect(scoreReport(k, report({ needsReview: [both] })).clauses.right).toBe(1);
  });

  it("tells apart accepting, asking and needs review", () => {
    const right = (e: Partial<ExpectedCharge>, r: Partial<Report>) => scoreReport(key([expected(e)]), report(r)).choices.right;
    expect(right({ handling: "needs_review" }, { needsReview: [review()] })).toBe(1);
    expect(right({ handling: "needs_review" }, { scheduled: [got()] })).toBe(0);
    expect(right({ handling: "accept" }, { needsReview: [review()] })).toBe(0);
    expect(right({ handling: "ask" }, { scheduled: [got()], questions: [asked()] })).toBe(1);
    expect(right({ handling: "ask" }, { scheduled: [got()] })).toBe(0);
    expect(right({ handling: "accept" }, { scheduled: [got()], questions: [asked()] })).toBe(0);
    expect(right({ handling: "accept" }, { scheduled: [got()], questions: [asked({ askedBy: "code" })] })).toBe(1);
  });

  it("doesn't expect a charge the renter's answer rules out, but does expect the question", () => {
    const k = key([expected({ handling: "ask", applies: false })]);
    expect(scoreReport(k, report({ questions: [asked()] }))).toMatchObject({ missed: [], invented: [], choices: { right: 1, of: 1 } });
    expect(scoreReport(k, report())).toMatchObject({ missed: [], choices: { right: 0, of: 1 } });
    expect(scoreReport(k, report({ scheduled: [got()], questions: [asked()] }))).toMatchObject({ invented: ["Trash service"], choices: { right: 0, of: 1 } });
  });

  it("matches the monthly cost to the cent, and wants none when none should be given", () => {
    const cost = (perPerson: number) => ({ available: true, perPerson } as Report["cost"]);
    expect(scoreReport(key([], { monthlyCost: 689.78 }), report({ cost: cost(689.7778) })).costRight).toBe(true);
    expect(scoreReport(key([], { monthlyCost: 689.78 }), report({ cost: cost(689.79) })).costRight).toBe(false);
    expect(scoreReport(key([], { monthlyCost: 689.78 }), report()).costRight).toBe(false);
    expect(scoreReport(key([]), report()).costRight).toBe(true);
    expect(scoreReport(key([]), report({ cost: cost(5) })).costRight).toBe(false);
  });
});
