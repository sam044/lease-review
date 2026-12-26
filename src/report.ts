import { workOutCost, type Cost } from "./cost";
import type { Charge, Ledger, NeedsReview, Question } from "./ledger";

export interface Report {
  complete: boolean;
  incompleteReason: string | null;
  cost: Cost;
  leftOut: { name: string; why: string }[]; // of the monthly cost
  scheduled: Charge[];
  needsReview: NeedsReview[];
  questions: Question[];
}

export function buildReport(ledger: Ledger, incompleteReason: string | null): Report {
  return {
    complete: incompleteReason === null,
    incompleteReason,
    cost: incompleteReason === null
      ? workOutCost(ledger)
      : { available: false, reasons: ["The review didn't finish, so charges may be missing."] },
    leftOut: [
      ...ledger.needsReview.map(({ name }) => ({ name, why: "needs review" })),
      ...ledger.charges.filter((c) => c.quantity === 0).map(({ name }) => ({ name, why: "you don't need it" })),
    ],
    scheduled: ledger.charges,
    needsReview: ledger.needsReview,
    questions: ledger.questions,
  };
}
