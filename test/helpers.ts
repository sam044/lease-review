import { reviewLease, type AskRenter, type RenterQuestion, type ReviewOptions } from "../src/review";
import type { FakeClaude, ToolCall } from "./fake-claude";

export const nobodyToAsk: AskRenter = async (q) => {
  throw new Error(`Unexpected question: ${q.question}`);
};

export function review(lease: string, claude: FakeClaude, ask: AskRenter = nobodyToAsk, options: ReviewOptions = {}) {
  return reviewLease(lease, claude, ask, options);
}

// A record_charge call for a stated, fixed-dollar, monthly charge, with overrides.
export function charge(patch: Record<string, unknown>): ToolCall {
  return [
    "record_charge",
    {
      kind: "scheduled",
      trigger: "",
      amount_type: "dollars",
      standing: "stated",
      name: "Rent",
      category: "base_rent",
      clause_id: "1",
      quote: "$1,200 per month",
      amount: 1200,
      timing: "monthly",
      basis: "per_unit",
      applies: "always",
      reason: "",
      related_clause_ids: [],
      charged_per: "",
      refund_clause_id: "",
      refund_quote: "",
      ...patch,
    },
  ];
}

// A record_charge call for a charge the lease doesn't settle.
export const unsettled = (patch: Record<string, unknown>): ToolCall =>
  charge({ standing: "needs_review", quote: "", amount: 0, ...patch });

export function askRenter(patch: Record<string, unknown>): ToolCall {
  return ["ask_renter", { question: "Will you?", clause_id: "2", quote: "", charge_name: "Fee", category: "other", ...patch }];
}

// Answers questions in order, and keeps what was asked.
export function renter(...answers: (string | null)[]) {
  const asked: RenterQuestion[] = [];
  const ask: AskRenter = async (q) => {
    asked.push(q);
    if (asked.length > answers.length) throw new Error(`Unexpected question: ${q.question}`);
    return answers[asked.length - 1];
  };
  return { ask, asked };
}

export function calculateCost(patch: Record<string, unknown> = {}): ToolCall {
  return ["calculate_cost", { lease_months: 12, clause_id: "2", quote: "twelve (12) months", reason: "", ...patch }];
}

// A record_charge call for a charge owed only if something happens.
export const conditional = (patch: Record<string, unknown>): ToolCall =>
  charge({ kind: "conditional", timing: "per_event", ...patch });
