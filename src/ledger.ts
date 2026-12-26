// What has been established about the lease so far. The report is built from
// this, never from what Claude says at the end.
import type { Clause } from "./clauses";
import { amountProblem, cite, refuse, type Checked, type Citation } from "./citations";
import type { RecordCharge } from "./tools";
import { oneLine, printable, sameAmount } from "./text";

export interface Charge {
  name: string;
  category: RecordCharge["category"];
  amount: { type: "dollars"; value: number };
  timing: RecordCharge["timing"];
  basis: RecordCharge["basis"];
  citation: Citation;
}

export interface NeedsReview {
  name: string;
  category: RecordCharge["category"];
  reason: string;
  clauses: { label: string; text: string }[];
}

interface Rejection {
  input: RecordCharge;
  reason: string;
}

const GENERIC = new Set(["fee", "fees", "charge", "charges", "the", "and", "of", "for", "per", "a", "monthly", "month"]);
const words = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !GENERIC.has(w));
const keyOf = (name: string) => words(name).join(" ") || name.toLowerCase().trim();

export class Ledger {
  readonly charges: Charge[] = [];
  readonly needsReview: NeedsReview[] = [];
  private readonly rejected = new Map<string, Rejection>();

  constructor(readonly clauses: Clause[]) {}

  record(input: RecordCharge): { ok: boolean; message: string } {
    const key = keyOf(input.name);
    if (this.needsReview.some((c) => keyOf(c.name) === key)) {
      return { ok: false, message: `"${input.name}" is already marked needs review, and that is final.` };
    }
    const checked = this.check(input);
    if (!checked.ok) return this.reject(key, input, checked.reason);

    const same = this.charges.find((c) => keyOf(c.name) === key);
    if (same && sameAmount(same.amount.value, checked.value.amount.value) && same.timing === checked.value.timing) {
      return { ok: true, message: `"${input.name}" was already recorded.` };
    }
    if (same) {
      this.charges.splice(this.charges.indexOf(same), 1);
      this.review(same.name, same.category, "The lease gives more than one amount for this charge.", [
        same.citation.clauseId,
        checked.value.citation.clauseId,
      ]);
      return {
        ok: true,
        message: `"${input.name}" was already recorded differently, from ${same.citation.label}. It is now marked needs review, showing both clauses.`,
      };
    }

    this.settle(key, checked.value);
    this.charges.push(checked.value);
    return { ok: true, message: `Recorded "${checked.value.name}" from ${checked.value.citation.label}.` };
  }

  // Charges refused once and never put right are not dropped: they need review too.
  finish(): void {
    for (const [key, { input, reason }] of this.rejected) {
      this.rejected.delete(key);
      this.unverified(input, reason);
    }
  }

  private check(input: RecordCharge): Checked<Charge> {
    if (!input.name.trim()) return refuse("The charge needs a name.");
    if (!(input.amount > 0) || !Number.isFinite(input.amount)) return refuse("The amount must be more than zero.");
    const citation = cite(this.clauses, input.clause_id, input.quote);
    if (!citation.ok) return citation;
    const problem = amountProblem(input.amount, citation.value.quote);
    if (problem) return refuse(problem);
    return {
      ok: true,
      value: {
        name: clean(input.name),
        category: input.category,
        amount: { type: "dollars", value: input.amount },
        timing: input.timing,
        basis: input.basis,
        citation: citation.value,
      },
    };
  }

  private reject(key: string, input: RecordCharge, reason: string) {
    if (!this.rejected.has(key)) {
      this.rejected.set(key, { input, reason });
      return { ok: false, message: `Not recorded: ${reason} You may correct it once, under the same name.` };
    }
    this.rejected.delete(key);
    this.unverified(input, reason);
    return { ok: false, message: `Not recorded: ${reason} "${input.name}" is now marked needs review. Don't record it again.` };
  }

  // An accepted charge also answers an earlier refusal of it under another name.
  private settle(key: string, charge: Charge): void {
    this.rejected.delete(key);
    for (const [other, { input }] of this.rejected) {
      const sharesWord = words(input.name).some((w) => words(charge.name).includes(w));
      if (input.category === charge.category && (sharesWord || input.clause_id === charge.citation.clauseId)) {
        this.rejected.delete(other);
      }
    }
  }

  private unverified(input: RecordCharge, reason: string): void {
    this.review(
      withoutAmounts(input.name),
      input.category,
      `This charge could not be tied to the lease's words. ${reason}`,
      [input.clause_id],
    );
  }

  private review(name: string, category: Charge["category"], reason: string, clauseIds: string[]): void {
    const cited = [...new Set(clauseIds)].flatMap((id) => this.clauses.find((c) => c.id === id) ?? []);
    this.needsReview.push({
      name: clean(name),
      category,
      reason,
      clauses: cited.map(({ label, text }) => ({ label, text })),
    });
  }
}

const clean = (text: string) => printable(oneLine(text));
// A refused charge's name could carry the very amount that was refused.
const withoutAmounts = (name: string) => oneLine(name.replace(/\$\s?[\d.,]*\d/g, "")) || "Unnamed charge";
