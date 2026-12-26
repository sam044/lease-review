// The tools Claude can call. Each schema is written once, in Zod: the API gets
// it as a strict JSON Schema, and code checks every input against it again.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { FeeCategory } from "../vendor/true-cost/types";
import type { Clause } from "./clauses";
import type { Ledger } from "./ledger";
import type { AskRenter } from "./review";

const SearchLease = z.strictObject({
  query: z.string().describe("Words to look for, such as 'parking' or 'late payment'."),
});

const RecordCharge = z.strictObject({
  standing: z.enum(["stated", "needs_review"]).describe("needs_review when the lease's text doesn't settle that the charge exists or how much it is; otherwise stated."),
  name: z.string().describe("Short plain name for the charge, such as 'Trash fee'. Use a different name for each charge."),
  category: FeeCategory,
  clause_id: z.string().describe("ID of the clause that states the charge, exactly as given in the lease."),
  quote: z.string().describe("Words copied exactly from that clause, in one unbroken piece, that state the charge and include its amount. Empty for needs_review."),
  amount: z.number().describe("The dollar amount written in the quote. Never a figure you worked out or the renter gave you. 0 for needs_review."),
  timing: z.enum(["one_time", "monthly", "per_semester", "annual"]).describe("How often the charge is paid."),
  basis: z.enum(["per_unit", "per_person"]).describe("per_person only if the lease charges each resident separately; otherwise per_unit."),
  applies: z.enum(["always", "depends_on_renter"]).describe("depends_on_renter when the clause applies only to some renters, such as those under 21. Ask with ask_renter first, and record the charge only if the answer means it applies."),
  reason: z.string().describe("For needs_review: what the lease leaves unsettled, in one or two sentences to the renter. Otherwise empty."),
  related_clause_ids: z.array(z.string()).describe("For needs_review: IDs of any other clauses involved, such as the one that contradicts this. Otherwise empty."),
});
export type RecordCharge = z.infer<typeof RecordCharge>;

const AskRenterInput = z.strictObject({
  question: z.string().describe("One short, plain question about the renter's own situation."),
  clause_id: z.string().describe("ID of the clause that makes you ask."),
  quote: z.string().describe("Words copied exactly from that clause that the answer matters for."),
  charge_name: z.string().describe("Name of the charge the answer affects. Use the same name when you record it."),
  category: FeeCategory.describe("Category of that charge."),
});
export type AskRenterInput = z.infer<typeof AskRenterInput>;

export interface ToolContext {
  clauses: Clause[];
  ledger: Ledger;
  askRenter: AskRenter;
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
      "Record one fixed-dollar charge the renter will pay, or one the lease leaves unsettled. A stated charge is accepted only if the clause exists, the quote is in it word for word, and the amount is in the quote. If it is refused, you may correct it once. Needs review is final.",
    input: RecordCharge,
    run: (input, { ledger }) => ledger.record(input),
  }),
  ask_renter: tool({
    description:
      "Ask the renter for a fact about their situation that a clause depends on, and wait for the answer. The renter may not know. An answer never settles what the lease says.",
    input: AskRenterInput,
    run: (input, { ledger, askRenter }) => ledger.ask(input, askRenter),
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
