// The tools Claude can call. Each schema is written once, in Zod: the API gets
// it as a strict JSON Schema, and code checks every input against it again.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { FeeCategory } from "../vendor/true-cost/types";
import type { Clause } from "./clauses";
import { inWords } from "./citations";
import { workOutCost } from "./cost";
import { checkVirginiaRules } from "./virginia";
import { dollars } from "./text";
import type { Ledger } from "./ledger";

// True Cost's categories, plus the one its calculator has no use for.
export const Category = z.enum([...FeeCategory.options, "late_charge"]);

const SearchLease = z.strictObject({
  query: z.string().describe("Words to look for, such as 'parking' or 'late payment'."),
});

export const RecordCharge = z.strictObject({
  standing: z.enum(["stated", "needs_review"]).describe("needs_review when the lease's text doesn't settle that the charge exists or how much it is; otherwise stated."),
  name: z.string().describe("Short plain name for the charge, such as 'Trash fee'. Use a different name for each charge."),
  category: Category,
  kind: z.enum(["scheduled", "conditional"]).describe("scheduled when its amount and timing are known and it will be paid, or the renter can opt in; conditional when it is owed only if something happens, such as paying late or leaving early."),
  trigger: z.string().describe("For a conditional charge: what makes it due, in a few plain words to the renter. Otherwise empty."),
  clause_id: z.string().describe("ID of the clause that states the charge, exactly as given in the lease."),
  quote: z.string().describe("Words copied exactly from that clause, in one unbroken piece, that state the charge and include its amount. Empty for needs_review."),
  amount_type: z.enum(["dollars", "percent_of_rent", "percent_of_balance", "months_of_rent"]).describe("How the lease writes the amount. percent_of_balance is a share of what is still owed. dollars for needs_review."),
  amount: z.number().describe("The number written in the quote: dollars, a percentage such as 10, or a number of months' rent such as 2. Never a figure you worked out or the renter gave you. 0 for needs_review."),
  timing: z.enum(["one_time", "monthly", "per_semester", "annual", "per_event", "per_day"]).describe("How often it is paid. per_event and per_day are for conditional charges."),
  basis: z.enum(["per_unit", "per_person"]).describe("Who the amount covers. per_person when each resident owes the whole amount themselves: the clause says so, as in 'each resident' or 'per tenant', or the lease is one person's own contract for their own bedroom, which makes every charge in it theirs alone. per_unit when it is one amount for the home, shared by everyone living there."),
  applies: z.enum(["always", "renter_chooses", "depends_on_renter"]).describe("renter_chooses for an optional extra, such as parking the renter can decline: code asks whether they need it, so don't ask yourself. depends_on_renter when the clause applies only to some renters, such as those under 21. Ask with ask_renter first, and record the charge only if the answer means it applies."),
  reason: z.string().describe("For needs_review: what the lease leaves unsettled, in one or two sentences to the renter. Otherwise empty."),
  related_clause_ids: z.array(z.string()).describe("For needs_review: IDs of any other clauses involved, such as the one that contradicts this. Otherwise empty."),
  charged_per: z.string().describe("When the charge is multiplied by a number of things, one of those things in the clause's own word, such as 'vehicle' or 'pet'. Code asks the renter how many. Otherwise empty. For a charge per resident, use basis instead."),
  refund_clause_id: z.string().describe("ID of the clause that says this charge is refundable or will be returned. Empty if none does."),
  refund_quote: z.string().describe("Words copied exactly from that clause that say so. Otherwise empty."),
});
export type RecordCharge = z.infer<typeof RecordCharge>;

const AskRenterInput = z.strictObject({
  question: z.string().describe("One short, plain question about the renter's own situation."),
  clause_id: z.string().describe("ID of the clause that makes you ask."),
  quote: z.string().describe("Words copied exactly from that clause that the answer matters for."),
  charge_name: z.string().describe("Name of the charge the answer affects. Use the same name when you record it."),
  category: Category.describe("Category of that charge."),
});
export type AskRenterInput = z.infer<typeof AskRenterInput>;

const CheckVirginiaRules = z.strictObject({});

const CalculateCost = z.strictObject({
  lease_months: z.number().describe("The lease's length in months, or 0 if the lease doesn't settle it."),
  clause_id: z.string().describe("ID of the clause that gives the length."),
  quote: z.string().describe("Words copied exactly from that clause that give the length in months or years, or its start and end dates. Empty when lease_months is 0."),
  reason: z.string().describe("When lease_months is 0: why the lease doesn't settle its length. Otherwise empty."),
});
export type CalculateCost = z.infer<typeof CalculateCost>;

