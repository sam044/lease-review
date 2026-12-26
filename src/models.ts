// Prices in dollars per million tokens, read on platform.claude.com on
// 2026-12-26. Cache writes use the 5-minute lifetime.
interface Rates {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

const rates = (input: number, cacheRead: number, output: number): Rates => ({
  input,
  cacheWrite: input * 1.25,
  cacheRead,
  output,
});

const PRICES: Record<string, { rates: Rates; long?: { over: number; rates: Rates } }> = {
  "claude-haiku-5-5": { rates: rates(0.1, 0.01, 0.5), long: { over: 100_000, rates: rates(0.5, 0.05, 2.5) } },
  "claude-sonnet-5-6": { rates: rates(2, 0.1, 10) },
  "claude-sonnet-5-5": { rates: rates(2, 0.1, 10) },
  "claude-opus-5-6": { rates: rates(4, 0.2, 20) },
  "claude-opus-5-5": { rates: rates(4, 0.2, 20) },
  "claude-opus-4-8": { rates: rates(5, 0.5, 25) },
};

export const DEFAULT_MODEL = "claude-haiku-5-5";

// Models that can hand a declined request to another model on the server.
// Haiku 5.5 can't, so a refusal there ends the review.
const WITH_FALLBACK = new Set(["claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-sonnet-5-5"]);
export const supportsFallback = (model: string) => WITH_FALLBACK.has(model);

// The most a request could cost, or null when the model's prices aren't known.
// Counts a token for every two characters, more than real text needs, all
// written to the cache, plus a full-length reply. A declined request can be
// billed again on the fallback model.
export function mostItCouldCost(model: string, characters: number, maxTokens: number): number | null {
  const prompt = characters / 2;
  const cost = (r: Rates) => (prompt * r.cacheWrite + maxTokens * r.output) / 1e6;
  const own = ratesFor(model, prompt);
  if (!own) return null;
  return cost(own) + (supportsFallback(model) ? cost(PRICES["claude-opus-4-8"].rates) : 0);
}

// Null when the model's prices aren't known here.
export function ratesFor(model: string, promptTokens: number): Rates | null {
  const price = PRICES[model];
  if (!price) return null;
  return price.long && promptTokens > price.long.over ? price.long.rates : price.rates;
}
