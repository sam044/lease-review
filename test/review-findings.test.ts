// Leases and answers that once misled the report.
import { describe, expect, it } from "vitest";
import { fakeClaude, resultsAfter } from "./fake-claude";
import { askRenter, calculateCost, charge, conditional, renter, review, unsettled } from "./helpers";

const RENT_AND_TERM = "1. Rent. Tenant shall pay rent of $1,200 per month.\n\n2. Term. twelve (12) months.";

describe("a refused charge", () => {
  it("isn't dropped when another charge in the same clause is accepted", async () => {
    const lease = "1. Fees. An administration fee of $200 and a move-in fee of $150 are due at signing.";
    const once = { category: "admin", timing: "one_time" };
    const { report } = await review(lease, fakeClaude([[
      charge({ ...once, name: "Administration fee", quote: "admin fee of $200", amount: 200 }),
      charge({ ...once, name: "Move-in fee", quote: "a move-in fee of $150", amount: 150 }),
    ]]));
    expect(report.scheduled.map((c) => c.name)).toEqual(["Move-in fee"]);
    expect(report.needsReview.map((c) => c.name)).toEqual(["Administration fee"]);
  });
});

describe("a charge refused twice", () => {
  const late = { category: "late_charge", trigger: "Rent is late" };
  const bad = conditional({ ...late, name: "Late charge", quote: "$25 fee", amount: 25 });
  const daily = conditional({ ...late, name: "Daily late charge", quote: "$5 per day", amount: 5, timing: "per_day" });
  it.each([["before", [daily, bad, bad]], ["after", [bad, bad, daily]]])(
    "doesn't take out a similar charge properly recorded %s it", async (_, calls) => {
      const { report } = await review("1. Late rent. $25, then $5 per day.", fakeClaude([calls]));
      expect(report.conditional.map((c) => c.name)).toEqual(["Daily late charge"]);
      expect(report.needsReview.map((c) => c.name)).toEqual(["Late charge"]);
    });
});

describe("a late charge that only mentions a balance", () => {
  const outcome = async (words: string, patch: Record<string, unknown>) => {
    const { report } = await review(`${RENT_AND_TERM}\n\n3. Late. ${words}`, fakeClaude([[
      charge({}), conditional({ name: "Late charge", category: "late_charge", clause_id: "3", trigger: "Rent is late", quote: words, ...patch }),
    ]]));
    return report.rules.find((r) => r.id === "late_charge")!.outcome;
  };
  it("isn't taken as limited by it", async () => {
    const greater = "If rent is more than 5 days late, the greater of $50 or 10% of the unpaid balance is due.";
    expect(await outcome(greater, { amount: 50 })).toBe("note");
    expect(await outcome(greater, { amount: 10, amount_type: "percent_of_balance" })).toBe("note");
    expect(await outcome("$50 or 10% of the monthly rent, whichever is less, applies if any rent remains unpaid.", { amount: 50 })).toBe("note");
  });
  it("still passes when it is", async () => {
    expect(await outcome("$50, not to exceed ten percent (10%) of the amount still owed.", { amount: 50 })).toBe("no_issue_found");
  });
});

describe("the number of people", () => {
  const cost = async (...answers: (string | null)[]) =>
    (await review(RENT_AND_TERM, fakeClaude([[charge({}), calculateCost()]]), renter(...answers).ask)).report.cost;

  it.each(["me and 2 roommates", "I have 1 roommate", "2 or 3"])("is asked for again after %j", async (answer) => {
    expect(await cost(answer, "3")).toMatchObject({ perPerson: 400 });
  });
  it.each(["3", "three", "3 people", "there are 3 of us", "3 in total."])("is read from %j", async (answer) => {
    expect(await cost(answer)).toMatchObject({ perPerson: 400 });
  });
});

describe("ways of not knowing", () => {
  it.each(["no clue", "I don't really know", "I have no idea", "I don’t know", "maybe"])("include %j", async (answer) => {
    const lease = `${RENT_AND_TERM}\n\n3. Parking. Optional parking is $50 per month.\n\n4. Under 21. Tenants under 21 pay $35 per month.`;
    const young = { name: "Under-21 surcharge", category: "other", clause_id: "4" };
    const { report } = await review(lease, fakeClaude([
      [askRenter({ question: "Is anyone under 21?", clause_id: "4", quote: "Tenants under 21 pay $35 per month", charge_name: young.name })],
      [
        charge({}),
        charge({ ...young, quote: "$35 per month", amount: 35, applies: "depends_on_renter" }),
        charge({ name: "Parking", category: "parking", clause_id: "3", quote: "$50 per month", amount: 50, applies: "renter_chooses" }),
        calculateCost(),
      ],
    ]), renter(answer, "1", answer).ask);
    expect(report.scheduled.map((c) => c.name)).toEqual(["Rent"]);
    expect(report.needsReview.map((c) => c.name)).toEqual(["Under-21 surcharge", "Parking"]);
  });
});

