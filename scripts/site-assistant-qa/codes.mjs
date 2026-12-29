#!/usr/bin/env node
// Which of the check's rules fired, from a run recorded on a deployment that
// sends diagnostics (a preview, never production), and the answers the check
// changed beyond rewording, for the judges. Free: reads and writes files.
//
// Usage: node codes.mjs <run dir> [<run dir> ...] [--dump <dir>]
// --dump writes <dir>/changed.json: {id, persona, q, previous, before (the model's
// raw reply), after (what was shown), codes}. blind.mjs turns it into blind pairs.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REWORD_CODES, changedByCheck, codeCounts, rowsOf } from "./lib/transcript.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--dump");
const dump = at >= 0 ? path.resolve(args[at + 1]) : null;
const dirs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--dump");
if (!dirs.length) {
  console.error("Usage: node codes.mjs <run dir> [<run dir> ...] [--dump <dir>]");
  process.exit(1);
}
const rows = dirs.flatMap((dir) => rowsOf(readFileSync(path.join(path.resolve(dir), "turns.jsonl"), "utf8")));
const { answers, withCodes, counts } = codeCounts(rows);
console.log(`${answers} answers, ${withCodes} with codes${withCodes === 0 ? " (this deployment sends no diagnostics: nothing to count)" : ""}`);
for (const [code, n] of counts) console.log(`${code.padEnd(24)} ${String(n).padStart(5)}  ${((100 * n) / Math.max(1, withCodes)).toFixed(1)}%${REWORD_CODES.has(code) ? "  (rewords only)" : ""}`);
const changed = changedByCheck(rows);
console.log(`changed beyond rewording: ${changed.length} answers (${((100 * changed.length) / Math.max(1, withCodes)).toFixed(1)}%)`);
if (dump) {
  mkdirSync(dump, { recursive: true });
  writeFileSync(path.join(dump, "changed.json"), JSON.stringify(changed, null, 1));
  console.log(`wrote ${changed.length} rows to ${path.join(dump, "changed.json")}`);
}
