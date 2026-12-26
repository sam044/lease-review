import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { printable } from "./text";

export class LeaseFileError extends Error {}

export async function readLeaseFile(path: string): Promise<string> {
  const type = extname(path).toLowerCase();
  if (![".txt", ".md", ".markdown"].includes(type)) {
    throw new LeaseFileError(`Can't read "${path}": only text (.txt) and Markdown (.md) leases are supported. Paste the lease into a text file and try again.`);
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new LeaseFileError(code === "ENOENT" ? `There is no file at "${path}".` : `Can't read "${path}" (${code}).`);
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new LeaseFileError(`"${path}" isn't plain UTF-8 text. Save it as UTF-8 text and try again.`);
  }
  if (text.includes("\0")) throw new LeaseFileError(`"${path}" isn't a text file.`);
  text = printable(text);
  if (!text.trim()) throw new LeaseFileError(`"${path}" is empty.`);
  return text;
}
