import { describe, expect, it } from "vitest";
import { renderReport } from "../src/render";
import { fakeClaude, resultsAfter } from "./fake-claude";
import { askRenter, charge, renter, review, unsettled } from "./helpers";

const LEASE = `1. Rent. Tenant shall pay rent of $1,200 per month.

2. Young tenants. Any tenant under 21 shall pay a surcharge of $35 per month.

3. Cleaning. Cleaning is charged under the Fee Schedule, which is available on request.

4. Pest control. Pest control is $5 per month.

5. Services. The monthly pest control charge is $8.`;

const YOUNG = { name: "Under-21 surcharge", clause_id: "2", quote: "a surcharge of $35 per month", amount: 35, category: "other", applies: "depends_on_renter" };
const QUESTION = askRenter({
  question: "Will anyone on the lease be under 21?",
  quote: "Any tenant under 21 shall pay a surcharge of $35 per month",
  charge_name: "Under-21 surcharge",
});

describe("asking the renter", () => {
  it("pauses with the clause and its exact words, then goes on with the answer", async () => {
    const { ask, asked } = renter("Yes, one of us");
    const claude = fakeClaude([[QUESTION], [charge(YOUNG)]]);
    const { report } = await review(LEASE, claude, ask);
    expect(asked).toEqual([{
      question: "Will anyone on the lease be under 21?",
      clause: { id: "2", label: "clause 2" },
      quote: "Any tenant under 21 shall pay a surcharge of $35 per month",
    }]);
    expect(resultsAfter(claude, 0)[0].text).toContain("Yes, one of us");
    expect(report.scheduled.map((c) => c.name)).toEqual(["Under-21 surcharge"]);
    expect(report.questions).toMatchObject([{ question: "Will anyone on the lease be under 21?", answer: "Yes, one of us" }]);
    expect(renderReport(report)).toContain("Yes, one of us");
  });

  it("refuses a question whose clause or quote isn't in the lease, without bothering the renter", async () => {
    const claude = fakeClaude([[askRenter({ clause_id: "12", quote: "a pool" }), askRenter({ quote: "a pool" })]]);
    const { report } = await review(LEASE, claude);
    expect(resultsAfter(claude, 0).map((r) => r.isError)).toEqual([true, true]);
    expect(report.questions).toEqual([]);
  });

  it.each([null, "", "I don't know", "idk", "Not sure."])("takes %j as not knowing, and marks the charge needs review", async (answer) => {
    const { report } = await review(LEASE, fakeClaude([[QUESTION], [charge(YOUNG)]]), renter(answer).ask);
    expect(report.scheduled).toEqual([]);
    expect(report.needsReview).toMatchObject([{ name: "Under-21 surcharge", clauses: [{ label: "clause 2" }] }]);
    expect(report.questions[0].answer).toBeNull();
  });

  it("moves a charge already accepted to needs review when the renter doesn't know", async () => {
    const { report } = await review(LEASE, fakeClaude([[charge({ ...YOUNG, applies: "always" })], [QUESTION]]), renter(null).ask);
    expect(report.scheduled).toEqual([]);
    expect(report.needsReview).toHaveLength(1);
  });

  it("doesn't accept a charge that depends on the renter until they have been asked", async () => {
    const claude = fakeClaude([[charge(YOUNG)]]);
    const { report } = await review(LEASE, claude);
    expect(resultsAfter(claude, 0)[0].text).toContain("ask_renter");
    expect(report.scheduled).toEqual([]);
    expect(report.needsReview.map((c) => c.name)).toEqual(["Under-21 surcharge"]);
  });

  it("doesn't ask the same thing twice", async () => {
    const { ask, asked } = renter("No");
    const claude = fakeClaude([[QUESTION], [QUESTION]]);
    await review(LEASE, claude, ask);
    expect(asked).toHaveLength(1);
    expect(resultsAfter(claude, 1)[0].text).toContain("No");
  });
});

