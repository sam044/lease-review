// Splits a lease into clauses before Claude sees it.
//
// A clause's ID is the lease's own number, prefixed with the addendum it is in:
// "4", "4(a)", "Addendum A / 4". Passages the lease doesn't number get a label
// of ours: "passage 1".

export interface Clause {
  id: string;
  label: string; // how the report names it
  ours: boolean; // true when the lease doesn't number it and the label is ours
  document: string; // "" for the main lease, otherwise the addendum's name
  text: string; // exact text
  page: number | null; // where it starts; null when unknown
  linePages: (number | null)[]; // page of each line of text
}

interface Line {
  text: string;
  page: number | null;
}

const PAGE_MARKER = /^[^\w\f]*page\s+(\d{1,4})(?:\s*(?:of|\/)\s*\d{1,4})?\W*$/i;

// Pages come only from form feeds or "Page 2 of 5" lines, never from a guess.
function readPages(source: string): Line[] {
  const raw = source.replace(/\r\n?/g, "\n").split("\n");
  if (source.includes("\f")) {
    let page = 1;
    const lines: Line[] = [];
    for (const line of raw) {
      line.split("\f").forEach((text, i) => {
        if (i > 0) page++;
        if (!PAGE_MARKER.test(text)) lines.push({ text, page });
      });
    }
    return lines;
  }

  const markers = raw.map((text) => Number(PAGE_MARKER.exec(text)?.[1] ?? NaN));
  const numbers = markers.filter((n) => !Number.isNaN(n));
  const content = raw.map((text, i) => ({ text, i })).filter(({ i }) => Number.isNaN(markers[i]));
  const inOrder = numbers.every((n, i) => i === 0 || n === numbers[i - 1] + 1);
  if (numbers.length === 0 || !inOrder) return content.map(({ text }) => ({ text, page: null }));

  // "Page 1" below some text is a footer, naming the page above it, unless that
  // text is only a title. What follows the last marker tells which: nothing after
  // a footer, a whole page after a header. "Page 2 of 5" also shows pages to come.
  const first = markers.findIndex((n) => !Number.isNaN(n));
  const last = markers.findLastIndex((n) => !Number.isNaN(n));
  let footer = numbers[0] === 1 && raw.slice(0, first).some((l) => l.trim());
  if (footer && raw.slice(last + 1).some((l) => l.trim())) {
    const total = Number(/(?:of|\/)\s*(\d+)/i.exec(raw[last])?.[1] ?? NaN);
    if (Number.isNaN(total)) return content.map(({ text }) => ({ text, page: null }));
    footer = numbers.at(-1)! < total;
  }
  return content.map(({ text, i }) => {
    const passed = markers.slice(0, i).filter((n) => !Number.isNaN(n)).length;
    return { text, page: Math.max(1, numbers[0] - 1 + passed + (footer ? 1 : 0)) };
  });
}

interface Numbering {
  style: string;
  label: string;
}

const ROMAN = /^[ivx]+$/i;

function romanValue(s: string): number {
  const v: Record<string, number> = { i: 1, v: 5, x: 10 };
  const d = [...s.toLowerCase()].map((c) => v[c]);
  return d.reduce((sum, n, i) => sum + (n < (d[i + 1] ?? 0) ? -n : n), 0);
}

// The number a line starts with, if the lease numbers it. Letters and Roman
// numerals must start or continue a sequence, so "J. Smith" isn't clause J.
function numberingOf(line: string, isHeading: boolean, last: Map<string, string>): Numbering | null {
  const s = line.replace(/^[#>\s]*[*_]*\s*/, "");
  const lettered = (token: string, wrap: string): Numbering | null => {
    const letterStyle = `${wrap}${token === token.toUpperCase() ? "A" : "a"}`;
    const romanStyle = `${wrap}${token === token.toUpperCase() ? "I" : "i"}`;
    const previous = last.get(letterStyle);
    if (token.length === 1 && previous && token.charCodeAt(0) === previous.charCodeAt(0) + 1) {
      return { style: letterStyle, label: token };
    }
    if (ROMAN.test(token)) {
      const before = last.get(romanStyle);
      const value = romanValue(token);
      if (value === 1 || (before && value === romanValue(before) + 1)) return { style: romanStyle, label: token };
    }
    return token.length === 1 && token.toLowerCase() === "a" ? { style: letterStyle, label: token } : null;
  };
  const decimal = (n: string): Numbering => ({ style: "1", label: n });

  let m = /^(?:section|article|clause|paragraph|§)\s*(\d{1,3}(?:\.\d{1,3})*|[IVX]+|[A-Z])(?=\s*[.:)–—-]|\s*[*_]*\s*$|\s)/i.exec(s);
  if (m && (isHeading || /^\s*(?:[.:)–—-]|[*_]*\s*$)/.test(s.slice(m[0].length)))) {
    return /^\d/.test(m[1]) ? decimal(m[1]) : lettered(m[1].toUpperCase(), "");
  }
  if ((m = /^(\d{1,3}(?:\.\d{1,3})*)[.):](?=\s|[*_]|$)/.exec(s))) return decimal(m[1]);
  if ((m = /^(\d{1,3}(?:\.\d{1,3})+)\s+(?=[A-Z*_])/.exec(s))) return decimal(m[1]);
  if ((m = /^\((\d{1,2})\)(?=\s|[*_])/.exec(s))) return { style: "(1", label: m[1] };
  if ((m = /^\(([a-z]|[ivx]+)\)(?=\s|[*_])/i.exec(s))) return lettered(m[1], "(");
  if ((m = /^([a-z]|[ivx]+)[.)](?=\s|[*_])/i.exec(s))) return lettered(m[1], "");
  return null;
}

