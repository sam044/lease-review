// Each outcome of each Virginia rule, seen in the finished report.
import { describe, expect, it } from "vitest";
import { renderReport } from "../src/render";
import { fakeClaude, resultsAfter, type Step, type ToolCall } from "./fake-claude";
import { calculateCost, charge, conditional, renter, review, unsettled } from "./helpers";

const RENT = charge({});
const RENT_CLAUSE = "1. Rent. Tenant shall pay rent of $1,200 per month.";

async function rule(id: "deposit_cap" | "late_charge" | "itemization", lease: string, calls: ToolCall[], more: Step[] = [], people = "2") {
  const { report } = await review(lease, fakeClaude([calls, ...more]), renter(people).ask);
  const result = report.rules.find((r) => r.id === id)!;
  return { ...result, text: renderReport(report) };
}

describe("deposit cap, § 55.1-1226(A)", () => {
  const deposit = (amount: string, patch = {}) =>
    charge({ name: "Security deposit", category: "security_deposit", clause_id: "2", quote: `$${amount}`, amount: Number(amount.replace(",", "")), timing: "one_time", ...patch });
  const lease = (amount: string, more = "") => `${RENT_CLAUSE}\n\n2. Deposit. A security deposit of $${amount}.${more}`;

  it("finds no issue at exactly two months' rent", async () => {
    expect((await rule("deposit_cap", lease("2,400"), [RENT, deposit("2,400")])).outcome).toBe("no_issue_found");
  });

  it("raises an issue a dollar above it, citing the statute and the clause", async () => {
    const r = await rule("deposit_cap", lease("2,401"), [RENT, deposit("2,401")]);
    expect(r.outcome).toBe("issue");
    expect(r.citations.map((c) => c.label)).toContain("clause 2");
    expect(r.text).toContain("https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1226/");
  });

  it("adds up deposits however they are named", async () => {
    const pet = charge({ name: "Pet deposit", category: "pet", clause_id: "3", quote: "pet deposit of $300", amount: 300, timing: "one_time" });
    const r = await rule("deposit_cap", lease("2,400", "\n\n3. Pets. A pet deposit of $300."), [RENT, deposit("2,400"), pet]);
    expect(r.outcome).toBe("issue");
  });

  it("only notes it when an optional deposit would take the total over", async () => {
    const pet = charge({ name: "Pet deposit", category: "pet", clause_id: "3", quote: "pet deposit of $300", amount: 300, timing: "one_time", applies: "renter_chooses" });
    const r = await rule("deposit_cap", lease("2,400", "\n\n3. Pets. A pet deposit of $300."), [RENT, deposit("2,400"), pet]);
    expect(r.outcome).toBe("note");
  });

  it("compares a deposit for each person with the rent for the home", async () => {
    // 1,300 x 2 people = 2,600, over 2,400
    const term = "\n\n3. Term. twelve (12) months.";
    const r = await rule("deposit_cap", lease("1,300", term), [RENT, deposit("1,300", { basis: "per_person" }), calculateCost({ clause_id: "3" })]);
    expect(r.outcome).toBe("issue");
  });

  it("can't tell without a settled rent or deposit", async () => {
    expect((await rule("deposit_cap", lease("2,401"), [deposit("2,401")])).outcome).toBe("cant_tell");
    const open = unsettled({ name: "Deposit", category: "security_deposit", clause_id: "2", reason: "It isn't clear." });
    expect((await rule("deposit_cap", lease("500"), [RENT, open])).outcome).toBe("cant_tell");
  });

  it("finds no issue when there is no deposit", async () => {
    expect((await rule("deposit_cap", RENT_CLAUSE, [RENT])).outcome).toBe("no_issue_found");
  });
});

