import type { Charge, Ledger, NeedsReview, Question } from "./ledger";

export interface Report {
  complete: boolean;
  incompleteReason: string | null;
  scheduled: Charge[];
  needsReview: NeedsReview[];
  questions: Question[];
}

export function buildReport(ledger: Ledger, incompleteReason: string | null): Report {
  return {
    complete: incompleteReason === null,
    incompleteReason,
    scheduled: ledger.charges,
    needsReview: ledger.needsReview,
    questions: ledger.questions,
  };
}
