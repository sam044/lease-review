// A scripted stand-in for Claude. Each step is what Claude does on one turn;
// the fake records every request it is sent, so tests can check what went out.
import type Anthropic from "@anthropic-ai/sdk";
import type { ClaudeClient } from "../src/review";

type Request = Anthropic.Beta.MessageCreateParamsNonStreaming;
export type ToolCall = [name: string, input: Record<string, unknown>];
export type Step =
  | ToolCall[]
  | { stop: Anthropic.Beta.BetaStopReason; calls?: ToolCall[]; text?: string }
  | { error: Error };

export interface FakeClaude extends ClaudeClient {
  requests: Request[];
}

export const USAGE = {
  input_tokens: 100,
  cache_creation_input_tokens: 1000,
  cache_read_input_tokens: 10_000,
  output_tokens: 200,
};

// The script's last step repeats if `loop` is set; otherwise the fake ends its turn.
export function fakeClaude(steps: Step[], opts: { loop?: boolean; usage?: Partial<typeof USAGE> } = {}): FakeClaude {
  const requests: Request[] = [];
  let ids = 0;
  const create = async (params: Request) => {
    const step = steps[requests.length] ?? (opts.loop ? steps.at(-1)! : { stop: "end_turn" as const, text: "Done." });
    requests.push(structuredClone(params));
    if ("error" in step) throw step.error;
    const { stop, calls = [], text } = Array.isArray(step)
      ? { stop: "tool_use" as const, calls: step, text: undefined }
      : step;
    return {
      id: `msg_${requests.length}`,
      type: "message",
      role: "assistant",
      model: params.model,
      stop_reason: stop,
      stop_details: null,
      content: [
        { type: "thinking", thinking: "", signature: `sig_${requests.length}` },
        ...(text ? [{ type: "text", text, citations: null }] : []),
        ...calls.map(([name, input]) => ({ type: "tool_use", id: `toolu_${++ids}`, name, input })),
      ],
      usage: { ...USAGE, ...opts.usage, iterations: null },
    } as unknown as Anthropic.Beta.BetaMessage;
  };
  return { requests, beta: { messages: { create } } };
}

// Text of the tool results sent back after the given turn (0-based).
export function resultsAfter(claude: FakeClaude, turn: number): { text: string; isError: boolean }[] {
  const last = claude.requests[turn + 1].messages.at(-1)!;
  if (!Array.isArray(last.content)) return [];
  return last.content.flatMap((b) =>
    b.type === "tool_result" ? [{ text: String(b.content), isError: b.is_error === true }] : [],
  );
}
