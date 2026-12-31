#!/usr/bin/env node
// @ts-check
//
// THE MARKETING DOCTOR: a static check of a project's own files for the five
// marketing-pro mistakes that have actually happened (see
// docs/marketing-bundle.md's "Pitfalls already hit"), none of which a build
// or a type-check catches:
//
//   1. An ad tag is wired (an env name like NEXT_PUBLIC_META_PIXEL_ID is read
//      somewhere) but the matching domain-verification tag never was —
//      Meta/Pinterest refuse a catalog or ad feature on an unverified domain.
//   2. An ad tag is wired but the privacy page's subprocessor table never
//      names that platform — the policy must say who gets the data BEFORE
//      the pixel goes live, not after (an event app's shipped policy said "we
//      do not share it with advertisers" while ad tags were already wired).
//   3. A `*_TEST_EVENT_CODE` env name is given a real value in a file this
//      project would actually ship (vercel.json, a committed `.env*` that
//      isn't a `.example`/`.sample`) — leaving one set while real ads run
//      diverts every real sale into that platform's Test Events tool
//      instead of counting it.
//   4. marketing-pro's ad-spend cron route exists but vercel.json's `crons`
//      array never schedules it — the daily Meta spend re-import silently
//      never runs.
//   5. An ad tag, or marketing-pro's hashed-email-matching switch, is wired
//      in this project's own code while the privacy content FLATLY DENIES
//      sharing data with advertisers or using advertising cookies — the
//      exact contradiction a real app shipped (an event app, December 2026:
//      its live policy said "We do not share it with advertisers" and "We
//      do not use advertising cookies" while ad tags were already wired, and
//      analytics_ad_tags.send_hashed_email makes the same mistake possible
//      for hashed-email matching with no code change at all — an admin can
//      flip that switch on at any time).
//
// CHECKS 2 AND 5 READ TWO KINDS OF "PRIVACY CONTENT": `src/legal.ts` (the
// generated DATA record — derived, pinned to the packages installed) AND
// every rendered `page.*` under `app/` whose path names "privacy" (hand-
// written prose a person edits freely — the event app's own contradiction
// lived in its POLICY PAGE, not in any generated record, and a doctor that
// read only the record would have missed it).
//
// UNLIKE scripts/seo-doctor (the SEO & AEO bundle's own doctor — see
// docs/seo-bundle.md), this doctor makes NO network call: every
// check reads only the files a project would already commit. It cannot see
// what value a hosting provider's dashboard actually has for an env var
// (nor should it try to — keys stay off this computer), so "wired" below
// means "this project's own source or config NAMES the variable", not "the
// variable holds a live value".
//
//   node scripts/marketing-doctor/marketing-doctor.mjs --project <folder>
//
// Exit code 1 when any check FAILs, 2 on a usage error, 0 otherwise (PASS or
// SKIP only). Options:
//   --project <folder>   The project's root folder (with package.json)
//   --json                Print the results as JSON instead of text

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * @typedef {"PASS" | "FAIL" | "SKIP"} CheckStatus
 * @typedef {{ id: string, status: CheckStatus, detail: string }} CheckResult
 */

/** Env names read for the five ad platforms' browser pixels (create-app 0.49's `@adminigloo/analytics/ads`; LinkedIn added 0.10). */
export const AD_TAG_ENV_NAMES = /** @type {const} */ ({
  meta: "NEXT_PUBLIC_META_PIXEL_ID",
  google: "NEXT_PUBLIC_GOOGLE_TAG_ID",
  tiktok: "NEXT_PUBLIC_TIKTOK_PIXEL_ID",
  pinterest: "NEXT_PUBLIC_PINTEREST_TAG_ID",
  linkedin: "NEXT_PUBLIC_LINKEDIN_PARTNER_ID",
});

/** The two domain-verification tags a wired Meta or Pinterest pixel needs before that platform will trust this domain. LinkedIn has no domain-verification step in this bundle, so it's deliberately not here — see check 1's own doc comment. */
export const VERIFICATION_ENV_NAMES = /** @type {const} */ ({
  meta: "NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION",
  pinterest: "NEXT_PUBLIC_PINTEREST_DOMAIN_VERIFICATION",
});

