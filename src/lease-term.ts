// Reads a lease's length, in months, from the words that state it.
import { numbersIn } from "./text";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NAME = `(${MONTHS.join("|")})[a-z]*\\.?`;
const DATE = new RegExp(
  `\\b${NAME}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b` +
    `|\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:day\\s+of\\s+)?${NAME},?\\s+(\\d{4})\\b` +
    `|\\b(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})\\b`,
  "gi",
);

function datesIn(text: string): { year: number; month: number; day: number }[] {
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase());
  return [...text.matchAll(DATE)].map((m) =>
    m[1] ? { month: month(m[1]), day: +m[2], year: +m[3] }
    : m[5] ? { day: +m[4], month: month(m[5]), year: +m[6] }
    : { month: +m[7] - 1, day: +m[8], year: +m[9] });
}

// The length from a start date to an end date, both included, in whole months.
function monthsBetween(text: string): number[] {
  const dates = datesIn(text);
  if (dates.length !== 2) return [];
  const [from, to] = dates;
  const months = (to.year - from.year) * 12 + (to.month - from.month) + (to.day + 1 - from.day) / 30.4;
  return months > 0 ? [Math.round(months)] : [];
}

// Null when the quote states this length; otherwise why it isn't accepted.
export function termProblem(months: number, quote: string): string | null {
  const stated = numbersIn(quote).flatMap((n) =>
    n.unit === "months" ? [n.value] : n.unit === "years" ? [n.value * 12] : []);
  const lengths = new Set([...stated, ...monthsBetween(quote)]);
  if (lengths.size > 1) return "The quoted words give more than one length. If the lease contradicts itself, use lease_months 0; otherwise quote only the words that give the lease's length.";
  return lengths.has(months) ? null : "The lease length is not in the quoted words.";
}
