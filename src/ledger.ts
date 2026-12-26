// What has been established about the lease so far. The report is built from
// this, never from what Claude says at the end.
import type { Clause } from "./clauses";
import { addsAnAmount, amountProblem, cite, refuse, type Checked, type Citation } from "./citations";
import type { AskRenter } from "./review";
import type { AskRenterInput, RecordCharge } from "./tools";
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

export interface Question {
  question: string;
  citation: Citation;
  charge: string; // the charge the answer affects
  answer: string | null; // null when the renter didn't know
}

interface Rejection {
  input: RecordCharge;
  reason: string;
  strikes: number;
}

const GENERIC = new Set(["fee", "fees", "charge", "charges", "the", "and", "of", "for", "per", "a", "monthly", "month"]);
const words = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !GENERIC.has(w));
const DONT_KNOW = /^(?:(?:i\s+)?(?:don'?t|do not) know.*|idk|dunno|(?:i'?m )?(?:not sure|unsure)|no idea|\?+)?[.!]*$/i;

const keyOf = (name: string) => words(withoutAmounts(name)).join(" ") || name.toLowerCase().trim();

export class Ledger {
  readonly charges: Charge[] = [];
  readonly needsReview: NeedsReview[] = [];
  readonly questions: Question[] = [];
  private readonly rejected = new Map<string, Rejection>();

  constructor(readonly clauses: Clause[]) {}

  record(input: RecordCharge): { ok: boolean; message: string } {
    const key = keyOf(input.name);
    if (this.isUnsettled(key)) {
      return { ok: false, message: `"${input.name}" is already marked needs review, and that is final.` };
    }
    if (input.standing === "needs_review") return this.recordUnsettled(key, input);
    if (input.applies === "depends_on_renter" && !this.questions.some((q) => keyOf(q.charge) === key && q.answer !== null)) {
      this.rejected.set(key, { input, reason: "It depends on the renter, who wasn't asked.", strikes: this.rejected.get(key)?.strikes ?? 0 });
      return { ok: false, message: `Not recorded: ask first with ask_renter, using charge_name "${input.name}".` };
    }
    const checked = this.check(input);
    if (!checked.ok) {
      const accepted = this.charges.find((c) => keyOf(c.name) === key);
      if (accepted) return { ok: false, message: `Refused: ${checked.reason} The "${accepted.name}" already recorded still stands.` };
      return this.reject(key, input, checked.reason);
    }

    const same = this.charges.find((c) => keyOf(c.name) === key);
    if (same && sameAmount(same.amount.value, checked.value.amount.value) && same.timing === checked.value.timing) {
      return { ok: true, message: `"${input.name}" was already recorded.` };
    }
    if (same) {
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

  async ask(input: AskRenterInput, askRenter: AskRenter): Promise<{ ok: boolean; message: string }> {
    const key = keyOf(input.charge_name);
    if (!input.question.trim() || !input.charge_name.trim()) {
      return { ok: false, message: "Not asked: give both a question and the name of the charge it affects." };
    }
    if (this.isUnsettled(key)) {
      return { ok: false, message: `Not asked: "${input.charge_name}" needs review, and the renter's answer can't change that.` };
    }
    const citation = cite(this.clauses, input.clause_id, input.quote);
    if (!citation.ok) return { ok: false, message: `Not asked: ${citation.reason}` };

    const before = this.questions.find((q) => keyOf(q.charge) === key && q.question === clean(input.question));
    if (before) return { ok: true, message: `Already asked. The renter answered: ${before.answer}` };

    const answer = await this.put(clean(input.question), citation.value, clean(input.charge_name), askRenter);
    if (answer !== null) return { ok: true, message: `The renter answered: ${answer}` };
    this.unanswered(clean(input.charge_name), input.category, this.questions.at(-1)!);
    return { ok: true, message: `The renter doesn't know, so "${input.charge_name}" is now marked needs review. Don't record it again.` };
  }

  private async put(question: string, citation: Citation, charge: string, askRenter: AskRenter): Promise<string | null> {
    const { clauseId, label, quote } = citation;
    const said = clean((await askRenter({ question, clause: { id: clauseId, label }, quote })) ?? "");
    const answer = DONT_KNOW.test(said) ? null : said;
    this.questions.push({ question, citation, charge, answer });
    return answer;
  }

  private unanswered(name: string, category: Charge["category"], { question, citation }: Question): void {
    this.review(name, category, `It depends on something you weren't sure about: "${question}"`, [citation.clauseId]);
  }

  // Charges refused once and never put right are not dropped: they need review too.
  finish(): void {
    for (const [key, { input, reason }] of this.rejected) {
      this.rejected.delete(key);
      this.unverified(input, reason);
    }
  }

  private isUnsettled(key: string): boolean {
    return this.needsReview.some((c) => keyOf(c.name) === key);
  }

  private recordUnsettled(key: string, input: RecordCharge): { ok: boolean; message: string } {
    const ids = [input.clause_id, ...input.related_clause_ids];
    const missing = ids.find((id) => !this.clauses.some((c) => c.id === id));
    if (missing !== undefined) return this.reject(key, input, `There is no clause "${missing}" in this lease.`);
    if (!input.name.trim() || !input.reason.trim()) return this.reject(key, input, "It needs a name and a reason.");
    const passages = this.clauses.filter((c) => ids.includes(c.id)).map((c) => c.text);
    if (addsAnAmount(`${input.name} ${input.reason}`, passages)) {
      return this.reject(key, input, "The name or reason gives an amount that isn't in the related clauses.");
    }
    this.review(input.name, input.category, clean(input.reason), ids);
    return { ok: true, message: `"${input.name}" is marked needs review.` };
  }

  private check(input: RecordCharge): Checked<Charge> {
    if (!input.name.trim()) return refuse("The charge needs a name.");
    if (!(input.amount > 0) || !Number.isFinite(input.amount)) return refuse("The amount must be more than zero.");
    const citation = cite(this.clauses, input.clause_id, input.quote);
    if (!citation.ok) return citation;
    const problem = amountProblem(input.amount, citation.value.quote);
    if (problem) return refuse(problem);
    if (addsAnAmount(input.name, [citation.value.quote])) return refuse("The name gives an amount that isn't in the quoted words.");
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
    const strikes = (this.rejected.get(key)?.strikes ?? 0) + 1;
    if (strikes < 2) {
      this.rejected.set(key, { input, reason, strikes });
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

  // Needs review replaces anything recorded for the same charge.
  private review(name: string, category: Charge["category"], reason: string, clauseIds: string[]): void {
    const key = keyOf(name);
    this.rejected.delete(key);
    const accepted = this.charges.findIndex((c) => keyOf(c.name) === key);
    if (accepted !== -1) this.charges.splice(accepted, 1);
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
function withoutAmounts(name: string): string {
  return oneLine(name.replace(/\$\s?[\d.,]*\d/g, "")) || "Unnamed charge";
}
