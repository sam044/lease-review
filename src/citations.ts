// Checks a citation against the lease. Nothing Claude says about a charge is
// accepted until its clause exists, its quote is in that clause, and its amount
// is in that quote.
import type { Amount } from "./amounts";
import type { Clause } from "./clauses";
import { findQuote, numbersIn, oneLine, sameAmount } from "./text";

export interface Citation {
  clauseId: string;
  label: string;
  ours: boolean;
  page: number | null;
  quote: string; // the lease's own characters, not Claude's copy of them
}

export const inWords = (c: Citation) => `${c.label}: "${c.quote}"`;

export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string };
export const refuse = (reason: string) => ({ ok: false, reason }) as const;

export function cite(clauses: Clause[], clauseId: string, quote: string): Checked<Citation> {
  const clause = clauses.find((c) => c.id === clauseId);
  if (!clause) return refuse(`There is no clause "${clauseId}" in this lease.`);
  const span = findQuote(quote, clause.text);
  if (!span) return refuse(`The quoted words are not in ${clause.label}.`);
  const line = clause.text.slice(0, span.start).split("\n").length - 1;
  return {
    ok: true,
    value: {
      clauseId: clause.id,
      label: clause.label,
      ours: clause.ours,
      page: clause.linePages[line],
      quote: oneLine(clause.text.slice(span.start, span.end)),
    },
  };
}

// Whether a text Claude wrote gives a dollar amount or percentage that none of
// the given lease passages contain, such as a figure the renter guessed.
export function addsAnAmount(text: string, passages: string[]): boolean {
  const money = (s: string) => numbersIn(s).filter((n) => n.unit === "dollars" || n.unit === "percent");
  const written = passages.flatMap((p) => numbersIn(p));
  return money(text).some((n) => !written.some((w) => sameAmount(w.value, n.value)));
}

// Whether a quote has each resident pay the amount, so it isn't shared.
export function chargesEachResident(quote: string): boolean {
  const resident = "(?:resident|tenant|person|occupant|roommate|student|lessee|renter|adult)";
  const pays = "(?:(?:shall|must|will|agrees to)\\s+(?:each\\s+)?)?(?:pays?|owes?)";
  return new RegExp(`\\b(?:per|for (?:each|every))\\s+${resident}\\b|\\b(?:each|every)\\s+${resident}\\s+${pays}\\b`, "i").test(quote) &&
    !/\bjoint(?:ly)?\b/i.test(quote);
}

// What comes before a number that names something, such as "Schedule 12" or "May 1".
const NOT_MONEY =
  /(?:\b(?:schedule|exhibit|addendum|appendix|attachment|rider|section|clause|paragraph|article|page|unit|apartment|apt|suite|building|line|item|form|no|number|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?|[§#])\s*$/i;

// Null when the amount is written in the quote; otherwise why it isn't accepted.
export function amountProblem({ type, value }: Amount, quote: string): string | null {
  const numbers = numbersIn(quote);
  const conflict = numbers.some((n, i) => {
    const next = numbers[i + 1];
    return n.words && next && !next.words && !sameAmount(n.value, next.value) &&
      /^\s*(?:(?:dollars|percent)\s*)?\(\s*$/i.test(quote.slice(n.end, next.start));
  });
  if (conflict) return "The quoted words give one amount in words and another in digits.";

  if (type === "percent_of_rent" || type === "percent_of_balance") {
    if (type === "percent_of_balance" && !/\b(?:balance|owed|outstanding|unpaid|overdue|due)\b/i.test(quote)) {
      return "The quoted words don't say the percentage is of the balance owed.";
    }
    if (type === "percent_of_rent" && !/\b(?:rent|rental|monthly (?:payment|installment|amount))\b/i.test(quote)) {
      return "The quoted words don't say the percentage is of the rent.";
    }
    return numbers.some((n) => n.unit === "percent" && sameAmount(n.value, value)) ? null : "The percentage is not in the quoted words.";
  }
  if (type === "months_of_rent") {
    if (!/\brent\b/i.test(quote)) return "The quoted words don't mention rent.";
    const once = /\b(?:an?|full|equal to|same as)\s+(?:the\s+|an?\s+)?(?:full\s+)?(?:monthly rent|month'?s'? rent)/i.test(quote.replace(/’/g, "'"));
    const written = numbers.some((n) =>
      sameAmount(n.value, value) && (n.unit === "months" || /^[\s)]*times\b/i.test(quote.slice(n.end))));
    return written || (once && value === 1) ? null : "The number of months' rent is not in the quoted words.";
  }

  const dollars = numbers.filter((n) => n.unit === "dollars");
  const candidates = dollars.length ? dollars : numbers.filter((n) => n.unit === "none" && !NOT_MONEY.test(quote.slice(0, n.start)));
  return candidates.some((n) => sameAmount(n.value, value)) ? null : "The amount is not in the quoted words.";
}