describe("needs review", () => {
  const CLEANING = { name: "Cleaning", category: "other", clause_id: "3", reason: "The Fee Schedule isn't attached, so the amount isn't given." };

  it("holds a charge set out in an unattached document, with the reason and clause", async () => {
    const { report } = await review(LEASE, fakeClaude([[unsettled(CLEANING)]]));
    expect(report.needsReview).toMatchObject([{ name: "Cleaning", reason: CLEANING.reason, clauses: [{ label: "clause 3" }] }]);
    expect(renderReport(report)).toContain("Cleaning is charged under the Fee Schedule");
  });

  it("shows every clause when the lease contradicts itself", async () => {
    const { report } = await review(LEASE, fakeClaude([[unsettled({
      name: "Pest control", category: "pest", clause_id: "4", related_clause_ids: ["5"], reason: "Clause 4 says $5 and clause 5 says $8.",
    })]]));
    const text = renderReport(report);
    expect(text).toContain("Pest control is $5 per month");
    expect(text).toContain("The monthly pest control charge is $8");
  });

  it("takes an accepted charge back out when Claude finds a contradiction later", async () => {
    const pest = { name: "Pest control", category: "pest", clause_id: "4" };
    const { report } = await review(LEASE, fakeClaude([
      [charge({ ...pest, quote: "Pest control is $5 per month", amount: 5 })],
      [unsettled({ ...pest, related_clause_ids: ["5"], reason: "Clause 5 disagrees." })],
    ]));
    expect(report.scheduled).toEqual([]);
    expect(report.needsReview).toHaveLength(1);
  });

  it("needs a reason and a real clause", async () => {
    const claude = fakeClaude([[
      unsettled({ ...CLEANING, reason: " " }),
      unsettled({ ...CLEANING, name: "Pool", clause_id: "9" }),
      unsettled({ ...CLEANING, name: "Gym", related_clause_ids: ["9"] }),
    ]]);
    await review(LEASE, claude);
    expect(resultsAfter(claude, 0).map((r) => r.isError)).toEqual([true, true, true]);
  });
});

describe("a renter's guess", () => {
  const cleaning = { name: "Cleaning", category: "other", clause_id: "3" };
  const ASK = askRenter({ clause_id: "3", quote: "Cleaning is charged under the Fee Schedule", charge_name: "Cleaning" });

  it("is never reported as the lease's amount", async () => {
    const guess = charge({ ...cleaning, quote: "Cleaning is charged under the Fee Schedule", amount: 60, timing: "one_time" });
    const { report } = await review(LEASE, fakeClaude([[ASK], [guess], [guess]]), renter("I think it's $60").ask);
    expect(report.scheduled).toEqual([]);
    expect(report.needsReview.map((c) => c.name)).toEqual(["Cleaning"]);
    expect(JSON.stringify(report.needsReview)).not.toContain("60");
  });

  it("can't slip in through a reason or a name", async () => {
    const claude = fakeClaude([
      [ASK],
      [
        unsettled({ ...cleaning, reason: "The renter says it is $60." }),
        charge({ name: "Rent plus $60 cleaning" }),
      ],
    ]);
    const { report } = await review(LEASE, claude, renter("I think it's $60").ask);
    expect(resultsAfter(claude, 1).map((r) => r.isError)).toEqual([true, true]);
    expect(JSON.stringify([report.scheduled, report.needsReview])).not.toContain("$60");
  });

  it("never lifts needs review", async () => {
    const claude = fakeClaude([
      [unsettled({ ...cleaning, reason: "The Fee Schedule isn't attached." })],
      [ASK],
      [charge(cleaning)],
    ]);
    const { report } = await review(LEASE, claude);
    expect(resultsAfter(claude, 1)[0].isError).toBe(true);
    expect(report.scheduled).toEqual([]);
    expect(report.needsReview).toHaveLength(1);
  });
});