/** The platform name the privacy page's subprocessor table is expected to use for each wired pixel (matched loosely; a project may write "Google Ads and Analytics" for the google row, which still contains "Google"). */
export const PRIVACY_PLATFORM_NAMES = /** @type {const} */ ({
  meta: "Meta",
  google: "Google",
  tiktok: "TikTok",
  pinterest: "Pinterest",
  linkedin: "LinkedIn",
});

/** The two test-event-code env names that must never carry a real value in a file this project would ship. */
export const TEST_EVENT_CODE_ENV_NAMES = ["META_CAPI_TEST_EVENT_CODE", "TIKTOK_EVENTS_TEST_EVENT_CODE"];

/** Files read looking for env names that are merely NAMED (declared, documented, imported) — a project's whole source tree in spirit; callers pass whichever text they have. */
function mentionsEnvName(sources, name) {
  return sources.some((text) => text.includes(name));
}

/**
 * Check 1 — verification tags. For each of Meta/Pinterest: if the pixel env
 * name appears anywhere in the project's sources, the matching verification
 * env name must appear too. LinkedIn is not part of this check: it has no
 * domain-verification step in this bundle (confirmed against its own docs —
 * a wired LinkedIn Insight Tag needs no matching verification env name).
 *
 * @param {readonly string[]} sources every source file's text, concatenation-searched
 * @returns {CheckResult}
 */
export function checkVerificationTags(sources) {
  /** @type {string[]} */
  const missing = [];
  for (const platform of /** @type {const} */ (["meta", "pinterest"])) {
    const wired = mentionsEnvName(sources, AD_TAG_ENV_NAMES[platform]);
    const verified = mentionsEnvName(sources, VERIFICATION_ENV_NAMES[platform]);
    if (wired && !verified) missing.push(platform);
  }
  if (missing.length === 0) {
    return { id: "verification-tags", status: "PASS", detail: "Every wired Meta/Pinterest pixel has a matching domain-verification env name in the project." };
  }
  return {
    id: "verification-tags",
    status: "FAIL",
    detail: `${missing.map((p) => PRIVACY_PLATFORM_NAMES[p]).join(" and ")} pixel env name is wired with no matching domain-verification env name (${missing.map((p) => VERIFICATION_ENV_NAMES[p]).join(", ")}). ${missing.includes("meta") ? "Meta will not let a catalog feed or domain-scoped ad feature use this domain until it is verified. " : ""}${missing.includes("pinterest") ? "Pinterest will not trust a saved Pin's rich metadata from this domain until it is verified." : ""}`.trim(),
  };
}

/**
 * Check 2 — privacy clause. For each ad-tag platform wired anywhere in the
 * project, the privacy/legal content must name that platform.
 *
 * @param {readonly string[]} sources every source file's text
 * @param {readonly string[]} privacySources the privacy/legal page's own text (src/legal.ts, the rendered privacy page, or both — pass whatever the project has)
 * @returns {CheckResult}
 */
export function checkPrivacyClause(sources, privacySources) {
  if (privacySources.length === 0) {
    return { id: "privacy-clause", status: "SKIP", detail: "No privacy/legal content given to check (pass src/legal.ts or the rendered privacy page)." };
  }
  const privacyText = privacySources.join("\n");
  /** @type {string[]} */
  const missing = [];
  for (const platform of /** @type {const} */ (["meta", "google", "tiktok", "pinterest", "linkedin"])) {
    const wired = mentionsEnvName(sources, AD_TAG_ENV_NAMES[platform]);
    if (!wired) continue;
    const named = privacyText.toLowerCase().includes(PRIVACY_PLATFORM_NAMES[platform].toLowerCase());
    if (!named) missing.push(PRIVACY_PLATFORM_NAMES[platform]);
  }
  if (missing.length === 0) {
    return { id: "privacy-clause", status: "PASS", detail: "Every wired ad-tag platform is named in the privacy content." };
  }
  return {
    id: "privacy-clause",
    status: "FAIL",
    detail: `An ad tag is wired for ${missing.join(", ")}, but the privacy content never names ${missing.length > 1 ? "them" : "it"}. The policy must name the ad partner and disclose the server-side copy (if marketing-pro is on) BEFORE the pixel goes live — an event app's shipped policy said "we do not share it with advertisers" while ad tags were already wired.`,
  };
}

