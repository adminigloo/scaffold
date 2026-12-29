#!/usr/bin/env node
/**
 * NO PRIVATE NAMES IN THE REPO (2026-12-29).
 *
 * Scans every tracked text file (`git ls-files`) for the names in the
 * PRIVATE_NAMES environment variable: clients, people and projects that must
 * not appear in the toolkit. The list lives only in the environment of the
 * command that runs this, never in the repo, so the check itself names no one:
 *
 *   PRIVATE_NAMES="First Name,other-name,..." pnpm check:names
 *
 * Matching ignores case and finds a name anywhere in a word ("acme" matches
 * "AcmeCo"). A space in a name also matches a line break with a comment's
 * leader (` * `, `// `, `# `, `> `) in between, so a name a comment wrapped
 * onto two lines is still found. A tracked file whose path holds a name is a
 * hit too. Binary files (a NUL byte in their first 8000 bytes, git's own
 * test) are checked by path only.
 *
 * Prints each hit as file:line and exits 1 if there is any; exits 0 when there
 * is none. Without PRIVATE_NAMES it says so and exits 0, so CI and a fresh
 * checkout run it without the list.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Paths this check skips, and why: none. This repository is public, so every
 * tracked file is checked, agent notes included (it tracks no CLAUDE.md or
 * .claude/; one added later is checked like any other file). A rule here
 * would be `{ path: "file" }` or `{ prefix: "folder/" }` with its reason.
 */
const IGNORED = [];
const isIgnored = (file) => IGNORED.some((rule) => (rule.path ? file === rule.path : file.startsWith(rule.prefix)));

const names = (process.env.PRIVATE_NAMES ?? "")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);

if (names.length === 0) {
  console.log("check-private-names: skipped: PRIVATE_NAMES not set");
  process.exit(0);
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A space in a name: any run of whitespace, with a comment leader allowed between. */
const GAP = String.raw`(?:\s|\*|\/\/|#|>)+`;
const patterns = names.map((name) => ({
  name,
  regex: new RegExp(name.split(/\s+/).map(escape).join(GAP), "gi"),
}));

const files = execFileSync("git", ["-C", ROOT, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })
  .split("\0")
  .filter(Boolean)
  .filter((file) => !isIgnored(file));

const hits = [];
let scanned = 0;

for (const file of files) {
  for (const { name, regex } of patterns) {
    regex.lastIndex = 0;
    if (regex.test(file)) hits.push({ file, line: 0, name, text: "(in the file's path)" });
  }

  let buffer;
  try {
    buffer = readFileSync(path.join(ROOT, file));
  } catch (error) {
    if (error.code === "ENOENT") continue; // tracked but deleted in the working tree
    throw error;
  }
  if (buffer.subarray(0, 8000).includes(0)) continue;
  scanned += 1;

  const text = buffer.toString("utf8");
  const lineStarts = [0];
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const lineOf = (index) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid] <= index) low = mid;
      else high = mid - 1;
    }
    return low;
  };

  for (const { name, regex } of patterns) {
    regex.lastIndex = 0;
    for (let match = regex.exec(text); match; match = regex.exec(text)) {
      const line = lineOf(match.index);
      const end = text.indexOf("\n", lineStarts[line]);
      const full = text.slice(lineStarts[line], end === -1 ? text.length : end).replace(/\r$/, "").trim();
      hits.push({ file, line: line + 1, name, text: full.length > 160 ? `${full.slice(0, 157)}...` : full });
    }
  }
}

for (const hit of hits) {
  console.log(`${hit.line ? `${hit.file}:${hit.line}` : hit.file}: "${hit.name}": ${hit.text}`);
}

const hitFiles = new Set(hits.map((hit) => hit.file)).size;
const skipped = IGNORED.map((rule) => rule.path ?? rule.prefix).join(", ") || "nothing";
if (hits.length > 0) {
  console.log(`check-private-names: ${hits.length} hit(s) in ${hitFiles} file(s); ${scanned} text files scanned for ${names.length} name${names.length === 1 ? "" : "s"} (skipped: ${skipped})`);
  process.exit(1);
}
console.log(`check-private-names: 0 hits; ${scanned} text files scanned for ${names.length} name${names.length === 1 ? "" : "s"} (skipped: ${skipped})`);