const bare = (line: string) => line.replace(/^[#>\s]+/, "").replace(/[*_]/g, "").replace(/[\s:]+$/, "").trim();

// Whether a number follows straight on from the last one of its kind. Without a
// break before it, only such a line starts a clause: a wrapped sentence can
// begin with "5." too.
function continues(number: Numbering, previous: string | undefined): boolean {
  if (number.style !== "1") return true; // letters are already checked for order
  if (!previous) return false;
  const parts = previous.split(".").map(Number);
  const next = parts.map((n, i) => [...parts.slice(0, i), n + 1].join("."));
  return [...next, `${previous}.1`].includes(number.label);
}

function isHeading(line: string): boolean {
  const s = line.trim();
  if (/^#{1,6}\s+\S/.test(s)) return true;
  if (s.length > 80 || s.includes("$")) return false;
  if (/^(\*\*|__)[^*_]+\1:?$/.test(s)) return true;
  return (s.match(/[A-Z]/g) ?? []).length >= 4 && !/[a-z]/.test(s);
}

// A title counts when it looks like a heading or stands alone between blank lines.
function addendumName(line: string, before: string, after: string): string | null {
  const s = bare(line);
  const heading = isHeading(line);
  if (s.length > 90 || /[.;,]$/.test(s)) return null;
  const m = /^(?:addendum|exhibit|schedule|appendix|attachment|rider)\b(?:\s+(?:no\.\s*)?([A-Z]|\d{1,2})\b)?/i.exec(s);
  if (m && (heading || (m[1] && !before && /^\s*(?:$|[:.(–—-])/.test(s.slice(m[0].length))))) return m[1] ? m[0] : s;
  return (heading || (!before && !after && s.length <= 50)) && /\b(?:addendum|rider)$/i.test(s) ? s : null;
}

// Whether the numbering picks up after this line where it left off. Then the
// line only mentions an addendum, as a list of attachments does.
function numberingGoesOn(lines: Line[], from: number, last: Map<string, string>): boolean {
  for (const { text } of lines.slice(from)) {
    const number = numberingOf(text, isHeading(text), last);
    if (number) return number.style === "1" ? continues(number, last.get("1")) : !/^[ai]$/i.test(number.label);
  }
  return false;
}

export function splitClauses(source: string): Clause[] {
  const lines = readPages(source);
  const clauses: Clause[] = [];
  const ids = new Set<string>();
  const documents = new Set<string>();
  let document = "";
  let passages = 0;
  let outline: Numbering[] = [];
  let last = new Map<string, string>();
  let open: { number: string | null; lines: Line[] } | null = null;

  const close = () => {
    const kept = open?.lines ?? [];
    while (kept.length && !kept[0].text.trim()) kept.shift();
    while (kept.length && !kept.at(-1)!.text.trim()) kept.pop();
    if (kept.length) {
      const number = open!.number;
      const name = number ?? `passage ${++passages}`;
      const prefix = document ? `${document} / ` : "";
      let id = prefix + name;
      let label = `${document ? `${document}, ` : ""}${number ? `clause ${number}` : name}`;
      for (let n = 2; ids.has(id); n++) {
        id = `${prefix}${name} [${n}]`;
        if (!ids.has(id)) label += ` (number used again, #${n})`;
      }
      ids.add(id);
      clauses.push({
        id,
        label,
        ours: number === null,
        document,
        text: kept.map((l) => l.text).join("\n"),
        page: kept[0].page,
        linePages: kept.map((l) => l.page),
      });
    }
    open = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.text.trim()) {
      // A blank line ends an unnumbered passage once it has more than a heading.
      if (open && open.number === null && open.lines.some((l) => l.text.trim() && !isHeading(l.text))) close();
      else open?.lines.push(line);
      continue;
    }

    const heading = isHeading(line.text);
    const previous = lines[i - 1]?.text.trim() ?? "";
    const canStart = heading || !previous || /[.;:!?)|]$/.test(previous) || isHeading(previous);
    const number = numberingOf(line.text, heading, last);
    if (number && (canStart || continues(number, last.get(number.style)))) {
      close();
      const at = outline.findIndex((n) => n.style === number.style);
      for (const deeper of at === -1 ? [] : outline.slice(at + 1)) last.delete(deeper.style);
      outline = [...(at === -1 ? outline : outline.slice(0, at)), number];
      last.set(number.style, number.label);
      open = { number: pathOf(outline), lines: [line] };
      continue;
    }

    const addendum = addendumName(line.text, previous, lines[i + 1]?.text.trim() ?? "");
    if (addendum && !numberingGoesOn(lines, i + 1, last)) {
      close();
      document = addendum;
      for (let n = 2; documents.has(document.toLowerCase()); n++) document = `${addendum} [${n}]`;
      documents.add(document.toLowerCase());
      passages = 0;
      outline = [];
      last = new Map();
      open = { number: null, lines: [line] };
      continue;
    }

    if (heading) {
      close();
      open = { number: null, lines: [line] };
      continue;
    }
    open ??= { number: null, lines: [] };
    open.lines.push(line);
  }
  close();
  return clauses;
}

// "4" then "(a)" gives "4(a)". Decimal numbers share one level, because "4.1"
// already contains its parent's number.
function pathOf(outline: Numbering[]): string {
  return outline
    .map((n, i) => (n.style.startsWith("(") ? `(${n.label})` : i === 0 ? n.label : `.${n.label}`))
    .join("");
}
