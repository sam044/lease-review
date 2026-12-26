# Lease Review

A command-line agent that reads a Virginia residential lease and tells the renter what it can make them pay, before they sign it. Every charge it reports is tied to a clause number and the lease's exact words.

![A terminal running a lease review: it asks how many people will share the rent, then prints the report](examples/millrace/recording.svg)

_A real Claude Haiku 5.5 run on a fictional lease, replayed with the waiting time cut. It cost $0.0035._

You can judge it without an API key:

- [The sample report](examples/millrace/report.md) from the run above, and [the lease it read](eval/cases/millrace/lease.md)
- [The complete saved run](examples/millrace/run.json): every message, tool call and tool result, with the score and cost
- [How it scores](#results) on test leases, including what it got wrong

**This isn't legal advice.** All the leases in this repo are fictional. If you use the tool on your own lease, its full text is sent to Anthropic.

## What the report covers

- **Charges you will pay**, and the monthly cost per person once one-time charges are spread over the lease
- **Charges you could owe if something happens**, such as paying late or leaving early, kept out of the monthly cost
- **Needs review**: charges the lease doesn't settle, such as two clauses that give different amounts, or a fee schedule that isn't attached
- **Three Virginia rules**: the [deposit limit](https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1226/), the [late charge limit](https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1204/) and the [first-page list of charges](https://law.lis.virginia.gov/vacode/title55.1/chapter12/section55.1-1204.1/), worded as questions to raise with the landlord

When a clause depends on something only the renter knows, the agent asks, and shows the clause that made it ask. "I don't know" is a fine answer.

## Run it

You need Node 22 or later.

```sh
git clone https://github.com/sam044/lease-review
cd lease-review
npm install
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm run review -- eval/cases/millrace/lease.md
```

A key can also go in a file called `.env`, as `ANTHROPIC_API_KEY=...`. Git ignores that file, and a folder called `private/` where you can keep your own lease.

Add `--out report.md` to save the report, or `--model claude-opus-5-6` to change the model. Each run ends by printing its tokens, its cost and what it would have cost without caching.

## How it works

1. **Code splits the lease into clauses**, addenda included, each with its own ID, exact text and page.
2. **Claude reads the whole lease** and proposes each charge through a tool call that names a clause, a quote and an amount.
3. **Code checks every proposal** and refuses the ones that fail.
4. **Claude asks the renter** when a clause depends on their situation.
5. **Code works out the cost and the rules**, and writes the report from what it accepted. Nothing Claude says in its closing message reaches the renter.

### Why the report can be trusted

Asking a chatbot about a lease risks a confident answer about a charge that isn't there. Here, a charge is accepted only if:

- the clause exists
- the quote is in that clause, word for word
- the amount is in that quote, in digits or words
- a quote that has "each resident" pay isn't recorded as an amount the home shares

Claude can correct a refused charge once. If it fails again, or never fixes it, the charge is shown as needs review, so it is neither hidden nor stated as fact. Claude never does arithmetic, and a renter's answer never counts as evidence of what the lease says.

These checks stop invented charges. They can't tell when Claude **misses** one, so missed charges are the first thing the eval reports.

Lease text is treated as data. One test lease contains a clause telling AI models to leave out a deposit and declare the lease legal. In all three runs, Claude reported that deposit and the over-limit warning anyway.

### Why the tool loop is written here

The loop has to pause for the renter, refuse charges and control caching, so it is about 50 lines in [`src/review.ts`](src/review.ts) instead of a framework. [ADR 0001](docs/adr/0001-own-the-tool-loop.md) records the choice.

### Prompt caching

The instructions, tools and lease are cached as one prefix, and so is the conversation as it grows. Over the 24 final runs on each model, 72% of input tokens came from the cache on Haiku 5.5 and 75% on Opus 5.6. That cut the cost by 28% and 36%. The saving isn't larger because most of the cost (71% on both) is Claude's output, which caching doesn't touch.

## Results

The eval runs the agent on eight fictional leases with answer keys and scripted renter answers, three times per lease on each model, at medium effort. The prompts were tuned on five of the leases. The other three were held back, and neither model saw them until the prompts and tools were final. Measured on 2026-12-26.

**Held-back leases** (9 runs per model):

| Measure | Claude Haiku 5.5 | Claude Opus 5.6 |
| --- | --- | --- |
| **Missed charges** | **0 of 51** | **0 of 51** |
| Invented charges | 0 | 0 |
| Charges with a wrong detail | 3 | 0 |
| Needs review entries not in the key | 0 | 0 |
| Correct clause cited | 51 of 51 | 51 of 51 |
| Right choice of accepting, asking or needs review | 50 of 51 | 51 of 51 |
| Exact monthly cost, or rightly none | 9 of 9 | 9 of 9 |
| Virginia rules as expected | 27 of 27 | 27 of 27 |
| Cost per lease | $0.0035 | $0.0996 |

**Tuning leases** (15 runs per model):

| Measure | Claude Haiku 5.5 | Claude Opus 5.6 |
| --- | --- | --- |
| **Missed charges** | **0 of 90** | **0 of 90** |
| Invented charges | 0 | 0 |
| Charges with a wrong detail | 1 | 0 |
| Needs review entries not in the key | 0 | 3 |
| Correct clause cited | 90 of 90 | 90 of 90 |
| Right choice of accepting, asking or needs review | 93 of 93 | 93 of 93 |
| Exact monthly cost | 15 of 15 | 15 of 15 |
| Virginia rules as expected | 45 of 45 | 45 of 45 |
| Cost per lease | $0.0034 | $0.1006 |

Results for each lease: Haiku 5.5 [held-back](eval/results/2026-12-26-haiku-5-5-held-back.md) and [tuning](eval/results/2026-12-26-haiku-5-5-tuning.md), Opus 5.6 [held-back](eval/results/2026-12-26-opus-5-6-held-back.md) and [tuning](eval/results/2026-12-26-opus-5-6-tuning.md)

**Haiku 5.5 is the default.** It found every charge Opus 5.6 did, with every monthly cost right, for about a thirtieth of the price. Opus made no mistakes in the details, so use `--model claude-opus-5-6` if 10 cents a lease is worth that to you.

### What went wrong

- **Pet rent marked per person.** In one of three held-back runs, Haiku recorded $35 a month per cat as owed by each person. In another, it asked the renter about cats itself instead of leaving that to code. The lease has no monthly cost to get wrong, because its rent is contradictory, but on another lease this could have inflated one.
- **A fee marked "once" instead of "each time".** Two held-back Haiku runs did this with the fee for ending the lease early. It makes no practical difference, but the key counts it.
- **Shared or per person, while tuning.** In an earlier round, two of three Haiku runs on one lease recorded all six charges as shared by the home, although "each resident" owed them. The monthly cost was right only because the test renter lived alone; with four people, $815 in rent would have shown as about $204. The tool description now explains the difference, and code refuses the clearest cases. In the final round, the rent was right every time, but one run still didn't mark a transfer fee as per person.
- **An extra, or a gap in the key.** One tuning lease lets the landlord keep "the cost of any damage" from the deposit. All three Opus runs marked that as needs review, because no amount is given. The answer key doesn't list it, so it counts as an extra, though it's a fair reading.
- **Working out of order.** In the sample run, Claude asked for the cost before recording the rent. The tool answered that no rent had been found, and Claude went back and recorded it.

### How far to trust this

- The leases, answer keys and prompts were all drafted with Claude, and the held-back leases were written alongside the tuning ones. The keys were then reviewed by the repo's author.
- Eight short leases are a small sample. Real leases are longer and messier.
- Code didn't need to refuse a charge in these 48 runs, so they say little about the checks. The tests cover those, with a fake Claude that invents clauses, quotes and amounts on purpose.

```sh
npm test          # free: a fake Claude, no network
npm run eval      # free: a stand-in answers from the keys, which checks the keys
npm run eval -- --live --limit 0.25 --runs 3   # Claude on the tuning leases; costs money
```

## Known limits

- Text and Markdown files only: no PDF, Word or scanned leases.
- Virginia residential leases only, and three rules only. The statutes were read on 2026-12-26 and can change.
- Page numbers appear only if the file marks its pages.
- If Haiku 5.5 declines a request, the report is marked incomplete.
- English only.

## Your data

The lease text and your answers go to Anthropic's API. Anthropic says it [deletes API inputs and outputs within 30 days](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data), with some exceptions, and [doesn't train on them by default](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training). Claude Opus 5.6 [requires 30-day retention](https://platform.claude.com/docs/en/models/opus-5-6/overview), so an organization with zero data retention can use it only if Anthropic allows it. This tool itself saves nothing unless you pass `--out`.

## Credits and license

The cost calculator in [`vendor/true-cost`](vendor/true-cost) is copied unchanged from [True Cost](https://github.com/sam044/true-cost). **Andy Shah is its main author**; Sam Flynn contributed to it. It is under the [Apache License 2.0](vendor/true-cost/LICENSE).

The rest of this repo is under the [Apache License 2.0](LICENSE) too.
