// Asks the renter questions in the terminal. Questions go to stderr, so the
// report alone can be piped from stdout.
import { createInterface } from "node:readline/promises";
import type { AskRenter } from "./review";

export function terminalRenter(): { ask: AskRenter; close: () => void } {
  const input = createInterface({ input: process.stdin });
  const lines = input[Symbol.asyncIterator]();
  const ask: AskRenter = async ({ question, clause, quote }) => {
    process.stderr.write(
      `\n${question}\n  Asked because of ${clause.label}: "${quote}"\n  Type your answer, or press Enter if you don't know: `,
    );
    const { value, done } = await lines.next();
    if (done) process.stderr.write("(no answer)\n");
    process.stderr.write("\n");
    return done ? null : value;
  };
  return { ask, close: () => input.close() };
}
