// Runs the review on test leases, the same way a renter would, and sums up the scores.
import { reviewLease, SPENDING_LIMIT, type AskRenter, type ClaudeClient, type Review } from "../src/review";
import type { Case } from "./cases";
import { scoreReport, type Score, type Tally } from "./score";

export interface RunResult extends Review {
  case: string;
  set: Case["key"]["set"];
  run: number;
  score: Score;
}

export interface EvalOptions {
  cases: Case[];
  runs: number;
  model: string;
  limitUsd: number;
  claudeFor: (c: Case) => ClaudeClient;
  onResult?: (result: RunResult) => void | Promise<void>;
}

const scriptedRenter = ({ key }: Case): AskRenter => async ({ question, quote }) =>
  key.answers.find(({ match }) => new RegExp(match, "i").test(question))?.answer ??
  key.answers.find(({ match }) => new RegExp(match, "i").test(quote))?.answer ??
  null;

export async function runEval({ cases, runs, model, limitUsd, claudeFor, onResult }: EvalOptions) {
  const results: RunResult[] = [];
  let spentUsd = 0;
  let stoppedEarly = false;
  // Every lease once, then every lease again, so a limit cuts repeats before leases.
  for (let run = 1; run <= runs && !stoppedEarly; run++) {
    for (const c of cases) {
      const review = await reviewLease(c.lease, claudeFor(c), scriptedRenter(c), { model, maxCostUsd: limitUsd - spentUsd });
      spentUsd += review.usage.costUsd ?? 0;
      // A review the limit cut short says nothing about the agent, so it isn't scored.
      if (review.report.incompleteReason === SPENDING_LIMIT) {
        stoppedEarly = true;
        break;
      }
      const result = { ...review, case: c.name, set: c.key.set, run, score: scoreReport(c.key, review.report) };
      results.push(result);
      await onResult?.(result);
    }
  }
  return { results, spentUsd, stoppedEarly };
}

const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
const range = (numbers: number[]) => {
  const [low, high] = [Math.min(...numbers), Math.max(...numbers)];
  return low === high ? `${low}` : `${low}-${high}`;
};
const share = ({ right, of }: Tally) => `${right}/${of}${of ? ` (${Math.round((right / of) * 100)}%)` : ""}`;
const total = (tallies: Tally[]): Tally => ({ right: sum(tallies.map((t) => t.right)), of: sum(tallies.map((t) => t.of)) });

// "Pool fee (2 of 3 runs)" for each name that comes up, so variation shows.
function byRuns(results: RunResult[], names: (s: Score) => string[]): string {
  const counts = new Map<string, number>();
  for (const { score } of results) for (const n of new Set(names(score))) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].map(([n, k]) => (results.length === 1 ? n : `${n} (${k} of ${results.length} runs)`)).join(", ");
}

export function summarize(results: RunResult[]): string {
  const parts: string[] = [];
  for (const [set, title] of [["tuning", "Tuning leases"], ["held-back", "Held-back leases"]] as const) {
    const own = results.filter((r) => r.set === set);
    if (!own.length) continue;
    const scores = own.map((r) => r.score);
    const names = [...new Set(own.map((r) => r.case))];
    const runsOf = (name: string) => own.filter((r) => r.case === name);
    const problems = (label: string, pick: (s: Score) => string[]) => names
      .map((name) => ({ name, list: byRuns(runsOf(name), pick) }))
      .filter(({ list }) => list)
      .map(({ name, list }) => `- ${label} in ${name}: ${list}`);

    const missed = problems("Missed", (s) => s.missed);
    const cost = own.map((r) => r.usage.costUsd);
    const costOf = (rs: RunResult[]) => rs.some((r) => r.usage.costUsd === null)
      ? "unknown" : `$${(sum(rs.map((r) => r.usage.costUsd!)) / rs.length).toFixed(4)}`;
    parts.push([
      `## ${title}`,
      "",
      `**Missed charges: ${sum(scores.map((s) => s.missed.length))}** of ${sum(scores.map((s) => s.found.length + s.missed.length))} expected`,
      ...missed,
      "",
      `- Wrong charges: ${sum(scores.map((s) => s.wrong.length))}; invented charges: ${sum(scores.map((s) => s.invented.length))}; extra needs review: ${sum(scores.map((s) => s.extraReview.length))}`,
      `- Correct clause cited: ${share(total(scores.map((s) => s.clauses)))}`,
      `- Correct choice of asking, needs review or accepting: ${share(total(scores.map((s) => s.choices)))}`,
      `- Exact monthly cost: ${share({ right: scores.filter((s) => s.costRight).length, of: scores.length })}`,
      `- Virginia rules as expected: ${share(total(scores.map((s) => s.rules)))}`,
      `- Complete reviews: ${share({ right: scores.filter((s) => s.complete).length, of: scores.length })}`,
      `- Cost per lease: ${cost.some((c) => c === null) ? "unknown" : costOf(own)}`,
      "",
      "| Lease | Runs | Found | Missed | Wrong | Invented | Monthly cost right | Cost per run |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      ...names.map((name) => {
        const rs = runsOf(name);
        const count = (pick: (s: Score) => string[]) => range(rs.map((r) => pick(r.score).length));
        return `| ${name} | ${rs.length} | ${count((s) => s.found)} | ${count((s) => s.missed)} | ${count((s) => s.wrong)} | ${count((s) => s.invented)} | ${rs.filter((r) => r.score.costRight).length} of ${rs.length} | ${costOf(rs)} |`;
      }),
      "",
      ...problems("Wrong", (s) => s.wrong),
      ...problems("Invented", (s) => s.invented),
      ...problems("Extra needs review", (s) => s.extraReview),
      ...problems("Wrong choice", (s) => s.wrongChoices),
    ].join("\n").trimEnd());
  }
  return parts.join("\n\n");
}
