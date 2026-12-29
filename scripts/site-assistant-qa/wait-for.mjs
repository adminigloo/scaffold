#!/usr/bin/env node
// Waits for the relay to finish a round, so the wave workflow can write the
// next questions: one command, one answer, no loop of agent turns.
// Free: reads two file names, nothing else.
//
// Usage: node wait-for.mjs <run dir> <round> [--minutes 9]
// Prints "ready" when <run>/round-<round>.done exists, "finished" when the
// driver has exited, or "waiting" when the minutes run out (run it again).
import { existsSync } from "node:fs";
import path from "node:path";

const [dir, round, ...rest] = process.argv.slice(2);
const at = rest.indexOf("--minutes");
const minutes = at >= 0 ? Number(rest[at + 1]) : 9;
if (!dir || !round || !/^\d+$/.test(round) || !Number.isFinite(minutes) || minutes <= 0) {
  console.error("Usage: node wait-for.mjs <run dir> <round> [--minutes 9]");
  process.exit(1);
}
const done = path.join(path.resolve(dir), `round-${round}.done`);
const finished = path.join(path.resolve(dir), "finished");
const deadline = Date.now() + minutes * 60_000;
const timer = setInterval(() => {
  if (existsSync(done)) stop("ready");
  else if (existsSync(finished)) stop("finished");
  else if (Date.now() > deadline) stop("waiting");
}, 2_000);
function stop(word) {
  clearInterval(timer);
  console.log(word);
}
if (existsSync(done)) stop("ready");
else if (existsSync(finished)) stop("finished");
