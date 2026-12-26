import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { DEFAULT_MODEL } from "../src/models";
import { loadCases } from "./cases";
import { claudeFromKey } from "./fake";
import { runEval, summarize } from "./run";

const HELP = `Usage: npm run eval -- [options]

Runs the review on the test leases and scores it. Free by default: a stand-in
for Claude answers from the key, which checks the keys and the eval itself.

  --live             Use Claude. This costs money and needs --limit
  --limit <dollars>  Stop before spending more than this
  --model <id>       Claude model (default: ${DEFAULT_MODEL})
  --runs <n>         Times to run each lease (default: 1)
  --set <name>       tuning, held-back or all (default: tuning if live, otherwise all)
  --case <name>      Run one lease
  --help             Show this message`;

const here = fileURLToPath(new URL(".", import.meta.url));

function fail(message: string): never {
  console.error(`${message}\n\n${HELP}`);
  process.exit(1);
}

function readArgs() {
  try {
    return parseArgs({
      options: {
        live: { type: "boolean", default: false },
        limit: { type: "string" },
        model: { type: "string", default: DEFAULT_MODEL },
        runs: { type: "string", default: "1" },
        set: { type: "string" },
        case: { type: "string" },
        help: { type: "boolean" },
      },
    }).values;
  } catch (error) {
    return fail((error as Error).message);
  }
}

const args = readArgs();
if (args.help) {
  console.log(HELP);
  process.exit(0);
}
const runs = Number(args.runs);
if (!Number.isInteger(runs) || runs < 1) fail("--runs must be a whole number above zero.");
const limitUsd = args.live ? Number(args.limit) : Infinity;
if (!(limitUsd > 0)) fail("--live needs --limit, in dollars.");
const set = args.set ?? (args.live ? "tuning" : "all");
if (!["tuning", "held-back", "all"].includes(set)) fail(`There is no set called "${set}".`);

const cases = (await loadCases(join(here, "cases")))
  .filter((c) => (set === "all" || c.key.set === set) && (!args.case || c.name === args.case));
if (!cases.length) fail("No lease matches. A held-back lease needs --set held-back when live.");
const unread = cases.filter((c) => c.key.set === "held-back" && c.key.status === "draft");
if (args.live && unread.length) {
  fail(`Held-back leases can't go to Claude until their answer keys are reviewed: ${unread.map((c) => c.name).join(", ")}.`);
}

const claude = args.live ? new Anthropic() : null;
const folder = join(here, "runs", new Date().toISOString().replace(/[:.]/g, "-"));
await mkdir(folder, { recursive: true });

const { results, spentUsd, stoppedEarly } = await runEval({
  cases,
  runs,
  model: args.model,
  limitUsd,
  claudeFor: (c) => claude ?? claudeFromKey(c),
  onResult: async (r) => {
    await writeFile(join(folder, `${r.case}-${r.run}.json`), JSON.stringify(r, null, 2));
    console.error(`${r.case}, run ${r.run}: ${r.score.found.length} found, ${r.score.missed.length} missed${r.report.complete ? "" : ` (incomplete: ${r.report.incompleteReason})`}`);
  },
});

const heading = args.live ? `# Eval on ${args.model}` : "# Eval against a stand-in for Claude\n\nThis checks the answer keys and the eval, not Claude.";
const planned = cases.length * runs;
const cut = stoppedEarly ? `\n\n**Stopped at the spending limit after ${results.length} of ${planned} runs.**` : "";
const text = `${heading}${cut}\n\n${summarize(results)}\n\nSpent: $${spentUsd.toFixed(4)}\n`;
await writeFile(join(folder, "summary.md"), text);
console.log(`\n${text}`);
console.error(`Saved to ${folder}`);
