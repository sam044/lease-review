import { inDollars } from "./amounts";
import { workOutCost, type Cost } from "./cost";
import type { Charge, Ledger, NeedsReview, Question } from "./ledger";

import { checkVirginiaRules, type RuleResult } from "./virginia";

// A charge with what it comes to in dollars, or null when that isn't known.
export type ReportedCharge = Charge & { dollars: number | null };

export interface Report {
  complete: boolean;
  incompleteReason: string | null;
  cost: Cost;
  leftOut: { name: string; why: string }[]; // of the monthly cost
  scheduled: ReportedCharge[];
  conditional: ReportedCharge[];
  needsReview: NeedsReview[];
  rules: RuleResult[];
  questions: Question[];
}

export function buildReport(ledger: Ledger, incompleteReason: string | null): Report {
  const reported = (kind: Charge["kind"]) =>
    ledger.charges.filter((c) => c.kind === kind).map((c) => ({ ...c, dollars: inDollars(c, ledger) }));
  return {
    complete: incompleteReason === null,
    incompleteReason,
    cost: incompleteReason === null
      ? workOutCost(ledger)
      : { available: false, reasons: ["The review didn't finish, so charges may be missing."] },
    leftOut: [
      ...ledger.needsReview.map(({ name }) => ({ name, why: "needs review" })),
      ...ledger.charges.filter((c) => c.quantity === 0).map(({ name }) => ({ name, why: "you don't need it" })),
      ...ledger.charges.filter((c) => c.kind === "conditional").map(({ name }) => ({ name, why: "owed only if something happens" })),
    ],
    scheduled: reported("scheduled"),
    conditional: reported("conditional"),
    needsReview: ledger.needsReview,
    rules: checkVirginiaRules(ledger, incompleteReason === null),
    questions: ledger.questions,
  };
}