describe("late charge, § 55.1-1204(E)", () => {
  const check = (words: string, patch: Record<string, unknown>) =>
    rule("late_charge", `${RENT_CLAUSE}\n\n2. Late rent. ${words}`, [
      RENT, conditional({ name: "Late charge", category: "late_charge", clause_id: "2", trigger: "Rent is late", quote: words, ...patch }),
    ]);
  const LIMIT = "or 10% of the remaining balance, whichever is less";

  it("raises an issue above 10% of rent", async () => {
    expect((await check("A late charge of $121 applies.", { amount: 121 })).outcome).toBe("issue");
    expect((await check(`A late charge of 12% of rent ${LIMIT}.`, { amount: 12, amount_type: "percent_of_rent" })).outcome).toBe("issue");
    expect((await check("A late charge of 15% of the unpaid balance.", { amount: 15, amount_type: "percent_of_balance" })).outcome).toBe("issue");
  });

  it("gives a softer note at exactly 10% when the remaining balance doesn't limit it", async () => {
    const r = await check("A late charge of $120 applies.", { amount: 120 });
    expect(r.outcome).toBe("note");
    expect(r.explanation).toContain("balance");
    expect((await check("A late charge of 10% of the monthly rent.", { amount: 10, amount_type: "percent_of_rent" })).outcome).toBe("note");
  });

  it("finds no issue at exactly 10% when the remaining balance limits it too", async () => {
    expect((await check(`A late charge of $120 ${LIMIT}.`, { amount: 120 })).outcome).toBe("no_issue_found");
    expect((await check("The lesser of $100 or ten percent (10%) of the balance due.", { amount: 100 })).outcome).toBe("no_issue_found");
    expect((await check("A late charge of 10% of the unpaid balance.", { amount: 10, amount_type: "percent_of_balance" })).outcome).toBe("no_issue_found");
  });

  it("isn't satisfied by a limit above 10% of the balance", async () => {
    expect((await check("The lesser of $100 or 50% of the balance due.", { amount: 100 })).outcome).toBe("note");
  });

  it("notes a daily charge that can grow past the cap", async () => {
    expect((await check("A late charge of $10 per day.", { amount: 10, timing: "per_day" })).outcome).toBe("note");
  });

  it("notes separate late charges that pass the cap together", async () => {
    const lease = `${RENT_CLAUSE}\n\n2. Late rent. $100 on the 6th and $50 on the 15th, up to 10% of the balance.`;
    const late = (name: string, quote: string, amount: number) => conditional({ name, category: "late_charge", clause_id: "2", trigger: "Rent is late", quote, amount });
    expect((await rule("late_charge", lease, [RENT, late("First late charge", "$100 on the 6th", 100), late("Second late charge", "$50 on the 15th", 50)])).outcome).toBe("note");
  });

  it("can't tell when the rent or the charge needs review", async () => {
    const words = "A late charge of $50 applies.";
    const late = conditional({ name: "Late charge", category: "late_charge", clause_id: "2", trigger: "Rent is late", quote: words, amount: 50 });
    expect((await rule("late_charge", `${RENT_CLAUSE}\n\n2. ${words}`, [late])).outcome).toBe("cant_tell");
    const open = unsettled({ name: "Late charge", category: "late_charge", clause_id: "2", reason: "The amount isn't given." });
    expect((await rule("late_charge", `${RENT_CLAUSE}\n\n2. Late charges apply.`, [RENT, open])).outcome).toBe("cant_tell");
  });

  it("finds no issue when the lease has no late charge", async () => {
    expect((await rule("late_charge", RENT_CLAUSE, [RENT])).outcome).toBe("no_issue_found");
  });
});

