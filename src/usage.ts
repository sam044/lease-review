import type Anthropic from "@anthropic-ai/sdk";
import { ratesFor } from "./models";

export interface Usage {
  requests: number;
  inputTokens: number; // everything sent, cached or not
  cacheWriteTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  costUsd: number | null; // null when a model's prices aren't known
  uncachedCostUsd: number | null; // estimate: the same tokens with no caching
}

export const noUsage = (): Usage => ({
  requests: 0,
  inputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
  outputTokens: 0,
  costUsd: 0,
  uncachedCostUsd: 0,
});

interface Tokens {
  input_tokens: number;
  cache_creation_input_tokens: number | null;
  cache_read_input_tokens: number | null;
  output_tokens: number;
}

export function addUsage(total: Usage, message: Anthropic.Beta.BetaMessage): Usage {
  // After a fallback, each attempt is billed at its own model's prices.
  const attempts: { model: string; tokens: Tokens }[] = [];
  const iterations = message.usage.iterations ?? [];
  if (iterations.some((i) => i.type === "fallback_message")) {
    for (const i of iterations) {
      if (i.type === "message" || i.type === "fallback_message") {
        attempts.push({ model: i.model ?? message.model, tokens: i });
      }
    }
  } else attempts.push({ model: message.model, tokens: message.usage });

  const sum = { ...total, requests: total.requests + 1 };
  for (const { model, tokens } of attempts) {
    const write = tokens.cache_creation_input_tokens ?? 0;
    const read = tokens.cache_read_input_tokens ?? 0;
    const prompt = tokens.input_tokens + write + read;
    const rates = ratesFor(model, prompt);
    sum.inputTokens += prompt;
    sum.cacheWriteTokens += write;
    sum.cacheReadTokens += read;
    sum.outputTokens += tokens.output_tokens;
    const output = rates && tokens.output_tokens * rates.output;
    sum.costUsd = rates && sum.costUsd !== null
      ? sum.costUsd + (tokens.input_tokens * rates.input + write * rates.cacheWrite + read * rates.cacheRead + output!) / 1e6
      : null;
    sum.uncachedCostUsd = rates && sum.uncachedCostUsd !== null
      ? sum.uncachedCostUsd + (prompt * rates.input + output!) / 1e6
      : null;
  }
  return sum;
}
