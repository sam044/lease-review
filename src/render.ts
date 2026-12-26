// Turns a report into Markdown that also reads well in a terminal.
import type { Citation } from "./citations";
import type { Charge, NeedsReview, Question } from "./ledger";
import type { Report } from "./report";
import { dollars } from "./text";
import type { Usage } from "./usage";

const TIMING: Record<Charge["timing"], string> = {
  one_time: "once",
  monthly: "each month",
  per_semester: "each semester",
  annual: "each year",
};

const source = (c: Citation) =>
  `${c.label}${c.page === null ? "" : `, page ${c.page}`}${c.ours ? " (our label; the lease doesn't number this passage)" : ""}`;

const quoted = (text: string) => text.split("\n").map((l) => `  > ${l}`.trimEnd()).join("\n");

const chargeLine = (c: Charge) => {
  const notes = [
    c.basis === "per_person" ? " per person" : "",
    c.chargedPer ? ` for each ${c.chargedPer}` : "",
    c.optional ? " (optional)" : "",
    c.refund ? " (refundable)" : "",
  ].join("");
  const cited = [c.citation, ...(c.refund ? [c.refund] : [])].map((s) => `  ${source(s)}:\n${quoted(s.quote)}`);
  return [`- **${c.name}**: ${dollars(c.amount.value)} ${TIMING[c.timing]}${notes}`, ...cited].join("\n");
};

function costSection(report: Report): string {
  const { cost, leftOut } = report;
  const lines: string[] = [];
  if (!cost.available) {
    lines.push("**No monthly cost can be given.**", ...cost.reasons.map((r) => `- ${r}`));
  } else {
    const people = cost.people === null ? "" : `, with ${cost.people} ${cost.people === 1 ? "person" : "people"} sharing`;
    const spread = "One-time charges are spread over the lease.";
    lines.push(
      `**${dollars(cost.perPerson)} per person per month**, over ${cost.months} months${people}. ${spread}`,
      "",
      `- Rent: ${dollars(cost.rent)}`,
      ...cost.lines.map((l) => {
        const charge = report.scheduled.find((c) => c.name === l.name)!;
        const many = (charge.quantity ?? 1) > 1 ? `${charge.quantity} × ${dollars(charge.amount.value)}` : null;
        const how = [many, l.note, l.refundable ? "refundable" : null].filter(Boolean).join("; ");
        return `- ${l.name}: ${dollars(l.monthly)}${how ? ` (${how})` : ""}`;
      }),
      "",
      `Over the whole lease: ${dollars(cost.leaseTotal)} per person. The lease's length is from ${source(cost.term)}:`,
      quoted(cost.term.quote),
    );
  }
  if (leftOut.length) lines.push("", "Left out of the monthly cost:", ...leftOut.map((c) => `- ${c.name}: ${c.why}`));
  return `## Monthly cost\n\n${lines.join("\n")}`;
}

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
  parts.push(costSection(report));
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
