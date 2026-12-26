import { describe, expect, it } from "vitest";
import { renderReport } from "../src/render";
import { fakeClaude, resultsAfter, type ToolCall } from "./fake-claude";
import { calculateCost, charge, renter, review, unsettled } from "./helpers";

const LEASE = `1. Rent. Tenant shall pay rent of $1,200 per month.

2. Term. The lease runs for twelve (12) months.

3. Deposit. A security deposit of $1,200 is due at signing.

4. Admin. A one-time administration fee of $120 per tenant is due at signing.

5. Parking. Optional parking is $50 per month for each vehicle.

6. Storage. A storage unit may be rented for $30 per month.

7. Move-out. The security deposit will be returned within 45 days of move-out.

8. Cleaning. Cleaning is charged under the Fee Schedule.`;

const RENT = charge({});
const DEPOSIT = charge({ name: "Security deposit", category: "security_deposit", clause_id: "3", quote: "A security deposit of $1,200 is due at signing", timing: "one_time" });
const ADMIN = charge({ name: "Admin fee", category: "admin", clause_id: "4", quote: "administration fee of $120 per tenant", amount: 120, timing: "one_time", basis: "per_person" });
const PARKING = charge({ name: "Parking", category: "parking", clause_id: "5", quote: "parking is $50 per month for each vehicle", amount: 50, applies: "renter_chooses", charged_per: "vehicle" });
const STORAGE = charge({ name: "Storage unit", category: "other", clause_id: "6", quote: "$30 per month", amount: 30, applies: "renter_chooses" });

const run = (calls: ToolCall[], answers: (string | null)[] = [], lease = LEASE) =>
  review(lease, fakeClaude([calls]), renter(...answers).ask);

describe("monthly cost per person", () => {
  it("adds up every scheduled charge and shows how each contributes", async () => {
    // Two people: 1,200/2 rent + 1,200/2/12 deposit + 120/12 admin = 600 + 50 + 10
    const { report } = await run([RENT, DEPOSIT, ADMIN, calculateCost()], ["2"]);
    expect(report.cost).toMatchObject({ available: true, perPerson: 660, people: 2, months: 12, rent: 600 });
    if (!report.cost.available) throw new Error();
    expect(report.cost.lines.map((l) => [l.name, l.monthly])).toEqual([["Security deposit", 50], ["Admin fee", 10]]);
    const text = renderReport(report);
    expect(text).toContain("$660 per person per month");
    expect(text).toContain("$120 ÷ 12 mo");
  });

  it("asks how many people share the rent, showing the rent clause", async () => {
    const { ask, asked } = renter("three of us");
    const { report } = await review(LEASE, fakeClaude([[RENT, calculateCost()]]), ask);
    expect(asked).toMatchObject([{ clause: { id: "1" }, quote: "$1,200 per month" }]);
    expect(report.cost).toMatchObject({ perPerson: 400 });
    expect(report.questions[0].answer).toBe("three of us");
  });

  it("doesn't ask how many people when every charge is per person", async () => {
    const lease = "1. Rent is $700 per month for each tenant.\n\n2. Term. twelve (12) months.";
    const { report } = await run([charge({ quote: "$700 per month for each tenant", amount: 700, basis: "per_person" }), calculateCost()], [], lease);
    expect(report.cost).toMatchObject({ perPerson: 700, people: null });
  });

  it("asks about optional charges and counts only what the renter needs", async () => {
    // (1,200 + 2 x 50) / 2 people = 650
    const { report } = await run([RENT, PARKING, STORAGE, calculateCost()], ["2", "2 cars", "no"]);
    expect(report.cost).toMatchObject({ perPerson: 650 });
    expect(report.leftOut).toContainEqual({ name: "Storage unit", why: "you don't need it" });
    expect(renderReport(report)).toContain("2 × $50");
  });

  it("asks again once when an answer can't be read, then stops guessing", async () => {
    expect((await run([RENT, calculateCost()], ["a few", "4"])).report.cost).toMatchObject({ perPerson: 300 });
    expect((await run([RENT, calculateCost()], ["a few", "some"])).report.cost).toMatchObject({ available: false });
  });

  it("marks an optional charge needs review when the renter doesn't know", async () => {
    const { report } = await run([RENT, STORAGE, calculateCost()], ["1", null]);
    expect(report.cost).toMatchObject({ perPerson: 1200 });
    expect(report.needsReview.map((c) => c.name)).toEqual(["Storage unit"]);
  });

  it("asks about a charge recorded after the cost was worked out", async () => {
    const claude = fakeClaude([[RENT, calculateCost()], [STORAGE]]);
    const { report } = await review(LEASE, claude, renter("1", "yes").ask);
    expect(report.cost).toMatchObject({ perPerson: 1230 });
  });

  it("spreads yearly charges and converts yearly rent", async () => {
    // 14,400 / 12 + 60 / 12 = 1,205
    const lease = "1. Rent is $14,400 per year. Pest control is $60 per year.\n\n2. Term. twelve (12) months.";
    const { report } = await run([
      charge({ quote: "Rent is $14,400 per year", amount: 14400, timing: "annual" }),
      charge({ name: "Pest control", category: "pest", quote: "$60 per year", amount: 60, timing: "annual" }),
      calculateCost(),
    ], ["1"], lease);
    expect(report.cost).toMatchObject({ perPerson: 1205 });
  });

  it("takes no amounts from Claude", async () => {
    const claude = fakeClaude([[RENT, calculateCost({ rent: 5 })]]);
    await review(LEASE, claude);
    expect(resultsAfter(claude, 0)[1].text).toContain("Invalid input");
  });
});