/** Phrases a privacy page sometimes ships that flatly contradict running an ad tag or sending hashed-email matching data at all — the exact wording a real, shipped policy had. Matched case-insensitively, as a plain substring (no fuzzy wording beyond this list — a project is free to phrase its policy however it likes; this only catches these specific, already-seen denials). */
export const PRIVACY_DENIAL_PHRASES = ["not used for advertising", "do not share it with advertisers", "do not use advertising cookies"];

/** Source markers for marketing-pro's hashed-email-matching switch (the admin form's checkbox, the schema column, the server read) — present in a project's own files whenever marketing-pro is installed, REGARDLESS of whether the switch's live database value happens to be on. Like every other "wired" check here, this doctor can't read that live value and doesn't try to. */
const EMAIL_MATCHING_MARKERS = ["sendHashedEmail", "send_hashed_email"];

/**
 * Check 5 — a privacy-text contradiction. If an ad tag is wired, OR this
 * project carries marketing-pro's hashed-email-matching switch at all (an
 * admin can turn that on with no further code change, so its mere presence
 * is the thing that matters here, not today's database value), AND the
 * privacy content still carries one of `PRIVACY_DENIAL_PHRASES`, that is a
 * standing contradiction: the policy promises something the code is already
 * able to break the moment someone wires an ID or flips a switch.
 *
 * @param {readonly string[]} sources every source file's text
 * @param {readonly string[]} privacySources the privacy/legal page's own text (src/legal.ts, the rendered privacy page, or both)
 * @returns {CheckResult}
 */
export function checkPrivacyContradiction(sources, privacySources) {
  if (privacySources.length === 0) {
    return { id: "privacy-contradiction", status: "SKIP", detail: "No privacy/legal content given to check (pass src/legal.ts or the rendered privacy page)." };
  }
  const adTagWired = Object.values(AD_TAG_ENV_NAMES).some((name) => mentionsEnvName(sources, name));
  const emailMatchingAvailable = EMAIL_MATCHING_MARKERS.some((marker) => mentionsEnvName(sources, marker));
  if (!adTagWired && !emailMatchingAvailable) {
    return { id: "privacy-contradiction", status: "PASS", detail: "No ad tag is wired and marketing-pro's hashed-email-matching switch isn't in this project, so there is nothing for the privacy content to contradict." };
  }
  const privacyText = privacySources.join("\n").toLowerCase();
  const found = PRIVACY_DENIAL_PHRASES.filter((phrase) => privacyText.includes(phrase));
  if (found.length === 0) {
    return { id: "privacy-contradiction", status: "PASS", detail: "The privacy content carries none of the known denial phrases." };
  }
  const subject = adTagWired && emailMatchingAvailable ? "An ad tag is wired, and marketing-pro's hashed-email-matching switch is" : adTagWired ? "An ad tag is" : "Marketing-pro's hashed-email-matching switch is";
  return {
    id: "privacy-contradiction",
    status: "FAIL",
    detail:
      `${subject} present in this project's own code, but the privacy content says ${found.map((p) => `"${p}"`).join(" and ")} — the same contradiction a real app shipped (an event app, December 2026: its live policy said "We do not share it with advertisers" and "We do not use advertising cookies" while ad tags were already wired). ` +
      `Fix the words before the tag goes live or the switch is turned on, never after.`,
  };
}

/**
 * Check 3 — a TEST_EVENT_CODE env name must never be ASSIGNED a non-empty
 * value in a file this project would actually ship. Being merely declared
 * (an optional zod field in src/env.ts, a bare name in .env.example with no
 * value, a mention in a comment) is fine and expected; this only flags a
 * real value sitting in a file a deploy would read.
 *
 * @param {Readonly<Record<string, string>>} shippedConfigFiles path -> text, for files like "vercel.json", ".env", ".env.production" (never pass a ".example"/".sample" file — the caller filters those out, same as it would never read a real secret off this computer)
 * @returns {CheckResult}
 */
