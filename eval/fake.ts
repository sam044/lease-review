// A free stand-in for Claude that works from the answer key. A perfect score
// against it shows that a key fits its own lease and that the eval works; it
// says nothing about how well Claude does.
import type Anthropic from "@anthropic-ai/sdk";
import type { ClaudeClient } from "../src/review";
import type { Case, ExpectedCharge } from "./cases";

type Call = [name: string, input: Record<string, unknown>];

function record(c: ExpectedCharge): Call {
  const unsettled = c.handling === "needs_review";
  return ["record_charge", {
    standing: unsettled ? "needs_review" : "stated",
    name: c.name,
    category: c.category,
    kind: c.kind,
    trigger: c.trigger ?? "",
    clause_id: c.clauses[0],
    quote: c.quote ?? "",
    amount_type: c.amount?.type ?? "dollars",
    amount: c.amount?.value ?? 0,
    timing: c.timing ?? "monthly",
    basis: c.basis,
    applies: c.handling === "ask" ? "depends_on_renter" : c.optional ? "renter_chooses" : "always",
    reason: c.reason ?? "",
    related_clause_ids: c.clauses.slice(1),
    charged_per: c.chargedPer ?? "",
    refund_clause_id: c.refund?.clause ?? "",
    refund_quote: c.refund?.quote ?? "",
  }];
}

export function claudeFromKey({ key }: Case): ClaudeClient {
  const ask = key.charges.filter((c) => c.handling === "ask").map((c): Call => ["ask_renter", {
    question: c.question ?? `Does "${c.name}" apply to you?`,
    clause_id: c.clauses[0],
    quote: c.quote ?? "",
    charge_name: c.name,
    category: c.category,
  }]);
  const { months, clause, quote } = key.term;
  const turns: Call[][] = [
    ask,
    key.charges.filter((c) => c.applies).map(record),
    [["calculate_cost", { lease_months: months, clause_id: clause, quote, reason: "" }], ["check_virginia_rules", {}]],
  ].filter((calls) => calls.length > 0) as Call[][];

  let turn = 0;
  const create = async ({ model }: Anthropic.Beta.MessageCreateParamsNonStreaming) => {
    const calls = turns[turn++];
    return {
      id: `fake_${turn}`,
      type: "message",
      role: "assistant",
      model,
      stop_reason: calls ? "tool_use" : "end_turn",
      stop_details: null,
      content: (calls ?? []).map(([name, input], i) => ({ type: "tool_use", id: `fake_${turn}_${i}`, name, input })),
      usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0, iterations: null },
    } as unknown as Anthropic.Beta.BetaMessage;
  };
  return { beta: { messages: { create } } };
}
