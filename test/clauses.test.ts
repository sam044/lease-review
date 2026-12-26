// Clause splitting, seen through what a review cites and searches.
import { describe, expect, it } from "vitest";
import { fakeClaude, resultsAfter } from "./fake-claude";
import { charge, review } from "./helpers";

// The IDs and text Claude is given for a lease.
async function clausesOf(lease: string) {
  const claude = fakeClaude([]);
  await review(lease, claude);
  const content = claude.requests[0].messages[0].content;
  const text = Array.isArray(content) && content[0].type === "text" ? content[0].text : "";
  return [...text.matchAll(/<clause id="(.*?)">\n([\s\S]*?)\n<\/clause>/g)].map((m) => ({ id: m[1], text: m[2] }));
}
const ids = async (lease: string) => (await clausesOf(lease)).map((c) => c.id);

async function citing(lease: string, clause_id: string, quote: string, amount: number) {
  const { report } = await review(lease, fakeClaude([[charge({ clause_id, quote, amount })]]));
  expect(report.needsReview).toEqual([]);
  return report.scheduled[0].citation;
}

describe("clause numbers", () => {
  it("uses the lease's own numbers, down to the smallest numbered passage", async () => {
    expect(await ids(`# Lease

1. Rent. $1,200 per month.

2. Fees.
(a) Trash fee of $25.
(b) Pest fee of $5.

3.1 Parking costs $50.
3.2 Storage costs $20.

Section 4. Pets are allowed.`)).toEqual(["passage 1", "1", "2", "2(a)", "2(b)", "3.1", "3.2", "4"]);
  });

  it("reads Markdown headings, bold numbers and Roman numerals", async () => {
    expect(await ids("## 1. Rent\n\nRent is $900.\n\n**2.** Term\n\nOne year.")).toEqual(["1", "2"]);
    expect(await ids("I. RENT\nRent is $900.\n\nII. FEES\nA. Trash is $5.\nB. Pests are $6.\n\nIII. TERM\nOne year."))
      .toEqual(["I", "II", "II.A", "II.B", "III"]);
  });

  it("keeps a numbered clause's later paragraphs and wrapped lines with it", async () => {
    const clauses = await clausesOf("1. Rent is due on day\n5. of the month\nand costs $900.\n\nIt may not be late.\n\n2. Term.");
    expect(clauses.map((c) => c.id)).toEqual(["1", "2"]);
    expect(clauses[0].text).toContain("It may not be late.");
  });

  it("doesn't mistake initials or amounts for clause numbers", async () => {
    expect(await ids("1. Rent.\n\nJ. Smith, Landlord\n\n1,200 dollars.")).toEqual(["1"]);
  });

  it("labels unnumbered passages as ours", async () => {
    const lease = "Rent is $900 per month.\n\nParking is $40 per month.";
    expect(await ids(lease)).toEqual(["passage 1", "passage 2"]);
    expect(await citing(lease, "passage 2", "Parking is $40 per month", 40)).toMatchObject({ label: "passage 2", ours: true });
  });

  it("keeps the same number in different addenda apart", async () => {
    const lease = `1. Rent is $900.

ADDENDUM A: PARKING

1. Parking is $40.

PET ADDENDUM

1. Pet rent is $30.`;
    expect(await ids(lease)).toEqual(["1", "ADDENDUM A / passage 1", "ADDENDUM A / 1", "PET ADDENDUM / passage 1", "PET ADDENDUM / 1"]);
    expect(await citing(lease, "ADDENDUM A / 1", "Parking is $40", 40)).toMatchObject({ label: "ADDENDUM A, clause 1", ours: false });
  });

  it("gives a unique ID to a number used twice in one document", async () => {
    expect(await ids("1. Rent.\n\n1. Fees.")).toEqual(["1", "1 [2]"]);
  });

  it("doesn't split on a sentence that mentions an addendum", async () => {
    expect(await ids("1. Fees.\n\nSchedule of fees is attached to this lease.\n\n2. Term.")).toEqual(["1", "2"]);
  });

  it("loses none of the lease's words", async () => {
    const lease = "LEASE\n\n1. Rent. $900\n\nFEES\n\nTrash $5\n\n| Item | Cost |\n| --- | --- |\n| Pest | $6 |\n\nExhibit B\n\nParking $40";
    const text = (await clausesOf(lease)).map((c) => c.text).join("\n");
    expect(text.replace(/\s+/g, " ")).toBe(lease.replace(/\s+/g, " "));
  });
});

describe("page numbers", () => {
  const page = async (lease: string) => (await citing(lease, "2", "Parking is $40", 40)).page;

  it("are unknown without explicit markers", async () => {
    expect(await page("1. Rent.\n\n2. Parking is $40.")).toBeNull();
  });
  it("come from form feeds", async () => {
    expect(await page("1. Rent.\n\f2. Parking is $40.")).toBe(2);
  });
  it("come from page headers", async () => {
    expect(await page("Page 1 of 2\n1. Rent.\n\n--- Page 2 of 2 ---\n2. Parking is $40.")).toBe(2);
  });
  it("come from page footers", async () => {
    expect(await page("1. Rent.\n\n2. Parking is $40.\n\nPage 1\n\n3. Term.\n\nPage 2")).toBe(1);
  });
  it("are unknown when the markers don't count up", async () => {
    expect(await page("Page 1\n1. Rent.\n\nPage 7\n2. Parking is $40.")).toBeNull();
  });
  it("name the page the quoted words are on, not where the clause starts", async () => {
    expect(await page("1. Rent.\n\n2. Extras.\n\fParking is $40.")).toBe(2);
  });
  it("don't break a sentence that runs over a page", async () => {
    const c = await citing("1. Rent is\nPage 1\n$900 per month.\nPage 2", "1", "Rent is $900 per month", 900);
    expect(c.page).toBe(1);
  });
});

describe("search_lease", () => {
  it("returns matching clauses with their IDs and exact text", async () => {
    const claude = fakeClaude([[["search_lease", { query: "parking" }], ["search_lease", { query: "sauna" }]]]);
    await review("1. Rent is $900.\n\n2. Parking is $40.", claude);
    const [found, none] = resultsAfter(claude, 0);
    expect(found.text).toBe('<clause id="2">\n2. Parking is $40.\n</clause>');
    expect(none.text).toBe("No clause contains those words.");
  });
});