describe("what stays out of the total", () => {
  it("leaves out needs review charges and says so", async () => {
    const { report } = await run([
      RENT, unsettled({ name: "Cleaning", category: "other", clause_id: "8", reason: "The Fee Schedule isn't attached." }), calculateCost(),
    ], ["1"]);
    expect(report.cost).toMatchObject({ perPerson: 1200 });
    expect(report.leftOut).toEqual([{ name: "Cleaning", why: "needs review" }]);
    expect(renderReport(report)).toContain("Left out");
  });

  const noTotal: [string, ToolCall[], (string | null)[], string][] = [
    ["the rent needs review", [unsettled({ clause_id: "1", reason: "Two amounts." }), calculateCost()], [], "rent needs review"],
    ["no rent was found", [DEPOSIT, calculateCost()], [], "No rent"],
    ["there are several rents", [RENT, charge({ name: "Winter rent" }), calculateCost()], [], "more than one rent"],
    ["the lease length needs review", [RENT, calculateCost({ lease_months: 0, quote: "", reason: "It is month to month." })], [], "month to month"],
    ["the lease length was never given", [RENT], [], "length"],
    ["the number of people isn't known", [RENT, calculateCost()], [null], "how many people"],
  ];
  it.each(noTotal)("gives no total when %s, and says why", async (_, calls, answers, reason) => {
    const { report } = await run(calls, answers);
    expect(report.cost.available).toBe(false);
    expect(renderReport(report)).toContain("No monthly cost");
    expect(JSON.stringify(report.cost)).toContain(reason);
  });

  it("gives no total for an incomplete review", async () => {
    const { report } = await review(LEASE, fakeClaude([[RENT, calculateCost()], { stop: "refusal" }]), renter("1").ask);
    expect(report.cost.available).toBe(false);
  });
});

describe("the lease length", () => {
  const lease = (term: string) => `1. Rent. Tenant shall pay rent of $1,200 per month.\n\n2. Term. ${term}`;
  const months = async (term: string, quote: string, lease_months: number) => {
    const { report } = await run([RENT, calculateCost({ quote, lease_months }), calculateCost({ quote, lease_months })], ["1"], lease(term));
    return report.cost.available ? report.cost.months : null;
  };

  it.each([
    ["One (1) year from signing.", "One (1) year", 12],
    ["From August 15, 2027 to June 14, 2028.", "August 15, 2027 to June 14, 2028", 10],
    ["From the 1st day of August, 2027 through 7/31/2028.", "the 1st day of August, 2027 through 7/31/2028", 12],
  ])("is read from %j", async (term, quote, expected) => {
    expect(await months(term, quote, expected)).toBe(expected);
  });

  it("is refused when it isn't in the quote, or the quote isn't in the clause", async () => {
    expect(await months("Runs 12 months.", "Runs 12 months", 10)).toBeNull();
    expect(await months("Runs 12 months.", "Runs 10 months", 10)).toBeNull();
  });

  it("is refused when the quote gives two lengths", async () => {
    const term = "12 months, from August 1, 2027 to May 31, 2028.";
    expect(await months(term, "12 months, from August 1, 2027 to May 31, 2028", 12)).toBeNull();
  });

  it("needs review when two clauses disagree", async () => {
    const { report } = await run([
      RENT, calculateCost(), calculateCost({ clause_id: "3", quote: "10 months", lease_months: 10 }),
    ], ["1"], `${lease("twelve (12) months.")}\n\n3. End. The lease ends after 10 months.`);
    expect(report.cost.available).toBe(false);
  });
});

describe("refundable deposits", () => {
  it("are labelled where the lease says so, even in another clause", async () => {
    const { report } = await run([charge({
      ...DEPOSIT[1], refund_clause_id: "7", refund_quote: "The security deposit will be returned within 45 days",
    })]);
    expect(report.scheduled[0].refund?.label).toBe("clause 7");
    expect(renderReport(report)).toContain("refundable");
  });

  it("aren't labelled when the lease doesn't say so, or says the opposite", async () => {
    const lease = "1. Pet deposit of $300. The pet deposit is non-refundable.";
    const quote = "The pet deposit is non-refundable";
    const { report } = await run([charge({
      name: "Pet deposit", category: "pet", quote: "Pet deposit of $300", amount: 300, timing: "one_time", refund_clause_id: "1", refund_quote: quote,
    })], [], lease);
    expect(report.scheduled[0].refund).toBeNull();
  });
});