export function checkTestEventCodeInProd(shippedConfigFiles) {
  /** @type {string[]} */
  const hits = [];
  for (const [path, text] of Object.entries(shippedConfigFiles)) {
    for (const name of TEST_EVENT_CODE_ENV_NAMES) {
      // "NAME=value", "NAME: value", or "\"NAME\": \"value\"" (the closing
      // quote of a JSON key sits between NAME and the colon) — any non-empty
      // right-hand side counts; NAME alone, NAME=, or NAME: "" does not.
      const assigned = new RegExp(`${name}["']?\\s*[:=]\\s*["']?([^"'\\n,}]+)`).exec(text);
      if (assigned && assigned[1].trim().length > 0) hits.push(`${name} in ${path}`);
    }
  }
  if (hits.length === 0) {
    return { id: "test-event-code-in-prod", status: "PASS", detail: "No test-event-code env name carries a value in a shipped config file." };
  }
  return {
    id: "test-event-code-in-prod",
    status: "FAIL",
    detail: `${hits.join("; ")} — a test-event-code left set while real ads run diverts every real sale to that platform's Test Events tool instead of counting it. Remove it once testing is done, or move it to a preview-only env scope.`,
  };
}

/**
 * Check 4 — if marketing-pro's ad-spend cron route exists, vercel.json must
 * schedule it, or the daily Meta spend re-import silently never runs.
 *
 * @param {boolean} adSpendRouteExists whether app/api/cron/ad-spend/route.ts (or src/server/marketing-pro.ts) exists
 * @param {string | undefined} vercelJsonText the project's vercel.json text, if it has one
 * @returns {CheckResult}
 */
export function checkAdSpendCron(adSpendRouteExists, vercelJsonText) {
  if (!adSpendRouteExists) {
    return { id: "ad-spend-cron", status: "SKIP", detail: "marketing-pro's ad-spend route isn't in this project." };
  }
  if (!vercelJsonText) {
    return { id: "ad-spend-cron", status: "FAIL", detail: "marketing-pro's ad-spend route exists but there is no vercel.json to schedule it." };
  }
  let crons;
  try {
    crons = JSON.parse(vercelJsonText).crons;
  } catch {
    return { id: "ad-spend-cron", status: "FAIL", detail: "vercel.json could not be parsed as JSON." };
  }
  const scheduled = Array.isArray(crons) && crons.some((c) => c && c.path === "/api/cron/ad-spend");
  if (scheduled) {
    return { id: "ad-spend-cron", status: "PASS", detail: "vercel.json schedules /api/cron/ad-spend." };
  }
  return {
    id: "ad-spend-cron",
    status: "FAIL",
    detail: "marketing-pro's ad-spend route exists but vercel.json's crons array never schedules /api/cron/ad-spend — the daily Meta ad-spend re-import never runs, and the Paid Campaigns report's spend side silently stays empty.",
  };
}

/**
 * Every `page.{tsx,ts,jsx,js}` under `app/` whose path names "privacy"
 * (`app/(site)/privacy/page.tsx`, `app/privacy-choices/page.tsx`, a nested
 * `app/legal/privacy/page.tsx`, …) — the actual rendered page a visitor
 * reads, which can say something `src/legal.ts`'s generated record does not:
 * `src/legal.ts` is a derived DATA record (checked separately, by check 2
 * above), but the PAGE itself is free-form prose a person edits by hand, and
 * that prose is exactly where the real, already-shipped contradiction this
 * doctor is named for lived (an event app's policy page, not its data
 * record, said "We do not share it with advertisers").
 *
 * Bounded to `app/` (never the whole project — no risk of a careless walk
 * reaching `node_modules`), and to a page file's own small size category by
 * construction (Next.js `page.*` files are hand-written route components,
 * never generated bundles) — still capped at a few hundred files visited so
 * a pathological tree can't turn this into an unbounded walk.
 *
 * @param {string} appDir
 * @returns {string[]} each matching file's own text
 */
function findPrivacyPageFiles(appDir) {
  const PAGE_FILE = /^page\.(tsx|ts|jsx|js)$/;
  const MAX_ENTRIES_VISITED = 500;
  /** @type {string[]} */
  const texts = [];
  let visited = 0;
  /** @param {string} dir */
  const walk = (dir) => {
    if (visited >= MAX_ENTRIES_VISITED) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= MAX_ENTRIES_VISITED) return;
      visited += 1;
      if (entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (PAGE_FILE.test(entry.name) && full.toLowerCase().includes("privacy")) {
        try {
          texts.push(readFileSync(full, "utf8"));
        } catch {
          /* unreadable — skip it, don't fail the whole doctor over one file */
        }
      }
    }
  };
  if (existsSync(appDir)) walk(appDir);
  return texts;
}

