// What has been established about the lease so far. The report is built from
// this, never from what Claude says at the end.
import type { Amount } from "./amounts";
import type { Clause } from "./clauses";
import { unsettledCost } from "./cost";
import { doesntKnow, readCount, readPeople, readYesNo } from "./answers";
import { termProblem } from "./lease-term";
import { nameWords, namesOverlap, shareWord } from "./names";
import { addsAnAmount, amountProblem, chargesEachResident, cite, inWords, refuse, type Checked, type Citation } from "./citations";
import type { AskRenter } from "./review";
import type { AskRenterInput, CalculateCost, RecordCharge, ToolResult } from "./tools";
import { oneLine, printable, sameAmount } from "./text";

export interface Charge {
  name: string;
  category: RecordCharge["category"];
  kind: RecordCharge["kind"];
  trigger: string; // what makes a conditional charge due; empty for scheduled ones
  amount: Amount;
  timing: RecordCharge["timing"];
  basis: RecordCharge["basis"];
  citation: Citation;
  refund: Citation | null; // where the lease says it is refundable
  optional: boolean;
  chargedPer: string | null; // "vehicle", when it is charged for each of something
  quantity: number | null; // how many the renter needs; null when not asked
}

export type Term =
  | { settled: true; months: number; citation: Citation }
  | { settled: false; reason: string };

export interface NeedsReview {
  name: string;
  category: RecordCharge["category"];
  reason: string;
  clauses: { id: string; label: string; text: string }[];
}

export interface Question {
  question: string;
  citation: Citation;
  charge: string; // the charge the answer affects; empty for the number of people
  askedBy: "claude" | "code";
  answer: string | null; // null when the renter didn't know
}

interface Rejection {
  input: RecordCharge;
  reason: string;
  strikes: number;
}

const keyOf = (name: string) => nameWords(withoutAmounts(name)).join(" ") || name.toLowerCase().trim();

export class Ledger {
  readonly charges: Charge[] = [];
  readonly needsReview: NeedsReview[] = [];
  readonly questions: Question[] = [];
  term: Term | null = null;
  people: number | null = null; // sharing the rent; null when not known
  private askedPeople = false;
  private termRefused = false;
  private readonly untied = new Set<NeedsReview>(); // needs review only for want of a valid citation
  private readonly rejected = new Map<string, Rejection>();

  constructor(readonly clauses: Clause[], private readonly askRenter: AskRenter) {}

  record(input: RecordCharge): ToolResult {
    // One name can cover both a certain charge and one that depends on an event.
    if (this.charges.some((c) => keyOf(c.name) === keyOf(input.name) && c.kind !== input.kind) && input.standing === "stated") {
      input = { ...input, name: `${input.name} (${input.kind})` };
    }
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
    if (same && same.amount.type === checked.value.amount.type &&
      sameAmount(same.amount.value, checked.value.amount.value) && same.timing === checked.value.timing) {
      same.refund ??= checked.value.refund;
      return { ok: true, message: `"${input.name}" was already recorded.` };
    }
    if (same) {
      this.markNeedsReview(same.name, same.category, "The lease gives more than one amount for this charge.", [
        same.citation.clauseId,
        checked.value.citation.clauseId,
      ]);
      return {
        ok: true,
        message: `"${input.name}" was already recorded differently, from ${inWords(same.citation)}. It is now marked needs review, showing both clauses.`,
      };
    }

    const open = this.needsReview.find((c) =>
      !this.untied.has(c) && c.category === checked.value.category && namesOverlap(c.name, checked.value.name) &&
      c.clauses.some(({ id }) => id === checked.value.citation.clauseId));
    if (open) return { ok: false, message: `Not recorded: it looks like "${open.name}", which needs review, and that is final.` };

    this.settle(key, checked.value);
    this.charges.push(checked.value);
    const unrefunded = input.refund_quote && !checked.value.refund
      ? " It isn't labelled refundable, because the refund quote isn't in that clause or doesn't say so."
      : "";
    return { ok: true, message: `Recorded "${checked.value.name}" from ${inWords(checked.value.citation)}.${unrefunded}` };
  }

