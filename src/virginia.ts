// Three Virginia rules, decided by code from recorded charges and clauses.
// Statutes read on law.lis.virginia.gov on 2026-12-26. Results are worded as
// questions to raise: they never accuse a landlord or give legal advice.
import { inDollars, settledRent } from "./amounts";
import type { Citation } from "./citations";
import type { Clause } from "./clauses";
import type { Charge, Ledger } from "./ledger";
import { dollars, numbersIn, sameAmount } from "./text";

export const OUTCOMES = ["issue", "note", "no_issue_found", "cant_tell"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export interface RuleResult {
  id: "deposit_cap" | "late_charge" | "itemization";
  title: string;
  outcome: Outcome;
  explanation: string;
  statute: { label: string; url: string };
  citations: Citation[];
}

type Finding = Pick<RuleResult, "outcome" | "explanation"> & { citations?: Citation[] };

const statute = (section: string, part = "") => ({
  label: `Va. Code § ${section}${part}`,
  url: `https://law.lis.virginia.gov/vacode/title55.1/chapter12/section${section}/`,
});

const RULES: { id: RuleResult["id"]; title: string; statute: RuleResult["statute"]; check: (ledger: Ledger) => Finding }[] = [
  { id: "deposit_cap", title: "Security deposit limit", statute: statute("55.1-1226", "(A)"), check: depositCap },
  { id: "late_charge", title: "Late charge limit", statute: statute("55.1-1204", "(E)"), check: lateCharge },
  { id: "itemization", title: "First-page list of charges", statute: statute("55.1-1204.1"), check: itemization },
];

export function checkVirginiaRules(ledger: Ledger, complete: boolean): RuleResult[] {
  return RULES.map(({ check, ...rule }) => {
    const { citations = [], ...finding } = check(ledger);
    const result = { ...rule, ...finding, citations };
    return complete || result.outcome === "issue"
      ? result
      : { ...result, outcome: "cant_tell", explanation: "The review didn't finish, so this couldn't be checked." };
  });
}

// What a charge comes to on the same footing as the rent: for the whole home,
// or for one person. Null when that depends on a number nobody has given.
function besideRent(charge: Charge, rent: Charge, ledger: Ledger): number | null {
  const amount = inDollars(charge, ledger);
  if (amount === null) return null;
  if (charge.basis === rent.basis || charge.amount.type !== "dollars") return amount;
  if (ledger.people === null) return null;
  return charge.basis === "per_person" ? amount * ledger.people : amount / ledger.people;
}

const NO_RENT: Finding = {
  outcome: "cant_tell",
  explanation: "The limit depends on the monthly rent, which the lease doesn't settle.",
};

// --- Deposit cap ---

const isDeposit = (c: { name: string; category: string }) =>
  c.category === "security_deposit" ||
  (/\bdeposit\b/i.test(c.name) && !/\b(?:holding|application|reservation|waiver|insurance)\b/i.test(c.name));

function depositCap(ledger: Ledger): Finding {
  const deposits = ledger.charges.filter((c) => isDeposit(c) && c.quantity !== 0);
  const unsettled = ledger.needsReview.some(isDeposit);
  if (!deposits.length && !unsettled) return { outcome: "no_issue_found", explanation: "No security deposit was found in the lease." };
  const citations = deposits.map((c) => c.citation);
  const rent = settledRent(ledger);
  if (rent?.timing !== "monthly") return { ...NO_RENT, citations };

  const cap = rent.amount.value * 2;
  const amounts = deposits.map((c) => ({
    amount: besideRent(c, rent, ledger),
    certain: c.kind === "scheduled" && (!c.optional || (c.quantity ?? 0) > 0),
    count: c.quantity ?? 1,
  }));
  const sum = (some: typeof amounts) => some.reduce((total, d) => total + (d.amount ?? 0) * d.count, 0);
  const certain = sum(amounts.filter((d) => d.certain));
  const possible = sum(amounts);
  const limit = `two months' rent (${dollars(cap)})`;
  if (certain > cap + 0.005) {
    return {
      outcome: "issue",
      explanation: `The deposits come to ${dollars(certain)}, more than ${limit}. Virginia limits security deposits, whatever they are called, to two months' rent. Ask how the deposit was worked out.`,
      citations,
    };
  }
  if (unsettled || amounts.some((d) => d.amount === null)) {
    return { outcome: "cant_tell", explanation: "At least one deposit's amount isn't settled, so the total can't be compared with two months' rent.", citations };
  }
  if (possible > cap + 0.005) {
    return {
      outcome: "note",
      explanation: `With every optional or conditional deposit, the total could reach ${dollars(possible)}, more than ${limit}. Ask whether they would all be held together.`,
      citations,
    };
  }
  return { outcome: "no_issue_found", explanation: `The deposits come to ${dollars(possible)}, within ${limit}.`, citations };
}

// --- Late charge ---

const isLate = (c: { name: string; category: string }) => c.category === "late_charge" || /\blate\b/i.test(c.name);

// Whether the clause also holds the charge to 10% or less of what is still owed.
function limitedByBalance(charge: Charge, clauses: Clause[]): boolean {
  const text = clauses.find((c) => c.id === charge.citation.clauseId)!.text;
  if (/\b(?:greater|higher|larger) of\b|\bwhichever is (?:greater|higher|larger|more)\b/i.test(text)) return false;
  if (charge.amount.type === "percent_of_balance") return charge.amount.value <= 10;
  if (!/\b(?:(?:lesser|lower|smaller) of|whichever is (?:less|lower|smaller)|exceed|(?:no|not|never)(?: be)? (?:more|greater) than|up to|at most|maximum|capped)\b/i.test(text)) return false;
  return numbersIn(text).some((n) => {
    if (n.unit !== "percent" || n.value > 10) return false;
    // What the percentage is of, up to the end of that phrase.
    const of = /^[\s%)]*(?:per\s?cent)?\s*(?:\(\s*\d+(?:\.\d+)?\s*%?\s*\))?\s*of\s+([^,.;]*)/i.exec(text.slice(n.end))?.[1];
    const phrase = of?.split(/\b(?:if|when|where|whichever|or|applies|is|will|shall)\b/i)[0] ?? "";
    return /\b(?:balance|owed|outstanding|unpaid|overdue|past due|amount due)\b/i.test(phrase);
  });
}