/**
 * Runs all four checks against a project read from disk.
 *
 * @param {string} projectDir
 * @returns {CheckResult[]}
 */
export function runMarketingDoctor(projectDir) {
  const read = (relPath) => {
    const full = join(projectDir, relPath);
    return existsSync(full) ? readFileSync(full, "utf8") : null;
  };

  // "Every source file" is approximated by the small set of files the
  // marketing-pro bundle actually touches (per docs/marketing-bundle.md's
  // bundle table) plus the generated env schema — reading the whole tree
  // isn't needed, and would risk pulling in node_modules on a careless glob.
  const candidatePaths = [
    "src/env.ts",
    "src/site.ts",
    "src/seo.ts",
    "src/legal.ts",
    "src/server/marketing-pro.ts",
    "src/server/marketing-pro-actions.ts",
    "src/components/admin/MarketingProAdminForms.tsx",
    "app/admin/marketing/page.tsx",
    "app/api/tracking/conversion/route.ts",
    "app/layout.tsx",
    "app/(site)/layout.tsx",
  ];
  const sources = candidatePaths.map(read).filter((text) => typeof text === "string");
  const legalText = read("src/legal.ts");
  // The generated DATA record (src/legal.ts) AND the rendered privacy page(s)
  // themselves (app/**/privacy/page.tsx and similar) — a contradiction can
  // live in either, and before this only the first was ever read.
  const privacySources = [...(legalText !== null ? [legalText] : []), ...findPrivacyPageFiles(join(projectDir, "app"))];

  const vercelJsonText = read("vercel.json");
  /** @type {Record<string, string>} */
  const shippedConfigFiles = {};
  for (const name of ["vercel.json", ".env", ".env.local", ".env.production"]) {
    const text = read(name);
    if (text !== null) shippedConfigFiles[name] = text;
  }

  const adSpendRouteExists = existsSync(join(projectDir, "app/api/cron/ad-spend/route.ts")) || existsSync(join(projectDir, "src/server/marketing-pro.ts"));

  return [
    checkVerificationTags(sources),
    checkPrivacyClause(sources, privacySources),
    checkPrivacyContradiction(sources, privacySources),
    checkTestEventCodeInProd(shippedConfigFiles),
    checkAdSpendCron(adSpendRouteExists, vercelJsonText ?? undefined),
  ];
}

export const USAGE = `Usage: node marketing-doctor.mjs --project <folder> [--json]

  --project <folder>   The project's root folder (with package.json)
  --json                Print the results as JSON
  --help                Show this

Reads files only; makes no network call, needs no key. Exit code 1 when any
check FAILs, 2 on a usage error, 0 otherwise (PASS or SKIP only).`;

function formatText(results) {
  const lines = results.map((r) => `${r.status.padEnd(4)} ${r.id}: ${r.detail}`);
  const fails = results.filter((r) => r.status === "FAIL").length;
  lines.push("", fails > 0 ? `${fails} FAIL` : "No FAILs.");
  return `${lines.join("\n")}\n`;
}

export async function main(argv, io = {}) {
  const write = io.write ?? ((text) => process.stdout.write(text));
  const writeError = io.writeError ?? ((text) => process.stderr.write(text));
  let project = null;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      write(`${USAGE}\n`);
      return 0;
    }
    if (arg === "--json") json = true;
    else if (arg === "--project") project = argv[++i] ?? null;
    else {
      writeError(`Unknown argument "${arg}".\n\n${USAGE}\n`);
      return 2;
    }
  }
  if (!project) {
    writeError(`--project is required.\n\n${USAGE}\n`);
    return 2;
  }
  if (!existsSync(project)) {
    writeError(`"${project}" does not exist.\n`);
    return 2;
  }
  const results = runMarketingDoctor(project);
  write(json ? `${JSON.stringify(results, null, 2)}\n` : formatText(results));
  return results.some((r) => r.status === "FAIL") ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`marketing-doctor stopped: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exitCode = 2;
    },
  );
}
