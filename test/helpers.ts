import { reviewLease, type AskRenter, type ReviewOptions } from "../src/review";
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
      name: "Rent",
      category: "base_rent",
      clause_id: "1",
      quote: "$1,200 per month",
      amount: 1200,
      timing: "monthly",
      basis: "per_unit",
      ...patch,
    },
  ];
}
