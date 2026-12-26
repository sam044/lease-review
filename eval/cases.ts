// Loads the test leases and their answer keys.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { Category } from "../src/tools";

const Cited = z.strictObject({ clause: z.string(), quote: z.string() });
const Outcome = z.enum(["issue", "note", "no_issue_found", "cant_tell"]);

const ExpectedCharge = z.strictObject({
  name: z.string(),
  category: Category,
  clauses: z.array(z.string()).min(1), // any of these is a correct citation; needs review should show them all
  // accept: the lease settles it. ask: it depends on the renter. needs_review: the lease doesn't settle it.
  handling: z.enum(["accept", "ask", "needs_review"]),
  kind: z.enum(["scheduled", "conditional"]),
  // Not given for needs review.
  quote: z.string().optional(),
  amount: z.strictObject({
    type: z.enum(["dollars", "percent_of_rent", "percent_of_balance", "months_of_rent"]),
    value: z.number(),
  }).optional(),
  timing: z.enum(["one_time", "monthly", "per_semester", "annual", "per_event", "per_day"]).optional(),
  basis: z.enum(["per_unit", "per_person"]).default("per_unit"),
  optional: z.boolean().default(false),
  chargedPer: z.string().optional(),
  refund: Cited.optional(),
  trigger: z.string().optional(),
  applies: z.boolean().default(true), // for ask: whether the scripted answer means it applies
  question: z.string().optional(),
  reason: z.string().optional(),
});
export type ExpectedCharge = z.infer<typeof ExpectedCharge>;

const Key = z.strictObject({
  status: z.enum(["draft", "reviewed"]), // Sam reviews every key before a scored run
  set: z.enum(["tuning", "held-back"]),
  covers: z.array(z.string()),
  // The renter's script: the first pattern found in a question gives the answer.
  // A question nothing matches gets "I don't know".
  answers: z.array(z.strictObject({ match: z.string(), answer: z.string().nullable() })),
  term: Cited.extend({ months: z.number() }),
  charges: z.array(ExpectedCharge),
  monthlyCost: z.number().nullable(), // per person, to the cent; null when no total should be given
  costWorking: z.string(),
  rules: z.strictObject({ deposit_cap: Outcome, late_charge: Outcome, itemization: Outcome }),
});
export type Key = z.infer<typeof Key>;

export interface Case {
  name: string;
  lease: string;
  key: Key;
}

export async function loadCases(folder: string): Promise<Case[]> {
  const names = (await readdir(folder, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  return Promise.all(names.map(async (name) => {
    const key = Key.safeParse(JSON.parse(await readFile(join(folder, name, "key.json"), "utf8")));
    if (!key.success) throw new Error(`${name}/key.json: ${z.prettifyError(key.error)}`);
    return { name, lease: await readFile(join(folder, name, "lease.md"), "utf8"), key: key.data };
  }));
}
