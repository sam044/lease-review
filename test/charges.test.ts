import { describe, expect, it } from "vitest";
import { fakeClaude, resultsAfter } from "./fake-claude";
import { charge, review } from "./helpers";

const LEASE = `1. Rent. Tenant shall pay rent of $1,200 per month.

2. Trash. Tenant shall pay a trash fee of twenty-five dollars each month.`;

describe("recording charges", () => {
  it("reports a charge with its clause and the lease's exact words", async () => {
    const { report } = await review(LEASE, fakeClaude([[charge({})]]));
    expect(report.complete).toBe(true);
    expect(report.scheduled).toHaveLength(1);
    expect(report.scheduled[0]).toMatchObject({
      name: "Rent",
      amount: { type: "dollars", value: 1200 },
      timing: "monthly",
      citation: { clauseId: "1", quote: "$1,200 per month" },
    });
  });
});

describe("refusing charges", () => {
  const refused = async (patch: Record<string, unknown>, lease = LEASE) => {
    const claude = fakeClaude([[charge(patch)]]);
    const { report } = await review(lease, claude);
    expect(report.scheduled).toEqual([]);
    expect(resultsAfter(claude, 0)[0].isError).toBe(true);
    return { reason: resultsAfter(claude, 0)[0].text, report };
  };

  it("refuses a clause that doesn't exist", async () => {
    expect((await refused({ clause_id: "9" })).reason).toContain('no clause "9"');
  });

  it("refuses words that aren't in the cited clause, even if they are elsewhere in the lease", async () => {
    expect((await refused({ clause_id: "2" })).reason).toContain("not in clause 2");
  });

  it("refuses a real quote carrying a different amount", async () => {
    expect((await refused({ amount: 1250 })).reason).toContain("amount is not in the quoted words");
  });

  it("refuses a quote cut off partway through a number", async () => {
    expect((await refused({ quote: "rent of $1", amount: 1 })).reason).toContain("not in clause 1");
    expect((await refused({ quote: "200 per month", amount: 200 })).reason).toContain("not in clause 1");
  });

  it("refuses a percentage or a number of days passed off as dollars", async () => {
    const lease = "1. Late rent. After 5 days a charge of 8% applies.";
    await refused({ quote: "After 5 days a charge of 8% applies", amount: 5 }, lease);
    await refused({ quote: "After 5 days a charge of 8% applies", amount: 8 }, lease);
  });

  it("refuses a quote whose words and digits disagree", async () => {
    const lease = "1. Rent is one thousand two hundred dollars ($1,250) per month.";
    const { reason } = await refused(
      { quote: "one thousand two hundred dollars ($1,250) per month", amount: 1250 }, lease);
    expect(reason).toContain("one amount in words and another in digits");
  });

  it("refuses input that doesn't fit the tool's schema", async () => {
    expect((await refused({ timing: "weekly" })).reason).toContain("Invalid input");
    expect((await refused({ surprise: true })).reason).toContain("Invalid input");
  });

  it("accepts a corrected charge after one refusal", async () => {
    const { report } = await review(LEASE, fakeClaude([[charge({ amount: 1250 })], [charge({})]]));
    expect(report.scheduled.map((c) => c.amount.value)).toEqual([1200]);
    expect(report.needsReview).toEqual([]);
  });

  it("marks a charge needs review after a second refusal, with the reason and without the refused amount", async () => {
    const claude = fakeClaude([
      [charge({ name: "$95 Pool fee", amount: 95 })],
      [charge({ name: "$95 Pool fee", amount: 95 })],
      [charge({ name: "Pool fee" })],
    ]);
    const { report } = await review(LEASE, claude);
    expect(report.scheduled).toEqual([]);
    expect(report.needsReview).toHaveLength(1);
    expect(report.needsReview[0].name).toBe("Pool fee");
    expect(report.needsReview[0].reason).toContain("amount is not in the quoted words");
    expect(report.needsReview[0].clauses[0].label).toBe("clause 1");
    expect(JSON.stringify(report)).not.toContain("95");
  });

  it("doesn't hide a charge that was refused once and then dropped", async () => {
    const { report } = await refused({ name: "Pool fee", category: "amenity", amount: 95 });
    expect(report.needsReview.map((c) => c.name)).toEqual(["Pool fee"]);
  });
});

describe("accepting charges", () => {
  it("accepts an amount written in words", async () => {
    const { report } = await review(LEASE, fakeClaude([[charge({
      name: "Trash fee", category: "trash", clause_id: "2", quote: "a trash fee of twenty-five dollars each month", amount: 25,
    })]]));
    expect(report.scheduled[0].amount.value).toBe(25);
  });

  it("forgives quote marks, dashes, emphasis and line breaks, and shows the lease's own characters", async () => {
    const lease = "1. **Rent.** Tenant’s rent —\nthe “Rent” — is **$1,200** per month.";
    const { report } = await review(lease, fakeClaude([[charge({ quote: `Tenant's rent - the "Rent" - is $1,200 per month` })]]));
    expect(report.scheduled[0].citation.quote).toBe("Tenant’s rent — the “Rent” — is **$1,200** per month");
  });

  it("lists a charge once when it is recorded twice", async () => {
    const { report } = await review(LEASE, fakeClaude([[charge({}), charge({ name: "Monthly rent" })]]));
    expect(report.scheduled).toHaveLength(1);
  });

  it("keeps an accepted charge when a later, sloppier copy of it is refused", async () => {
    const bad = charge({ amount: 1250 });
    const { report } = await review(LEASE, fakeClaude([[charge({})], [bad], [bad]]));
    expect(report.scheduled).toHaveLength(1);
    expect(report.needsReview).toEqual([]);
  });

  it("lists a refused charge once however often it is tried again", async () => {
    const bad = charge({ name: "$95 Pool fee", amount: 95 });
    const { report } = await review(LEASE, fakeClaude([[bad], [bad], [bad]]));
    expect(report.needsReview).toHaveLength(1);
  });

  it("marks a charge needs review when the lease gives it two amounts, and shows both clauses", async () => {
    const lease = `${LEASE}\n\n3. Payment. Rent of $1,300 is due on the first.`;
    const { report } = await review(lease, fakeClaude([[
      charge({}),
      charge({ clause_id: "3", quote: "Rent of $1,300", amount: 1300 }),
    ]]));
    expect(report.scheduled).toEqual([]);
    expect(report.needsReview[0].clauses.map((c) => c.label)).toEqual(["clause 1", "clause 3"]);
  });
});
