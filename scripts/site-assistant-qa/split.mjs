#!/usr/bin/env node
// Splits a wave's transcripts into review slices for the panel
// (workflows/review.workflow.js): <out>/review-<n>-part-<k>.json. Takes one run
// folder or both halves. Free: reads and writes files.
//
// Usage: node split.mjs <run dir> [<run dir> ...] [--parts 8] [--out <dir>]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { reviewChats, slices } from "./lib/transcript.mjs";

const args = process.argv.slice(2);
const at = (name) => args.indexOf(name);
const parts = at("--parts") >= 0 ? Number(args[at("--parts") + 1]) : 8;
const dirs = args.filter((a, i) => !a.startsWith("--") && !["--parts", "--out"].includes(args[i - 1]));
const out = at("--out") >= 0 ? path.resolve(args[at("--out") + 1]) : path.resolve(dirs[0] ?? ".");
if (!dirs.length || !Number.isInteger(parts) || parts < 1) {
  console.error("Usage: node split.mjs <run dir> [<run dir> ...] [--parts 8] [--out <dir>]");
  process.exit(1);
}
const chats = dirs.flatMap((dir) => reviewChats(JSON.parse(readFileSync(path.join(path.resolve(dir), "transcript.json"), "utf8"))));
const seen = new Set();
for (const chat of chats) {
  if (seen.has(chat.conv)) {
    console.error(`Chat ${chat.conv} is in two runs: give each half's plan its own ids (one plan.json, --half 1 and --half 2).`);
    process.exit(1);
  }
  seen.add(chat.conv);
}
mkdirSync(out, { recursive: true });
const cut = slices(chats, parts);
cut.forEach((slice, k) => writeFileSync(path.join(out, `review-${parts}-part-${k + 1}.json`), JSON.stringify(slice, null, 1)));
console.log(`${chats.length} chats with an answer -> ${parts} slices of up to ${Math.ceil(chats.length / parts)} in ${out}`);