  get scheduled(): Charge[] {
    return this.charges.filter((c) => c.kind === "scheduled");
  }

  // The lease's length, held to the same checks as a charge.
  recordTerm(input: CalculateCost): ToolResult {
    if (this.term && !this.term.settled) {
      return { ok: true, message: "The lease's length already needs review, and that is final." };
    }
    if (input.lease_months === 0) {
      this.term = { settled: false, reason: clean(input.reason) || "The lease doesn't settle it." };
      return { ok: true, message: "The lease's length is marked needs review." };
    }
    const citation = cite(this.clauses, input.clause_id, input.quote);
    const problem = citation.ok ? termProblem(input.lease_months, citation.value.quote) : citation.reason;
    if (!citation.ok || problem) {
      if (this.term) return { ok: false, message: `Refused: ${problem} The length already recorded still stands.` };
      if (!this.termRefused) {
        this.termRefused = true;
        return { ok: false, message: `Not accepted: ${problem} You may correct it once.` };
      }
      this.term = { settled: false, reason: "It could not be tied to the lease's words." };
      return { ok: false, message: `Not accepted: ${problem} The lease's length is now marked needs review.` };
    }
    if (this.term && this.term.months !== input.lease_months) {
      const reason = `${this.term.citation.label} and ${citation.value.label} give different lengths.`;
      this.term = { settled: false, reason };
      return { ok: true, message: `${reason} The lease's length is now marked needs review.` };
    }
    this.term ??= { settled: true, months: input.lease_months, citation: citation.value };
    return { ok: true, message: "The lease's length is recorded." };
  }

  // Asks what only the renter knows and the cost depends on. Nothing is asked
  // when the lease itself allows no total.
  async askForCost(): Promise<void> {
    if (unsettledCost(this).length) return;
    await this.askPeople(this.scheduled.filter((c) => !c.optional && !c.chargedPer));
    for (const charge of this.scheduled) {
      if (charge.quantity !== null || !(charge.optional || charge.chargedPer)) continue;
      const question = charge.chargedPer
        ? `"${charge.name}" is charged for each ${charge.chargedPer}. How many will you have? (0 if none)`
        : `"${charge.name}" is optional. Will you need it? (yes or no)`;
      charge.quantity = await this.askForNumber(question, charge.citation, charge.name, charge.chargedPer ? readCount : readYesNo);
      if (charge.quantity === null) this.unanswered(charge.name, charge.category, this.questions.at(-1)!);
    }
    await this.askPeople(this.scheduled.filter((c) => c.quantity !== 0));
  }

  // Only matters when a charge is for the whole home, and so is shared.
  private async askPeople(charges: Charge[]): Promise<void> {
    const shared = charges.filter((c) => c.basis === "per_unit");
    const because = shared.find((c) => c.category === "base_rent") ?? shared[0];
    if (!because || this.askedPeople) return;
    this.askedPeople = true;
    this.people = await this.askForNumber("How many people, including you, will share the rent?", because.citation, "", readPeople);
  }

  private async askForNumber(
    question: string,
    citation: Citation,
    charge: string,
    read: (answer: string) => number | null,
  ): Promise<number | null> {
    const answer = await this.putToRenter(question, citation, charge, "code");
    const number = answer === null ? null : read(answer);
    if (answer === null || number !== null) return number;
    const again = await this.putToRenter(`Sorry, "${answer}" wasn't clear. ${question}`, citation, charge, "code");
    return again === null ? null : read(again);
  }

