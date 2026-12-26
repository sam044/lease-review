import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { LeaseFileError, readLeaseFile } from "./lease-file";
import { DEFAULT_MODEL } from "./models";
import { renderReport, renderUsage } from "./render";
import { reviewLease } from "./review";
import { terminalRenter } from "./terminal";

const HELP = `Usage: npm run review -- <lease.txt|lease.md> [options]

Reports every charge a Virginia residential lease can make you pay.

  --out <file>     Also save the report to a file
  --model <id>     Claude model to use (default: ${DEFAULT_MODEL})
  --help           Show this message

The full text of the lease is sent to Anthropic, whose Claude model reads it.
Needs Anthropic credentials, such as ANTHROPIC_API_KEY.`;

class UsageError extends Error {}

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { out: { type: "string" }, model: { type: "string" }, help: { type: "boolean" } },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

async function main(): Promise<number> {
  const { values, positionals } = readArgs();
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (positionals.length !== 1) throw new UsageError("Give one lease file.");
  const [path] = positionals;
  if (values.out && resolve(values.out) === resolve(path)) {
    throw new UsageError("--out would overwrite the lease. Choose another file.");
  }

  const lease = await readLeaseFile(path);
  console.error("Sending the full text of this lease to Anthropic, whose Claude model reads it...\n");
  const renter = terminalRenter();
  const { report, usage } = await reviewLease(lease, new Anthropic(), renter.ask, { model: values.model })
    .finally(renter.close);

  const text = renderReport(report);
  console.log(text);
  console.error(renderUsage(usage));
  if (values.out) {
    await writeFile(values.out, text);
    console.error(`Report saved to ${values.out}`);
  }
  return report.complete ? 0 : 2;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof UsageError) console.error(`${error.message}\n\n${HELP}`);
    else if (error instanceof LeaseFileError) console.error(error.message);
    else console.error(error);
    process.exitCode = 1;
  },
);
