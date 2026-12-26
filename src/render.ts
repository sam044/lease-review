// Turns a report into Markdown that also reads well in a terminal.
import type { Citation } from "./citations";
import type { Charge, NeedsReview, Question } from "./ledger";
import type { Report } from "./report";
import type { Usage } from "./usage";

export const dollars = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });

const TIMING: Record<Charge["timing"], string> = {
  one_time: "once",
  monthly: "each month",
  per_semester: "each semester",
  annual: "each year",
};

const source = (c: Citation) =>
  `${c.label}${c.page === null ? "" : `, page ${c.page}`}${c.ours ? " (our label; the lease doesn't number this passage)" : ""}`;

const quoted = (text: string) => text.split("\n").map((l) => `  > ${l}`.trimEnd()).join("\n");

const chargeLine = (c: Charge) =>
  `- **${c.name}**: ${dollars(c.amount.value)} ${TIMING[c.timing]}${c.basis === "per_person" ? " per person" : ""}\n` +
  `  ${source(c.citation)}:\n${quoted(c.citation.quote)}`;

const reviewLine = (c: NeedsReview) =>
  [`- **${c.name}**: ${c.reason}`, ...c.clauses.map((s) => `  ${s.label}:\n${quoted(s.text)}`)].join("\n");

const questionLine = (q: Question) =>
  `- ${q.question} **${q.answer ?? "You weren't sure."}**\n  Asked because of ${source(q.citation)}:\n${quoted(q.citation.quote)}`;

const section = (title: string, lines: string[], empty: string) =>
  `## ${title}\n\n${lines.length ? lines.join("\n\n") : empty}`;

export function renderReport(report: Report): string {
  const parts = ["# Lease review"];
  if (!report.complete) {
    parts.push(`**INCOMPLETE REPORT.** ${report.incompleteReason} Charges may be missing below, so don't rely on this report.`);
  }
  parts.push(section("Charges you will pay", report.scheduled.map(chargeLine), report.complete ? "None found." : "None recorded before the review stopped."));
  if (report.needsReview.length) {
    parts.push(section("Needs review", [
      "The lease doesn't settle these. Ask the landlord about them before you sign.",
      ...report.needsReview.map(reviewLine),
    ], ""));
  }
  if (report.questions.length) parts.push(section("What you were asked", report.questions.map(questionLine), ""));
  return parts.join("\n\n") + "\n";
}

const usd = (n: number | null) => (n === null ? "unknown (no price for this model)" : `$${n.toFixed(4)}`);

export function renderUsage(u: Usage): string {
  const n = (x: number) => x.toLocaleString("en-US");
  return (
    `Tokens: ${n(u.inputTokens)} in (${n(u.cacheReadTokens)} read from cache, ${n(u.cacheWriteTokens)} written to it), ${n(u.outputTokens)} out, ${u.requests} requests\n` +
    `Cost: ${usd(u.costUsd)}. Estimated without caching: ${usd(u.uncachedCostUsd)}`
  );
}