  async ask(input: AskRenterInput): Promise<ToolResult> {
    const key = keyOf(input.charge_name);
    if (!input.question.trim() || !input.charge_name.trim()) {
      return { ok: false, message: "Not asked: give both a question and the name of the charge it affects." };
    }
    if (/how many (?:people|persons|tenants|residents|roommates|occupants)/i.test(input.question)) {
      return { ok: false, message: "Not asked: calculate_cost asks the renter how many people will share the rent." };
    }
    if (this.isUnsettled(key)) {
      return { ok: false, message: `Not asked: "${input.charge_name}" needs review, and the renter's answer can't change that.` };
    }
    const citation = cite(this.clauses, input.clause_id, input.quote);
    if (!citation.ok) return { ok: false, message: `Not asked: ${citation.reason}` };

    const before = this.questions.find((q) => keyOf(q.charge) === key && q.question === clean(input.question));
    if (before) return { ok: true, message: `Already asked. The renter answered: ${before.answer}` };

    const answer = await this.putToRenter(clean(input.question), citation.value, clean(input.charge_name), "claude");
    if (answer !== null) return { ok: true, message: `The renter answered: ${answer}` };
    this.unanswered(clean(input.charge_name), input.category, this.questions.at(-1)!);
    return { ok: true, message: `The renter doesn't know, so "${input.charge_name}" is now marked needs review. Don't record it again.` };
  }

  private async putToRenter(question: string, citation: Citation, charge: string, askedBy: Question["askedBy"]): Promise<string | null> {
    const { clauseId, label, quote } = citation;
    const said = clean((await this.askRenter({ question, clause: { id: clauseId, label }, quote })) ?? "");
    const answer = doesntKnow(said) ? null : said;
    this.questions.push({ question, citation, charge, askedBy, answer });
    return answer;
  }

  private unanswered(name: string, category: Charge["category"], { question, citation }: Question): void {
    this.markNeedsReview(name, category, `It depends on something you weren't sure about: "${question}"`, [citation.clauseId]);
  }

  // Charges refused once and never put right are not dropped: they need review too.
  finish(): void {
    for (const [key, { input, reason }] of this.rejected) {
      this.rejected.delete(key);
      this.markUntied(input, reason);
    }
  }

  private isUnsettled(key: string): boolean {
    return this.needsReview.some((c) => keyOf(c.name) === key);
  }

  private recordUnsettled(key: string, input: RecordCharge): ToolResult {
    const ids = [input.clause_id, ...input.related_clause_ids];
    const missing = ids.find((id) => !this.clauses.some((c) => c.id === id));
    if (missing !== undefined) return this.reject(key, input, `There is no clause "${missing}" in this lease.`);
    if (!input.name.trim() || !input.reason.trim()) return this.reject(key, input, "It needs a name and a reason.");
    const passages = this.clauses.filter((c) => ids.includes(c.id)).map((c) => c.text);
    if (addsAnAmount(`${input.name} ${input.reason}`, passages)) {
      return this.reject(key, input, "The name or reason gives an amount that isn't in the related clauses.");
    }
    this.markNeedsReview(input.name, input.category, clean(input.reason), ids);
    return { ok: true, message: `"${input.name}" is marked needs review.` };
  }

  private check(input: RecordCharge): Checked<Charge> {
    if (!input.name.trim()) return refuse("The charge needs a name.");
    if (input.kind === "conditional" && !input.trigger.trim()) return refuse("A conditional charge needs a trigger: what makes it due.");
    if (input.kind === "scheduled") {
      const sometimes = input.timing === "per_event" || input.timing === "per_day" ||
        input.amount_type === "percent_of_balance" || input.category === "late_charge";
      if (sometimes) return refuse("A charge owed only when something happens is conditional, not scheduled.");
    }
    if (input.category === "base_rent" && input.amount_type !== "dollars") return refuse("Rent must be recorded in dollars.");
    if (!(input.amount > 0) || !Number.isFinite(input.amount)) return refuse("The amount must be more than zero.");
    const citation = cite(this.clauses, input.clause_id, input.quote);
    if (!citation.ok) return citation;
    const amount: Amount = { type: input.amount_type, value: input.amount };
    const problem = amountProblem(amount, citation.value.quote);
    if (problem) return refuse(problem);
    if (input.basis === "per_unit" && chargesEachResident(citation.value.quote)) {
      return refuse("The quoted words have each resident pay this amount, so it isn't shared by the home. Its basis is per_person.");
    }
    if (addsAnAmount(input.name, [citation.value.quote])) return refuse("The name gives an amount that isn't in the quoted words.");
    const clause = this.clauses.find((c) => c.id === input.clause_id)!;
    if (addsAnAmount(input.trigger, [clause.text])) return refuse("The trigger gives an amount that isn't in the clause.");
    const chargedPer = clean(input.charged_per).toLowerCase();
    if (/^(?:person|tenant|resident|occupant|lessee|month|year)s?$/.test(chargedPer)) {
      return refuse("charged_per is for things like vehicles or pets. Use basis or timing for people and time.");
    }
    if (chargedPer && !clause.text.toLowerCase().includes(chargedPer)) {
      return refuse(`The clause doesn't mention "${chargedPer}".`);
    }
    return {
      ok: true,
      value: {
        name: clean(input.name),
        category: input.category,
        kind: input.kind,
        trigger: input.kind === "conditional" ? clean(input.trigger) : "",
        amount,
        timing: input.timing,
        basis: input.basis,
        citation: citation.value,
        refund: this.refund(input),
        optional: input.applies === "renter_chooses",
        chargedPer: chargedPer || null,
        quantity: null,
      },
    };
  }