function lateCharge(ledger: Ledger): Finding {
  const late = ledger.charges.filter(isLate);
  const unsettled = ledger.needsReview.some(isLate);
  const citations = late.map((c) => c.citation);
  if (!late.length && !unsettled) return { outcome: "no_issue_found", explanation: "No late charge was found in the lease. A landlord can't charge one that the lease doesn't provide for." };

  const rent = settledRent(ledger);
  const cap = rent?.timing === "monthly" ? rent.amount.value * 0.1 : null;
  // Each charge as a share of the cap: 1 is exactly 10% of rent.
  const checked = late.map((c) => {
    if (c.amount.type === "percent_of_balance" || c.amount.type === "percent_of_rent") return { c, share: c.amount.value / 10 };
    const amount = rent && besideRent(c, rent, ledger);
    return { c, share: cap && amount !== null ? amount / cap : null };
  });
  const over = (share: number | null) => share !== null && share > 1 + 1e-6;
  const limit = cap === null ? "10% of the rent" : `10% of the rent (${dollars(cap)})`;
  const LAW = "Virginia limits a late charge to 10% of the rent or 10% of the balance still owed, whichever is less.";

  const above = checked.filter(({ share }) => over(share));
  if (above.length) {
    return {
      outcome: "issue",
      explanation: `${names(above.map(({ c }) => c))} may be above the limit. ${LAW} Ask how it fits within ${limit}.`,
      citations: above.map(({ c }) => c.citation),
    };
  }
  if (unsettled || checked.some(({ share }) => share === null)) {
    return { outcome: "cant_tell", explanation: `A late charge couldn't be compared with ${limit}, because its amount or the rent isn't settled.`, citations };
  }
  const daily = late.filter((c) => c.timing === "per_day");
  if (daily.length) {
    return {
      outcome: "note",
      explanation: `${names(daily)} grows each day, so it could pass the limit. ${LAW} Ask whether it stops at ${limit}.`,
      citations,
    };
  }
  if (over(checked.reduce((total, { share }) => total + share!, 0))) {
    return { outcome: "note", explanation: `The late charges could add up to more than ${limit}. ${LAW} Ask whether more than one can apply to the same payment.`, citations };
  }
  const unlimited = late.filter((c) => !limitedByBalance(c, ledger.clauses));
  if (unlimited.length) {
    return {
      outcome: "note",
      explanation: `${names(unlimited)} is within ${limit}, but the clause doesn't limit it to 10% of the balance still owed. It could be above the limit when only a little is owed. Ask whether it is reduced then.`,
      citations,
    };
  }
  return { outcome: "no_issue_found", explanation: `The late charge is within ${limit} and is also limited by the balance still owed.`, citations };
}

const names = (charges: Charge[]) => charges.map((c) => `"${c.name}"`).join(" and ");

