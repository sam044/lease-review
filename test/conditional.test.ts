import { describe, expect, it } from "vitest";
import { renderReport } from "../src/render";
import { fakeClaude, resultsAfter } from "./fake-claude";
import { calculateCost, charge, conditional, renter, review } from "./helpers";

const LEASE = `1. Rent. Tenant shall pay rent of $1,200 per month.

2. Term. twelve (12) months.

3. Late rent. Rent not received by the 5th incurs a late charge of ten percent (10%) of the monthly rent.

4. Early termination. A tenant who leaves early shall pay two months' rent.

5. Deposit. The security deposit equals one and one-half (1.5) months' rent.

6. Returned checks. $50 for each returned check.`;

const LATE = conditional({ name: "Late charge", category: "late_charge", clause_id: "3", trigger: "Rent isn't received by the 5th", quote: "a late charge of ten percent (10%) of the monthly rent", amount_type: "percent_of_rent", amount: 10 });
const LEAVE = conditional({ name: "Early termination", category: "other", clause_id: "4", trigger: "You leave before the lease ends", quote: "A tenant who leaves early shall pay two months' rent", amount_type: "months_of_rent", amount: 2 });

describe("conditional charges", () => {
  it("are listed with their trigger, apart from scheduled charges and out of the total", async () => {
    const { report } = await review(LEASE, fakeClaude([[charge({}), LATE, LEAVE, calculateCost()]]), renter("1").ask);
    expect(report.scheduled.map((c) => c.name)).toEqual(["Rent"]);
    expect(report.conditional.map((c) => [c.name, c.trigger, c.dollars])).toEqual([
      ["Late charge", "Rent isn't received by the 5th", 120],
      ["Early termination", "You leave before the lease ends", 2400],
    ]);
    expect(report.cost).toMatchObject({ perPerson: 1200 });
    expect(report.leftOut.map((c) => c.name)).toEqual(["Late charge", "Early termination"]);
  });

  it("show an amount as written and in dollars", async () => {
    const { report } = await review(LEASE, fakeClaude([[charge({}), LATE, LEAVE]]));
    const text = renderReport(report);
    expect(text).toContain("10% of the monthly rent ($120)");
    expect(text).toContain("2 months' rent ($2,400)");
  });

  it("have no dollar figure when the rent isn't settled", async () => {
    const { report } = await review(LEASE, fakeClaude([[LATE]]));
    expect(report.conditional[0].dollars).toBeNull();
  });

  it("need a trigger, and a scheduled charge can't be one that only sometimes falls due", async () => {
    const claude = fakeClaude([[
      conditional({ ...LATE[1], trigger: "" }),
      charge({ name: "Returned check", clause_id: "6", quote: "$50 for each returned check", amount: 50, category: "other", timing: "per_event" }),
      charge({ ...LATE[1], name: "Late rent", kind: "scheduled", timing: "monthly" }),
    ]]);
    await review(LEASE, claude);
    expect(resultsAfter(claude, 0).map((r) => r.isError)).toEqual([true, true, true]);
  });
});

describe("amounts relative to rent", () => {
  it("are refused when the percentage or number of months isn't in the quote", async () => {
    const claude = fakeClaude([[
      conditional({ ...LATE[1], amount: 12 }),
      conditional({ ...LEAVE[1], amount: 3 }),
      conditional({ ...LATE[1], name: "Late in dollars", amount_type: "dollars", amount: 120 }),
      conditional({ ...LATE[1], name: "Late on balance", amount_type: "percent_of_balance" }),
    ]]);
    await review(LEASE, claude);
    expect(resultsAfter(claude, 0).map((r) => r.isError)).toEqual([true, true, true, true]);
  });

  it("count towards the monthly cost in dollars worked out by code", async () => {
    // 1,200 rent + (1.5 x 1,200) / 12 = 1,350
    const { report } = await review(LEASE, fakeClaude([[
      charge({}),
      charge({ name: "Security deposit", category: "security_deposit", clause_id: "5", quote: "one and one-half (1.5) months' rent", amount_type: "months_of_rent", amount: 1.5, timing: "one_time" }),
      calculateCost(),
    ]]), renter("1").ask);
    expect(report.scheduled[1].dollars).toBe(1800);
    expect(report.cost).toMatchObject({ perPerson: 1350 });
  });

  it("read \"equal to one month's rent\" and \"equal to the monthly rent\" as one month", async () => {
    for (const words of ["equal to one month's rent", "equal to the monthly rent"]) {
      const { report } = await review(`1. A deposit ${words} is due.`, fakeClaude([[
        charge({ name: "Deposit", category: "security_deposit", quote: `A deposit ${words}`, amount_type: "months_of_rent", amount: 1, timing: "one_time" }),
      ]]));
      expect(report.scheduled).toHaveLength(1);
    }
  });
});