describe("a needs review charge under a slightly different name", () => {
  const LEASE = `${RENT_AND_TERM}\n\n3. Trash. Trash removal is $25 per month.\n\n4. Services. The trash fee is $30.`;
  const accepted = charge({ name: "Trash removal", category: "trash", clause_id: "3", quote: "Trash removal is $25 per month", amount: 25 });
  const contradiction = unsettled({ name: "Trash fee", category: "trash", clause_id: "3", related_clause_ids: ["4"], reason: "Two amounts are given." });

  it.each([["after", [accepted, contradiction]], ["before", [contradiction, accepted]]])(
    "stays out of the total when recorded %s the accepted one", async (_, calls) => {
      const { report } = await review(LEASE, fakeClaude([[charge({}), ...calls, calculateCost()]]), renter("1").ask);
      expect(report.scheduled.map((c) => c.name)).toEqual(["Rent"]);
      expect(report.needsReview).toHaveLength(1);
      expect(report.cost).toMatchObject({ perPerson: 1200 });
    });
});

describe("a charge the lease puts on each resident", () => {
  const LEASE = "1. Rent. Each resident shall pay rent of $815 per month.\n\n2. Term. twelve (12) months.";
  const rent = { quote: "Each resident shall pay rent of $815 per month", amount: 815 };

  it("isn't split between the people sharing", async () => {
    const claude = fakeClaude([
      [charge({ ...rent, basis: "per_unit" })],
      [charge({ ...rent, basis: "per_person" }), calculateCost()],
    ]);
    const { report } = await review(LEASE, claude);
    expect(resultsAfter(claude, 0)[0]).toMatchObject({ isError: true, text: expect.stringContaining("each resident") });
    expect(report.cost).toMatchObject({ perPerson: 815 });
  });
  it("needs review when that isn't put right", async () => {
    const wrong = charge({ ...rent, basis: "per_unit" });
    const { report } = await review(LEASE, fakeClaude([[wrong], [wrong], [calculateCost()]]));
    expect(report.scheduled).toEqual([]);
    expect(report.needsReview.map((c) => c.name)).toEqual(["Rent"]);
  });
  it.each(["Rent, per tenant: $815", "$815 for each occupant", "Each student agrees to pay $815"])("is recognised in %j", async (quote) => {
    const claude = fakeClaude([[charge({ quote, amount: 815 })]]);
    await review(`1. ${quote}.`, claude);
    expect(resultsAfter(claude, 0)[0].isError).toBe(true);
  });
  it.each([
    "Rent is $2,400 per month. Each tenant is liable for the whole amount.",
    "The tenants, jointly, and each tenant shall pay $2,400 per month.",
  ])("isn't seen in %j", async (quote) => {
    const claude = fakeClaude([[charge({ quote, amount: 2400 })]]);
    await review(`1. ${quote}`, claude);
    expect(resultsAfter(claude, 0)[0].isError).toBe(false);
  });
});

describe("numbers that aren't the charge's amount", () => {
  it("are refused", async () => {
    const lease = "1. Parking. A parking fee set out in Schedule 12 is due.\n\n2. Repairs. A 15% administrative markup applies to the cost of any repair.";
    const claude = fakeClaude([[
      charge({ name: "Parking", category: "parking", quote: "parking fee set out in Schedule 12", amount: 12 }),
      conditional({ name: "Markup", category: "other", clause_id: "2", trigger: "A repair is needed", quote: "A 15% administrative markup applies to the cost of any repair", amount: 15, amount_type: "percent_of_rent" }),
    ]]);
    await review(lease, claude);
    expect(resultsAfter(claude, 0).map((r) => r.isError)).toEqual([true, true]);
  });
});

describe("where a citation points", () => {
  const cited = async (lease: string, clause_id: string) => {
    const { report } = await review(lease, fakeClaude([[charge({ name: "Parking", category: "parking", clause_id, quote: "Parking is $40", amount: 40 })]]));
    return report.scheduled[0]?.citation;
  };

  it("is page 1 for text above a \"Page 1\" header", async () => {
    expect((await cited("My Lease\n\nPage 1 of 2\n1. Parking is $40.\n\nPage 2 of 2\n2. Term.", "1")).page).toBe(1);
  });
  it("has no page when the markers could be headers or footers", async () => {
    expect((await cited("My Lease\n\nPage 1\n1. Parking is $40.\n\nPage 2\n2. Term.", "1")).page).toBeNull();
  });
  it("stays in the main lease after a list of attachments", async () => {
    for (const gap of ["\n", "\n\n"]) {
      const lease = ["1. Rent.", "2. Attachments:", "Exhibit A - Map", "Exhibit B - Rules", "3. Parking is $40."].join(gap);
      expect((await cited(lease, "3")).label).toBe("clause 3");
    }
  });
  it("names an addendum whose title is plain text", async () => {
    expect((await cited("1. Rent.\n\nParking Addendum\n\n1. Parking is $40.", "Parking Addendum / 1")).label).toBe("Parking Addendum, clause 1");
  });
});

describe("tool results", () => {
  it("carry the clause and exact words behind charges, cost and rules", async () => {
    const claude = fakeClaude([[charge({}), calculateCost(), ["check_virginia_rules", {}]]]);
    await review(`${RENT_AND_TERM}\n\n3. Deposit. A deposit of $500.`, fakeClaude([]));
    await review(RENT_AND_TERM, claude, renter("1").ask);
    const [recorded, cost] = resultsAfter(claude, 0);
    expect(recorded.text).toContain('clause 1: "$1,200 per month"');
    expect(cost.text).toContain('clause 2: "twelve (12) months"');
  });
});
