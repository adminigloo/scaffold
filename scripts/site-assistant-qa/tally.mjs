#!/usr/bin/env node
// Counts what the panel and the judges said. Free: reads the results the
// workflows returned (saved as JSON), nothing else.
//
//   node tally.mjs review <review.json> [--against <earlier review.json>]
//       fine (showable or minor after verification), confirmed inventions per 100
//       chats, and, against an earlier wave, the difference and whether it is
//       inside the noise (±5 points at 100 chats; only the same panel compares)
//   node tally.mjs judge <judge.json> --key <ab-key.json>
//       the blind pairs unblinded: new better, old better, the same, and every
//       pair where the old answer won, with what the new one lost
import { readFileSync } from "node:fs";
import path from "node:path";
import { compareTallies, judgeLines, reviewLines, tallyJudge, tallyReview } from "./lib/tally.mjs";

const [mode, file, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const at = rest.indexOf(name);
  return at >= 0 ? rest[at + 1] : null;
};
const read = (f) => JSON.parse(readFileSync(path.resolve(f), "utf8"));
if (mode === "review" && file) {
  const now = tallyReview(read(file));
  for (const line of reviewLines(now)) console.log(line);
  const against = flag("--against");
  if (against) {
    const before = tallyReview(read(against));
    const cmp = compareTallies(now, before);
    console.log(`\nagainst ${against}: fine ${before.finePct}% -> ${now.finePct}% (${cmp.delta >= 0 ? "+" : ""}${cmp.delta} points), inventions per 100 ${before.inventionsPer100} -> ${now.inventionsPer100}`);
    console.log(cmp.withinNoise ? `  inside the noise (±${cmp.band} points at these sizes): no difference to report` : `  outside the noise (±${cmp.band} points): a difference, if the waves ran the same personas and the same panel`);
    for (const w of cmp.warnings) console.log(`  WARNING ${w}`);
  }
} else if (mode === "judge" && file && flag("--key")) {
  for (const line of judgeLines(tallyJudge(read(file), read(flag("--key"))))) console.log(line);
} else {
  console.error("Usage: node tally.mjs review <review.json> [--against <review.json>]\n       node tally.mjs judge <judge.json> --key <ab-key.json>");
  process.exit(1);
}
