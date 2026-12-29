#!/usr/bin/env node
// Turns changed answers (before and after a check change, or the model's raw
// reply and the shown one) into blind A/B pairs for the judges
// (workflows/judge.workflow.js), with the key kept in its own file. Free.
//
// Usage: node blind.mjs <changed.json> --out <dir> [--parts 8] [--seed <word>]
//
// <changed.json> is a list of {id, q, previous?, before, after, codes?}: from
// codes.mjs --dump, or from an app's replay of its recorded raw replies through
// the old check and the new one (the site assistant's ./test `replay`).
// Writes <dir>/ab-part-<k>.json (what the judges read) and <dir>/ab-key.json
// (which side is which: never hand it to a judge).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { blindPairs, slices } from "./lib/transcript.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
};
const file = args[0];
const out = flag("--out", null);
const parts = Number(flag("--parts", "8"));
const seed = flag("--seed", "blind");
if (!file || file.startsWith("--") || !out || !Number.isInteger(parts) || parts < 1) {
  console.error("Usage: node blind.mjs <changed.json> --out <dir> [--parts 8] [--seed <word>]");
  process.exit(1);
}
const changed = JSON.parse(readFileSync(path.resolve(file), "utf8"));
const ids = new Set();
for (const row of changed) {
  if (typeof row.id !== "string" || typeof row.before !== "string" || typeof row.after !== "string") {
    console.error("Each row needs an id, a before and an after.");
    process.exit(1);
  }
  if (ids.has(row.id)) {
    console.error(`The id ${row.id} is used twice.`);
    process.exit(1);
  }
  ids.add(row.id);
}
const { pairs, key } = blindPairs(changed, seed);
const dir = path.resolve(out);
mkdirSync(dir, { recursive: true });
slices(pairs, parts).forEach((slice, k) => writeFileSync(path.join(dir, `ab-part-${k + 1}.json`), JSON.stringify(slice, null, 1)));
writeFileSync(path.join(dir, "ab-key.json"), JSON.stringify(key, null, 1));
console.log(`${pairs.length} blind pairs -> ${parts} parts in ${dir}; the key is ab-key.json (keep it from the judges)`);