export interface ToolContext {
  clauses: Clause[];
  ledger: Ledger;
}

export interface ToolResult {
  ok: boolean;
  message: string;
}

interface Tool<T> {
  description: string;
  input: z.ZodType<T>;
  run(input: T, context: ToolContext): ToolResult | Promise<ToolResult>;
}
const tool = <T>(t: Tool<T>) => t as Tool<unknown>;

const TOOLS: Record<string, Tool<unknown>> = {
  search_lease: tool({
    description: "Find clauses that contain given words. Returns each clause's ID and exact text. Use it to check wording before recording a charge.",
    input: SearchLease,
    run: ({ query }, { clauses }) => ({ ok: true, message: search(query, clauses) }),
  }),
  record_charge: tool({
    description:
      "Record one charge the lease can make the renter pay, or one it leaves unsettled. A stated charge is accepted only if the clause exists, the quote is in it word for word, and the amount is in the quote. If it is refused, you may correct it once. Needs review is final.",
    input: RecordCharge,
    run: (input, { ledger }) => ledger.record(input),
  }),
  ask_renter: tool({
    description:
      "Ask the renter for a fact about their situation that a clause depends on, and wait for the answer. The renter may not know. An answer never settles what the lease says.",
    input: AskRenterInput,
    run: (input, { ledger }) => ledger.ask(input),
  }),
  calculate_cost: tool({
    description:
      "Work out the monthly cost per person from the charges recorded so far. Call it once, after recording every charge. You give only the lease's length, which needs an exact quote like a charge does. Code asks the renter how many people will share the rent and which optional extras they need.",
    input: CalculateCost,
    run: async (input, { ledger }) => {
      const term = ledger.recordTerm(input);
      if (!term.ok) return term;
      await ledger.askForCost();
      const cost = workOutCost(ledger);
      return {
        ok: true,
        message: cost.available
          ? `The monthly cost is ${dollars(cost.perPerson)} per person, using the lease's length from ${inWords(cost.term)}.\n` +
            ledger.scheduled.map((c) => `Counted from ${inWords(c.citation)}`).join("\n")
          : `No monthly cost can be given. ${cost.reasons.join(" ")}`,
      };
    },
  }),
  check_virginia_rules: tool({
    description: "Check the recorded charges and clauses against three Virginia rules on deposits, late charges and the first-page list. Call it once, after recording every charge. Code decides the results.",
    input: CheckVirginiaRules,
    run: (_, { ledger }) => ({
      ok: true,
      message: checkVirginiaRules(ledger, true).map((r) =>
        [`${r.title}: ${r.outcome}. ${r.explanation}`, ...r.citations.map(inWords)].join("\n")).join("\n"),
    }),
  }),
};

export const toolDefinitions: Anthropic.Beta.BetaTool[] = Object.entries(TOOLS).map(([name, t]) => {
  const { $schema, ...schema } = z.toJSONSchema(t.input);
  return { name, description: t.description, strict: true, input_schema: schema as Anthropic.Beta.BetaTool.InputSchema };
});

export async function runTool(name: string, input: unknown, context: ToolContext): Promise<ToolResult> {
  const t = Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
  if (!t) return { ok: false, message: `There is no tool called "${name}".` };
  const parsed = t.input.safeParse(input);
  if (!parsed.success) return { ok: false, message: `Invalid input: ${z.prettifyError(parsed.error)}` };
  return t.run(parsed.data, context);
}

const MAX_RESULTS = 8;

function search(query: string, clauses: Clause[]): string {
  const terms = [...new Set(query.toLowerCase().match(/[a-z0-9]+/g) ?? [])];
  const found = clauses
    .map((clause) => {
      const text = clause.text.toLowerCase();
      return { clause, score: terms.filter((t) => text.includes(t)).length };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
  if (found.length === 0) return "No clause contains those words.";
  const shown = found.slice(0, MAX_RESULTS).map(({ clause }) => clauseBlock(clause));
  const more = found.length > MAX_RESULTS ? `\n\n${found.length - MAX_RESULTS} more clauses matched less closely.` : "";
  return shown.join("\n\n") + more;
}

// The lease can't close its own wrapper and pass for instructions.
export function clauseBlock(clause: Clause): string {
  const guard = (s: string) => s.replace(/<(?=\s*\/?\s*(?:lease|clause)\b)/gi, "‹");
  return `<clause id="${guard(clause.id).replace(/"/g, "'")}">\n${guard(clause.text)}\n</clause>`;
}