  // A charge is only called refundable where the lease says so.
  private refund(input: RecordCharge): Citation | null {
    const citation = cite(this.clauses, input.refund_clause_id, input.refund_quote);
    if (!citation.ok) return null;
    const { quote } = citation.value;
    const denied = /non-?\s?refundable|\b(?:not|never|no)\b[^.;]*\b(?:refund|return)/i.test(quote);
    return /refund|return/i.test(quote) && !denied ? citation.value : null;
  }

  private reject(key: string, input: RecordCharge, reason: string) {
    const strikes = (this.rejected.get(key)?.strikes ?? 0) + 1;
    if (strikes < 2) {
      this.rejected.set(key, { input, reason, strikes });
      return { ok: false, message: `Not recorded: ${reason} You may correct it once, under the same name.` };
    }
    this.rejected.delete(key);
    this.markUntied(input, reason);
    return { ok: false, message: `Not recorded: ${reason} "${input.name}" is now marked needs review. Don't record it again.` };
  }

  // An accepted charge also answers an earlier refusal of it under another name.
  // Both the amount and the name must fit: one clause can hold several charges.
  private settle(key: string, charge: Charge): void {
    this.rejected.delete(key);
    for (const [other, { input }] of this.rejected) {
      const sameCharge = input.category === charge.category && input.amount_type === charge.amount.type &&
        sameAmount(input.amount, charge.amount.value) && shareWord(input.name, charge.name);
      if (sameCharge) this.rejected.delete(other);
    }
  }

  private markUntied(input: RecordCharge, reason: string): void {
    this.markNeedsReview(
      withoutAmounts(input.name),
      input.category,
      `This charge could not be tied to the lease's words. ${reason}`,
      [input.clause_id],
      { untied: true },
    );
  }

  // Needs review replaces anything recorded for the same charge. When the lease
  // leaves it unsettled, that includes the same charge under a similar name. A
  // charge that was only badly cited says nothing about its neighbours.
  private markNeedsReview(name: string, category: Charge["category"], reason: string, clauseIds: string[], { untied = false } = {}): void {
    const key = keyOf(name);
    this.rejected.delete(key);
    const same = this.charges.filter((c) => keyOf(c.name) === key ||
      (!untied && c.category === category && clauseIds.includes(c.citation.clauseId) && namesOverlap(c.name, name)));
    for (const c of same) this.charges.splice(this.charges.indexOf(c), 1);
    const cited = [...new Set(clauseIds)].flatMap((id) => this.clauses.find((c) => c.id === id) ?? []);
    const entry = {
      name: clean(name),
      category,
      reason,
      clauses: cited.map(({ id, label, text }) => ({ id, label, text })),
    };
    this.needsReview.push(entry);
    if (untied) this.untied.add(entry);
  }
}

const clean = (text: string) => printable(oneLine(text));
// A refused charge's name could carry the very amount that was refused.
function withoutAmounts(name: string): string {
  return oneLine(name.replace(/\$\s?[\d.,]*\d/g, "")) || "Unnamed charge";
}