describe("itemization, § 55.1-1204.1", () => {
  const STATEMENT = "No additional security deposits or rent shall be charged unless they are listed below or incorporated into this agreement by way of a separate addendum after execution of this rental agreement.";
  const LIST = "- Security deposit: $1,000\n- Rent: $1,200 per month\n- Admin fee: $75";
  const REST = "1. Rent. Tenant shall pay rent of $1,200 per month.\n\n2. Deposit. A security deposit of $1,000 and an admin fee of $75 are due at signing.";
  const CALLS = [
    RENT,
    charge({ name: "Security deposit", category: "security_deposit", clause_id: "2", quote: "A security deposit of $1,000", amount: 1000, timing: "one_time" }),
    charge({ name: "Admin fee", category: "admin", clause_id: "2", quote: "an admin fee of $75", amount: 75, timing: "one_time" }),
  ];
  const itemization = (lease: string, calls = CALLS) => rule("itemization", lease, calls);

  it("finds no issue when the statement and the full list open the lease", async () => {
    const r = await itemization(`Page 1\n${STATEMENT}\n\n${LIST}\n\n${REST}`);
    expect(r.outcome).toBe("no_issue_found");
  });

  it("raises an issue when the statement is missing", async () => {
    const r = await itemization(`Page 1\n${LIST}\n\n${REST}`);
    expect(r.outcome).toBe("issue");
    expect(r.explanation).toContain("statement");
    expect(r.citations.length).toBeGreaterThan(0);
  });

  it("raises an issue when the list starts after the first page", async () => {
    expect((await itemization(`Page 1\nWelcome.\n\nPage 2\n${STATEMENT}\n\n${LIST}\n\n${REST}`)).outcome).toBe("issue");
    expect((await itemization(`Page 1\n${STATEMENT}\n\nPage 2\n${LIST}\n\n${REST}`)).outcome).toBe("issue");
  });

  it("raises an issue when the statement isn't immediately above the list", async () => {
    expect((await itemization(`Page 1\n${STATEMENT}\n\nThe parties agree as follows.\n\n${LIST}\n\n${REST}`)).outcome).toBe("issue");
  });

  it("raises an issue when the list leaves out the rent or the deposit", async () => {
    const r = await itemization(`Page 1\n${STATEMENT}\n\n- Rent: $1,200\n- Admin fee: $75\n\nParties.\n\n${REST}`);
    expect(r.outcome).toBe("issue");
    expect(r.explanation).toContain("Security deposit");
  });

  it("only notes another one-time charge that isn't listed, since it may not be due at the start", async () => {
    const r = await itemization(`Page 1\n${STATEMENT}\n\n- Security deposit: $1,000\n- Rent: $1,200\n\nParties.\n\n${REST}`);
    expect(r.outcome).toBe("note");
  });

  it("can't tell when pages are unknown, whether or not the statement is there", async () => {
    expect((await itemization(`${STATEMENT}\n\n${LIST}\n\n${REST}`)).outcome).toBe("cant_tell");
    expect((await itemization(REST)).outcome).toBe("cant_tell");
  });

  it("can't tell when the rent needs review", async () => {
    const calls = [unsettled({ clause_id: "1", reason: "It isn't clear." }), ...CALLS.slice(1)];
    expect((await itemization(`Page 1\n${STATEMENT}\n\n${LIST}\n\n${REST}`, calls)).outcome).toBe("cant_tell");
  });
});

describe("all rules", () => {
  it("are run by code even if Claude never asks, and Claude can only trigger them", async () => {
    const claude = fakeClaude([[RENT, ["check_virginia_rules", {}], ["check_virginia_rules", { outcome: "no issue" }]]]);
    const { report } = await review(RENT_CLAUSE, claude);
    expect(report.rules).toHaveLength(3);
    expect(resultsAfter(claude, 0).map((r) => r.isError)).toEqual([false, false, true]);
  });

  it("never turn an unfinished review into a pass", async () => {
    const { report } = await review(RENT_CLAUSE, fakeClaude([[RENT], { stop: "refusal" }]));
    expect(report.rules.map((r) => r.outcome)).toEqual(["cant_tell", "cant_tell", "cant_tell"]);
  });

  it("are worded as questions and say they aren't legal advice", async () => {
    const { report } = await review(RENT_CLAUSE, fakeClaude([[RENT]]));
    expect(renderReport(report)).toContain("not legal advice");
    expect(renderReport(report)).not.toMatch(/illegal|violat/i);
  });
});
