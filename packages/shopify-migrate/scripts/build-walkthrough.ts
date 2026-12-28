import { join } from "node:path";
import { PLATFORM_KEYS, type Platform } from "../walkthrough/build.js";
import { buildFromDisk, json, paths, WALKTHROUGH_DIR, write } from "../walkthrough/files.js";
import { generateExports } from "../walkthrough/generate.js";

/**
 * Builds the /shopify walkthrough from the sample exports (spec 10.6).
 *
 *   pnpm --filter @adminigloo/shopify-migrate walkthrough            build all three
 *   pnpm --filter @adminigloo/shopify-migrate walkthrough --generate  write the exports from the generator first
 *   … walkthrough magento2                                          one platform
 *
 * First pass: with no answers on file, it writes every question the engine
 * would send to ai-requests/<platform>.json and stops. A Claude Code agent,
 * acting as the engine's AI, answers each one in ai-answers/<platform>.json.
 * Second pass: the recorded answers are replayed and judged by the engine's
 * own checks, and <platform>.json and the downloads are written.
 *
 * It never calls a model. There is no key and no client here.
 */

const args = process.argv.slice(2);
const dir = WALKTHROUGH_DIR;
const only = args.filter((a) => !a.startsWith("--")) as Platform[];
const platforms = only.length ? only : PLATFORM_KEYS;

if (args.includes("--generate")) {
  for (const ex of generateExports()) if (platforms.includes(ex.platform)) write(paths(dir, ex.platform).fixture, ex.text);
}

let waiting = 0;
for (const platform of platforms) {
  const out = await buildFromDisk(dir, platform);
  const p = paths(dir, platform);
  write(p.requests, json({ platform, note: "Every question the engine would send for this export, exactly as built. Answered in ai-answers; no AI is called.", requests: out.requests }));
  if (!out.walkthrough) {
    waiting += 1;
    console.log(`${platform}: ${out.requests.length} question(s) written to ${p.requests}; answer them in ${p.answers}, then build again.`);
    continue;
  }
  write(p.walkthrough, json(out.walkthrough));
  for (const [file, text] of Object.entries(out.downloads)) write(join(dir, file), text);
  const stages = out.walkthrough["stages"] as { kind: string; counts?: unknown; buckets?: unknown; totals?: unknown }[];
  console.log(`${platform}: built ${p.walkthrough}`);
  for (const s of stages) if (s.counts || s.buckets || s.totals) console.log(`  ${s.kind}: ${JSON.stringify(s.counts ?? s.buckets ?? s.totals)}`);
}
if (waiting > 0) process.exitCode = 2;
