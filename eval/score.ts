// Scores one report against an answer key. Pure functions, no I/O.
import type { Report, ReportedCharge } from "../src/report";
import { sameAmount } from "../src/text";
import type { ExpectedCharge, Key } from "./cases";

export interface Tally {
  right: number;
  of: number;
}

export interface Score {
  found: string[];
  missed: string[]; // in the key, nowhere in the report
  wrong: string[]; // found, but with the wrong amount, timing, basis or kind
  invented: string[]; // stated as fact in the report, not in the key
  extraReview: string[]; // marked needs review in the report, not in the key
  clauses: Tally; // found charges that cite the right clause
  choices: Tally; // right choice between accepting, asking and needs review
  wrongChoices: string[];
  costRight: boolean;
  cost: number | null;
  rules: Tally;
  complete: boolean;
}

interface Line {
  name: string;
  category: string;
  clauses: string[];
  charge: ReportedCharge | null; // null for needs review
}

const GENERIC = new Set(["fee", "fees", "charge", "charges", "the", "and", "of", "for", "per", "a", "monthly", "month", "payment"]);
const words = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !GENERIC.has(w));
const alike = (a: string, b: string) => words(a).some((w) => words(b).includes(w));

// How strongly a line looks like an expected charge; 0 when it isn't one.
function likeness(expected: ExpectedCharge, line: Line): number {
  const name = alike(expected.name, line.name);
  const clause = line.clauses.some((c) => expected.clauses.includes(c));
  const category = expected.category === line.category;
  const amount = Boolean(expected.amount && line.charge && expected.amount.type === line.charge.amount.type &&
    sameAmount(expected.amount.value, line.charge.amount.value));
  if (!(name && (clause || category || amount)) && !(clause && (category || amount)) && !(category && amount)) return 0;
  return (amount ? 4 : 0) + (clause ? 3 : 0) + (name ? 2 : 0) + (category ? 1 : 0);
}

export function scoreReport(key: Key, report: Report): Score {
  const lines: Line[] = [
    ...[...report.scheduled, ...report.conditional].map((c) => ({
      name: c.name, category: c.category, clauses: [c.citation.clauseId], charge: c,
    })),
    ...report.needsReview.map((c) => ({ name: c.name, category: c.category, clauses: c.clauses.map(({ id }) => id), charge: null })),
  ];

  // Best matches first, so a loose match can't take another charge's line.
  const due = key.charges.filter((c) => c.applies);
  const pairs = due
    .flatMap((expected) => lines.map((line) => ({ expected, line, score: likeness(expected, line) })))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
  const matched = new Map<ExpectedCharge, Line>();
  for (const { expected, line } of pairs) {
    if (!matched.has(expected) && ![...matched.values()].includes(line)) matched.set(expected, line);
  }
  const extra = lines.filter((line) => ![...matched.values()].includes(line));

  const wasAsked = (e: ExpectedCharge) => report.questions.some((q) =>
    q.askedBy === "claude" && (e.clauses.includes(q.citation.clauseId) || alike(q.charge, e.name)));
  const choseRight = (e: ExpectedCharge) => {
    if (!e.applies) return wasAsked(e) && !extra.some((line) => likeness(e, line) > 0);
    const line = matched.get(e);
    if (!line) return false;
    return e.handling === (line.charge === null ? "needs_review" : wasAsked(e) ? "ask" : "accept");
  };
  const citedRight = (e: ExpectedCharge, line: Line) => e.handling === "needs_review"
    ? e.clauses.every((c) => line.clauses.includes(c))
    : e.clauses.includes(line.clauses[0]);
  const isWrong = (e: ExpectedCharge, c: ReportedCharge | null) => Boolean(c && e.amount && (
    c.kind !== e.kind || c.amount.type !== e.amount.type || !sameAmount(c.amount.value, e.amount.value) ||
    c.timing !== e.timing || c.basis !== e.basis));

  const wrongChoices = key.charges.filter((e) => !choseRight(e));
  const cost = report.cost.available ? Math.round(report.cost.perPerson * 100) / 100 : null;
  const names = (charges: { name: string }[]) => charges.map((c) => c.name);
  return {
    found: names([...matched.keys()]),
    missed: names(due.filter((e) => !matched.has(e))),
    wrong: names([...matched].filter(([e, line]) => isWrong(e, line.charge)).map(([e]) => e)),
    invented: names(extra.filter((line) => line.charge)),
    extraReview: names(extra.filter((line) => !line.charge)),
    clauses: { right: [...matched].filter(([e, line]) => citedRight(e, line)).length, of: matched.size },
    choices: { right: key.charges.length - wrongChoices.length, of: key.charges.length },
    wrongChoices: names(wrongChoices),
    costRight: cost === null || key.monthlyCost === null ? cost === key.monthlyCost : sameAmount(cost, key.monthlyCost),
    cost,
    rules: { right: report.rules.filter((r) => r.outcome === key.rules[r.id]).length, of: report.rules.length },
    complete: report.complete,
  };
}
