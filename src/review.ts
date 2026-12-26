// The one way in: reviews a lease and returns a structured report. The command
// line and the eval are thin callers. The tool loop is ours (ADR 0001).
import Anthropic from "@anthropic-ai/sdk";
import { splitClauses } from "./clauses";
import { Ledger } from "./ledger";
import { DEFAULT_MODEL, mostItCouldCost, supportsFallback } from "./models";
import { INSTRUCTIONS, leaseMessage } from "./prompt";
import { buildReport, type Report } from "./report";
import { runTool, toolDefinitions } from "./tools";
import { addUsage, noUsage, type Usage } from "./usage";

type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;

// The part of the Anthropic client the review uses, so tests can stand in for it.
export interface ClaudeClient {
  beta: { messages: { create(params: Params): PromiseLike<Anthropic.Beta.BetaMessage> } };
}

export interface RenterQuestion {
  question: string;
  clause: { id: string; label: string };
  quote: string;
}
export type AskRenter = (question: RenterQuestion) => Promise<string | null>;

export interface ReviewOptions {
  model?: string;
  effort?: "low" | "medium" | "high";
  maxTurns?: number;
  maxCostUsd?: number; // stop before a request that could take the review over this
}

export interface Review {
  report: Report;
  usage: Usage;
}

const MAX_TOKENS = 16_000;
export const SPENDING_LIMIT = "The next step could have gone over the spending limit, so the review was stopped.";

export async function reviewLease(
  lease: string,
  claude: ClaudeClient,
  askRenter: AskRenter,
  { model = DEFAULT_MODEL, effort = "medium", maxTurns = 30, maxCostUsd }: ReviewOptions = {},
): Promise<Review> {
  const clauses = splitClauses(lease);
  const ledger = new Ledger(clauses, askRenter);
  let usage = noUsage();

  // Only ever added to: earlier turns go back exactly as they were.
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    { role: "user", content: [{ type: "text", text: leaseMessage(clauses), cache_control: { type: "ephemeral" } }] },
  ];
  const request = (): Params => ({
    model,
    max_tokens: MAX_TOKENS,
    system: INSTRUCTIONS,
    tools: toolDefinitions,
    messages,
    output_config: { effort },
    // Caches the growing conversation, on top of the fixed prefix marked above.
    cache_control: { type: "ephemeral" },
    ...(supportsFallback(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  });

  const loop = async (): Promise<string | null> => {
    let schemaFailures = 0;
    for (let turn = 0; turn < maxTurns; turn++) {
      if (maxCostUsd !== undefined) {
        const next = mostItCouldCost(model, JSON.stringify(request()).length, MAX_TOKENS);
        if (next === null || usage.costUsd === null) return "The price of this model isn't known, so the spending limit can't be kept.";
        if (usage.costUsd + next > maxCostUsd) return SPENDING_LIMIT;
      }
      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await claude.beta.messages.create(request());
      } catch (error) {
        if (error instanceof Anthropic.AnthropicError) return apiProblem(error);
        throw error;
      }
      usage = addUsage(usage, response);

      switch (response.stop_reason) {
        case "end_turn":
          return null;
        case "tool_use":
          break;
        case "refusal":
          return "Claude declined to continue.";
        case "schema_enforcement_failed":
          // Nothing in this response may be used, but asking again can work.
          if (++schemaFailures > 1) return "Claude's replies didn't have the expected form.";
          continue;
        case "max_tokens":
        case "model_context_window_exceeded":
          return "Claude ran out of room to answer.";
        default:
          return `Claude stopped unexpectedly (${response.stop_reason}).`;
      }

      messages.push({ role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        const { ok, message } = await runTool(block.name, block.input, { clauses, ledger });
        results.push({ type: "tool_result", tool_use_id: block.id, content: message, ...(ok ? {} : { is_error: true }) });
      }
      messages.push({ role: "user", content: results });
    }
    return `The review was still going after ${maxTurns} turns, so it was stopped.`;
  };

  const incomplete = await loop();
  ledger.finish();
  // Charges recorded since the cost was last worked out may raise new questions.
  if (incomplete === null) await ledger.askForCost();
  return { report: buildReport(ledger, incomplete), usage };
}

function apiProblem(error: InstanceType<typeof Anthropic.AnthropicError>): string {
  if (error instanceof Anthropic.AuthenticationError) return "Anthropic didn't accept the credentials.";
  if (error instanceof Anthropic.RateLimitError) return "Anthropic's rate limit was reached.";
  if (error instanceof Anthropic.APIConnectionError) return "Anthropic couldn't be reached.";
  if (error instanceof Anthropic.APIError && error.status) return `Anthropic returned an error (${error.status}): ${error.message}`;
  return `The request to Anthropic failed: ${error.message}`;
}
