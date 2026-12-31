#!/usr/bin/env node
// @ts-check
//
// THE SEO DOCTOR: point it at a live site (and the project's folder) and it
// prints docs/seo-playbook.md as a checklist, PASS / FAIL / MANUAL, phase by
// phase. GET requests only, no keys, no paid API. Exit 1 on any FAIL.
//
//   node scripts/seo-doctor/seo-doctor.mjs --url https://www.example.com --project ../my-app
//
// See README.md beside this file.

import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runDoctor } from "./lib/doctor.mjs";
import { formatText } from "./lib/report.mjs";

export const PLAYBOOK_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "seo-playbook.md");

export const USAGE = `Usage: node seo-doctor.mjs --url <live site> [--project <folder>] [options]

  --url <address>      The live production site, e.g. https://www.example.com
  --project <folder>   The project's root folder (with package.json), to check the code
  --preview <address>  A preview deployment, to check it is closed to search (step 3.8)
  --page <path>        A page to read every time, besides the sample: a product page or
                       an ad's landing page. Up to 3; give the flag once for each.
                       In Git Bash, leave off the first slash (--page pricing)
  --sample <n>         Sitemap pages to read besides the home page: 1 to 10 (default 5)
  --speed              How fast the home page and up to two more load on a phone
                       (step 10.1): Google's free PageSpeed Insights (no key), and a
                       lab run in this computer's Chrome for any page it can't answer
  --all-titles         Check every sitemap page's title, not just the sample (step
                       3.9). Lifts the 30-request budget to the sitemap's size: say
                       so before running it against a large site
  --timeout <ms>       Per request (default 15000)
  --json               Print the results as JSON
  --help               Show this

At least one of --url and --project. GET requests only, one at a time, at most
30 per run (plus up to 3 PageSpeed Insights calls with --speed, or one request
per sitemap page with --all-titles); no keys, no accounts, no paid API. Exit
code 1 when any check FAILs, 2 on a usage error, 0 otherwise.`;

/**
 * @typedef {object} Args
 * @property {string | null} url
 * @property {string | null} project
 * @property {string | null} preview
 * @property {number} sample
 * @property {string[]} pages
 * @property {boolean} speed
 * @property {boolean} allTitles
 * @property {number} timeoutMs
 * @property {boolean} json
 * @property {boolean} help
 */

/**
 * @param {string[]} argv
 * @returns {Args | { error: string }}
 */
export function parseArgs(argv) {
  /** @type {Args} */
  const args = { url: null, project: null, preview: null, pages: /** @type {string[]} */ ([]), sample: 5, speed: false, allTitles: false, timeoutMs: 15_000, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    const [flag, inline] = arg.startsWith("--") && arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    const value = () => {
      if (inline !== undefined) return inline;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) return null;
      i += 1;
      return next;
    };
    if (flag === "--help" || flag === "-h") args.help = true;
    else if (flag === "--all-titles") args.allTitles = true;
    else if (flag === "--json") args.json = true;
    else if (flag === "--speed") args.speed = true;
    else if (flag === "--page") {
      const given = value();
      if (given === null || given === "") return { error: "--page needs a path or an address." };
      if (args.pages.length >= 3) return { error: "--page can be given at most 3 times." };
      // Git Bash turns "/pricing" into "C:/Program Files/Git/pricing" before the doctor sees it.
      if (/^[A-Za-z]:[\\/]/.test(given)) {
        return { error: `--page got "${given}", a Windows path: Git Bash rewrote a path that started with "/". Leave off the first slash (--page pricing) or run with MSYS_NO_PATHCONV=1.` };
      }
      args.pages.push(/^(https?:)?\/\//i.test(given) || given.startsWith("/") ? given : `/${given}`);
    }
    else if (flag === "--url" || flag === "--project" || flag === "--preview" || flag === "--sample" || flag === "--timeout") {
      const given = value();
      if (given === null || given === "") return { error: `${flag} needs a value.` };
      if (flag === "--url") args.url = given;
      else if (flag === "--project") args.project = given;
      else if (flag === "--preview") args.preview = given;
      else {
        const number = Number(given);
        if (!Number.isInteger(number) || number < 1) return { error: `${flag} takes a whole number, got "${given}".` };
        if (flag === "--sample") args.sample = Math.min(10, number);
        else args.timeoutMs = number;
      }
    } else return { error: `Unknown argument "${arg}".` };
  }
  if (!args.help && !args.url && !args.project) return { error: "Give --url, --project, or both." };
  if (args.preview && !args.url) return { error: "--preview needs --url as well." };
  if ((args.pages.length > 0 || args.speed || args.allTitles) && !args.url) {
    return { error: `${args.speed ? "--speed" : args.allTitles ? "--all-titles" : "--page"} needs --url as well.` };
  }
  return args;
}

/**
 * @param {string[]} argv
 * @param {{ write?: (text: string) => void, writeError?: (text: string) => void } & Pick<import("./lib/doctor.mjs").DoctorOptions, "fetchImpl" | "resolveTxt" | "now" | "labRun">} [io]
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, io = {}) {
  const write = io.write ?? ((text) => process.stdout.write(text));
  const writeError = io.writeError ?? ((text) => process.stderr.write(text));
  const args = parseArgs(argv);
  if ("error" in args) {
    writeError(`${args.error}\n\n${USAGE}\n`);
    return 2;
  }
  if (args.help) {
    write(`${USAGE}\n`);
    return 0;
  }
  if (args.url) {
    try {
      new URL(/^https?:\/\//i.test(args.url) ? args.url : `https://${args.url}`);
    } catch {
      writeError(`"${args.url}" is not a web address.\n`);
      return 2;
    }
  }
  const report = await runDoctor({
    url: args.url,
    project: args.project,
    preview: args.preview,
    sample: args.sample,
    pages: args.pages,
    speed: args.speed,
    allTitles: args.allTitles,
    timeoutMs: args.timeoutMs,
    fetchImpl: io.fetchImpl,
    resolveTxt: io.resolveTxt,
    now: io.now,
    ...("labRun" in io ? { labRun: io.labRun } : {}),
  });
  write(args.json ? `${JSON.stringify({ ...report, playbook: PLAYBOOK_PATH }, null, 2)}\n` : formatText(report, { playbookPath: PLAYBOOK_PATH }));
  return report.counts.FAIL > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`seo-doctor stopped: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      process.exitCode = 2;
    },
  );
}
