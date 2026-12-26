// The tools Claude can call. Each schema is written once, in Zod: the API gets
// it as a strict JSON Schema, and code checks every input against it again.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { FeeCategory } from "../vendor/true-cost/types";
import type { Clause } from "./clauses";
import type { Ledger } from "./ledger";

const SearchLease = z.strictObject({
  query: z.string().describe("Words to look for, such as 'parking' or 'late payment'."),
});

const RecordCharge = z.strictObject({
  name: z.string().describe("Short plain name for the charge, such as 'Trash fee'. Use a different name for each charge."),
  category: FeeCategory,
  clause_id: z.string().describe("ID of the clause that states the charge, exactly as given in the lease."),
  quote: z.string().describe("Words copied exactly from that clause, in one unbroken piece, that state the charge and include its amount."),
  amount: z.number().describe("The dollar amount written in the quote. Never a figure you worked out."),
  timing: z.enum(["one_time", "monthly", "per_semester", "annual"]).describe("How often the charge is paid."),
  basis: z.enum(["per_unit", "per_person"]).describe("per_person only if the lease charges each resident separately; otherwise per_unit."),
});
export type RecordCharge = z.infer<typeof RecordCharge>;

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
      "Record one fixed-dollar charge the renter will pay. It is accepted only if the clause exists, the quote is in it word for word, and the amount is in the quote. If it is refused, you may correct it once.",
    input: RecordCharge,
    run: (input, { ledger }) => ledger.record(input),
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