// --- First-page itemization ---

export const REQUIRED_STATEMENT =
  "No additional security deposits or rent shall be charged unless they are listed below or incorporated into this agreement by way of a separate addendum after execution of this rental agreement.";

// Where a statement ends in a text, comparing words only.
function endOfWords(statement: string, text: string): { start: number; end: number } | null {
  const pattern = (statement.match(/[a-z]+/gi) ?? []).join("[^a-z0-9]+");
  const m = new RegExp(`\\b${pattern}\\b[^a-z0-9\\n]*`, "i").exec(text);
  return m && { start: m.index, end: m.index + m[0].length };
}

const lineAt = (text: string, position: number) => text.slice(0, position).split("\n").length - 1;

function itemization(ledger: Ledger): Finding {
  const { clauses } = ledger;
  const LAW = "Virginia leases must begin a list of the deposit, the rent and one-time charges on the first page, right below a set statement that nothing more will be charged unless it is listed.";
  const isRentOrDeposit = (c: { name: string; category: string }) => c.category === "base_rent" || isDeposit(c);
  const mustList = ledger.scheduled.filter((c) => !c.optional && (isRentOrDeposit(c) || c.timing === "one_time"));
  const stated = mustList.map((c) => c.citation);

  const at = clauses.findIndex((c) => endOfWords(REQUIRED_STATEMENT, c.text));
  if (clauses.every((c) => c.page === null)) {
    const seen = at === -1 ? " The statement itself wasn't found on any page, so ask for it." : " The statement is there.";
    return { outcome: "cant_tell", explanation: `The file doesn't show where pages begin, so the first page can't be checked. ${LAW}${seen}`, citations: stated };
  }
  if (at === -1) {
    return { outcome: "issue", explanation: `The required statement seems to be missing. ${LAW} Ask for it to be added.`, citations: stated };
  }

  const found = clauses[at];
  const { start, end } = endOfWords(REQUIRED_STATEMENT, found.text)!;
  const statementPage = found.linePages[lineAt(found.text, start)];
  const cited: Citation = { clauseId: found.id, label: found.label, ours: found.ours, page: statementPage, quote: found.text.slice(start, end).trim() };
  if (statementPage !== 1) {
    return { outcome: "issue", explanation: `The required statement and list don't seem to begin on the first page. ${LAW} Ask for them to be moved there.`, citations: [cited] };
  }

  // The list is what follows the statement, for as long as it gives amounts.
  const rest = found.text.slice(end);
  const list: string[] = [];
  let firstItemPage: number | null = null;
  if (/\$\s?\d/.test(rest)) {
    list.push(rest);
    firstItemPage = found.linePages[lineAt(found.text, end + rest.search(/\$\s?\d/))];
  }
  if (list.length || !rest.trim()) {
    for (const clause of clauses.slice(at + 1)) {
      const first = clause.text.search(/\$\s?\d/);
      if (first === -1) break;
      if (!list.length) firstItemPage = clause.linePages[lineAt(clause.text, first)];
      list.push(clause.text);
    }
  }
  if (!list.length) {
    return { outcome: "issue", explanation: `The required statement doesn't seem to be right above a list of charges. ${LAW} Ask where the list is.`, citations: [cited] };
  }
  if (firstItemPage !== 1) {
    return { outcome: "issue", explanation: `The list of charges doesn't seem to begin on the first page. ${LAW} Ask for it to be moved there.`, citations: [cited] };
  }

  if (!settledRent(ledger) || ledger.needsReview.some(isRentOrDeposit)) {
    return { outcome: "cant_tell", explanation: "The statement and a list are on the first page, but the rent or a deposit isn't settled, so the list can't be checked against them.", citations: [cited] };
  }
  const listed = numbersIn(list.join("\n"));
  const missing = mustList.filter((c) => {
    const amount = inDollars(c, ledger);
    return !listed.some((n) => sameAmount(n.value, c.amount.value) || (amount !== null && sameAmount(n.value, amount)));
  });
  const citations = [cited, ...missing.map((c) => c.citation)];
  if (missing.some(isRentOrDeposit)) {
    return { outcome: "issue", explanation: `The first-page list seems to leave out ${names(missing)}. ${LAW} Ask for a full list.`, citations };
  }
  if (missing.length) {
    return { outcome: "note", explanation: `The first-page list doesn't show ${names(missing)}. It should if the charge is due before the lease starts or with the first rent. Ask when it is due.`, citations };
  }
  return { outcome: "no_issue_found", explanation: "The statement and the list of charges are on the first page.", citations };
}
