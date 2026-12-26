// Matching a quote to a lease, and reading the numbers written in it.

export interface Span {
  start: number;
  end: number;
}

// Text with the differences that don't matter to a reader removed (curly
// quotes, long dashes, line breaks, Markdown emphasis), plus the position each
// kept character came from.
function matchable(text: string): { text: string; from: number[] } {
  let out = "";
  const from: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let c = text[i];
    if (c === "*" || c === "_" || c === "`") continue;
    if (/\s/.test(c)) {
      if (out === "" || out.endsWith(" ")) continue;
      c = " ";
    } else if (/[‘’‛]/.test(c)) c = "'";
    else if (/[“”]/.test(c)) c = '"';
    else if (/[‐‑–—]/.test(c)) c = "-";
    out += c;
    from.push(i);
  }
  if (out.endsWith(" ")) {
    out = out.slice(0, -1);
    from.pop();
  }
  return { text: out, from };
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// Where a quote sits in a text, or null. A quote that starts or ends partway
// through a word or number doesn't count: "$1,2" is not a quote of "$1,200".
export function findQuote(quote: string, text: string): Span | null {
  const q = matchable(quote).text;
  if (!q) return null;
  const t = matchable(text);
  for (let at = t.text.indexOf(q); at !== -1; at = t.text.indexOf(q, at + 1)) {
    const end = at + q.length;
    if (cuts(t.text, at) || cuts(t.text, end)) continue;
    return { start: t.from[at], end: t.from[end - 1] + 1 };
  }
  return null;
}

function cuts(text: string, at: number): boolean {
  const before = text.slice(Math.max(0, at - 2), at);
  const after = text.slice(at, at + 2);
  return (
    (/[a-z0-9]$/i.test(before) && /^[a-z0-9]/i.test(after)) ||
    (/\d$/.test(before) && /^[.,]\d/.test(after)) ||
    (/\d[.,]$/.test(before) && /^\d/.test(after))
  );
}

export interface WrittenNumber extends Span {
  value: number;
  unit: "dollars" | "percent" | "months" | "years" | "other" | "none";
  words: boolean;
}

const ONES =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const WORD = [...ONES, ...TENS, "hundred", "thousand"].join("|");
const IN_WORDS = new RegExp(`\\b(?:${WORD})(?:(?:[\\s-]+(?:and\\s+)?)(?:${WORD}))*\\b`, "gi");
const IN_DIGITS = /(\$\s?)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g;

function wordsToNumber(words: string): number {
  let total = 0;
  let current = 0;
  for (const w of words.toLowerCase().split(/[\s-]+/)) {
    if (w === "and") continue;
    if (w === "hundred") current = (current || 1) * 100;
    else if (w === "thousand") {
      total += (current || 1) * 1000;
      current = 0;
    } else current += ONES.includes(w) ? ONES.indexOf(w) : (TENS.indexOf(w) + 2) * 10;
  }
  return total + current;
}

// Every number in a text, in digits or words, with the unit written beside it.
export function numbersIn(text: string): WrittenNumber[] {
  const found: WrittenNumber[] = [];
  const add = (start: number, raw: string, value: number, words: boolean) => {
    const end = start + raw.length;
    // Skip a restatement in brackets, so "twelve (12) months" gives 12 months twice.
    const after = text.slice(end).replace(/^\s*\(\s*\$?[\d,.]+\s*%?\s*\)/, "").replace(/^\s*\)/, "");
    const unit = raw.startsWith("$") || /^\s*(?:u\.?s\.? )?dollars?\b/i.test(after)
      ? "dollars"
      : /^\s*(?:%|per\s?cent\b)/i.test(after)
        ? "percent"
        : /^[\s-]*(?:full |calendar |consecutive )?months?\b/i.test(after)
          ? "months"
          : /^[\s-]*years?\b/i.test(after)
            ? "years"
            : /^[\s-]*(?:days?|hours?|weeks?|people|persons?|occupants?|times)\b/i.test(after)
              ? "other"
              : "none";
    found.push({ start, end, value, unit, words });
  };
  for (const m of text.matchAll(IN_DIGITS)) add(m.index, m[0], Number(m[0].replace(/[$,\s]/g, "")), false);
  for (const m of text.matchAll(IN_WORDS)) add(m.index, m[0], wordsToNumber(m[0]), true);
  return found.sort((a, b) => a.start - b.start);
}

export const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.005;

export const dollars = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });

// Removes control characters, so neither a lease nor a reply can drive the terminal.
export function printable(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/g, "");
}
