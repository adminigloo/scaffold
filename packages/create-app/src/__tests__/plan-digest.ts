/**
 * A PLAN, AS ONE LINE PER FILE: `<first 16 hex of its sha256>  <path>`,
 * sorted, `/`-separated. What site-assistant-051.test.ts compares against the
 * digests of create-app 0.50.0's own output, kept in
 * `__snapshots__/site-assistant-050/`.
 *
 * TWO THINGS ARE MASKED, and only these, because they differ between two runs
 * of the same generator or between two releases without anything about the
 * project changing:
 *
 *   - every `@adminigloo/*` version range (`"^0.3.0"` and `` `…` ^0.3.0 ``), in
 *     package.json, adminigloo.json, README.md and SCAFFOLD.md: the pins move in
 *     every release (versions.test.ts makes them), and moving one is not a
 *     change to what the project does;
 *   - the random development secrets in `.env.local` (a new one every run).
 *
 * Anything else that moves — a word in a page, a line in the glue, a file
 * more or less — changes a digest, and the test names the file.
 *
 * TO WRITE THE 0.50.0 DIGESTS AGAIN (never to make a failing test pass: only
 * for the record of what 0.50.0 generated, from 0.50.0's own source, e.g. a
 * checkout of 82152db, this repository's create-app 0.50.0 release):
 *
 *   pnpm exec tsx src/__tests__/plan-digest.ts --write <dir>
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_ANSWERS, type Answers } from "../answers.js";
import { planEmit, type EmitPlan } from "../emit.js";

const TEMPLATE = fileURLToPath(new URL("../../template", import.meta.url));

const answers = (overrides: Partial<Answers>): Answers => ({ ...DEFAULT_ANSWERS, projectName: "kit-garden", ...overrides });

/**
 * The configurations whose 0.50.0 output is kept. The first three are the
 * public site assistant WITHOUT in-chat booking (one business, a companies
 * project with a marketing site, and a companies project with --booking,
 * which stays link-only); the fourth is the one in-chat booking changes.
 */
export const DIGESTED: Readonly<Record<string, Answers>> = {
  "single": answers({ tenantNoun: "none", adminShell: "minimal", includeAi: true, includeSiteAssistant: true }),
  "companies-marketing": answers({ includeAi: true, includeSiteAssistant: true, includeMarketing: true }),
  "companies-booking": answers({ includeAi: true, includeSiteAssistant: true, includeBooking: true, includeEmail: true }),
  "single-booking": answers({ tenantNoun: "none", adminShell: "minimal", includeAi: true, includeSiteAssistant: true, includeBooking: true }),
};

/** A file's text with the release's pins and the run's secrets masked (see the header). */
export function masked(path: string, text: string): string {
  let out = text.replace(/(@adminigloo\/[a-z0-9-]+(?:"|`)?:?\s*"?)\^\d+\.\d+\.\d+/g, "$1^x.y.z");
  if (path === ".env.local") out = out.replace(/^([A-Z0-9_]*SECRET=).+$/gm, "$1(random)");
  // The generator's own version ("Made by create-app 0.51.0", adminigloo.json's generator) moves with
  // every release; it reads as the release the digests were taken from, so nothing else may move.
  if (GENERATOR_STAMPED.has(path)) out = out.split(GENERATOR_VERSION).join(DIGEST_RELEASE);
  return out;
}

/** The create-app release the stored digests were taken from. */
export const DIGEST_RELEASE = "0.50.0";
/** The files that print the generator's own version. */
const GENERATOR_STAMPED = new Set(["README.md", "SCAFFOLD.md", "adminigloo.json"]);
const GENERATOR_VERSION: string = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

/** `<hash>  <path>` per file, sorted by path. */
export function digestLines(plan: EmitPlan): string[] {
  return [...plan.files]
    .map(([path, text]) => {
      const posix = path.split(sep).join("/");
      return [posix, createHash("sha256").update(masked(posix, text)).digest("hex").slice(0, 16)] as const;
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, hash]) => `${hash}  ${path}`);
}

export function planFor(name: string): Promise<EmitPlan> {
  const chosen = DIGESTED[name];
  if (!chosen) throw new Error(`no digested configuration named ${name}`);
  return planEmit(TEMPLATE, "/out", chosen);
}

/** `--write <dir>`: one `<name>.txt` per configuration. */
async function write(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  for (const name of Object.keys(DIGESTED)) {
    writeFileSync(join(dir, `${name}.txt`), `${digestLines(await planFor(name)).join("\n")}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf("--write");
  const dir = at === -1 ? undefined : process.argv[at + 1];
  if (!dir) {
    console.error("usage: tsx src/__tests__/plan-digest.ts --write <dir>");
    process.exit(2);
  }
  await write(dir);
}
