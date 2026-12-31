// @ts-check
//
// ONE RUN: the live site, the project folder, and the playbook steps no
// machine can check, in the playbook's order.

import { resolve } from "node:path";
import { chromeLabRun, findChrome } from "./chrome-speed.mjs";
import { createFetcher } from "./http.mjs";
import { checkSpeed, runMarketProjectChecks, runMarketSiteChecks } from "./market-checks.mjs";
import { runProjectChecks } from "./project-checks.mjs";
import { normaliseUrl, runSiteChecks } from "./site-checks.mjs";
import { compareSteps, MANUAL_STEPS } from "./steps.mjs";

/** The doctor's normal request budget; raised under --all-titles, which reads every sitemap page's title, not a sample. */
const MAX_REQUESTS = 30;
const MAX_REQUESTS_ALL_TITLES = 2000;

/**
 * @typedef {import("./steps.mjs").Result} Result
 * @typedef {import("./steps.mjs").Status} Status
 *
 * @typedef {object} DoctorOptions
 * @property {string | null} [url]
 * @property {string | null} [project]
 * @property {string | null} [preview]
 * @property {number} [sample]
 * @property {string[]} [pages]     always read: a product page, an ad's landing page
 * @property {boolean} [speed]      ask PageSpeed Insights about the home page and up to two more (step 10.1)
 * @property {boolean} [allTitles]  check every sitemap page's title, not a sample (step 3.9); raises the request budget
 * @property {import("./chrome-speed.mjs").LabRun | null} [labRun]  a page PageSpeed Insights can't answer: default, this computer's Chrome; null, none
 * @property {number} [timeoutMs]
 * @property {import("./http.mjs").FetchLike} [fetchImpl]
 * @property {import("./site-checks.mjs").ResolveTxt} [resolveTxt]
 * @property {() => number} [now]
 *
 * @typedef {object} DoctorReport
 * @property {string | null} url        as given
 * @property {string | null} finalUrl   where the home page ended up after redirects
 * @property {string | null} project    absolute
 * @property {string | null} preview
 * @property {import("./project-checks.mjs").ProjectMode | null} projectMode  only with --project: which mode ran (kit or non-kit) and why
 * @property {string} checkedAt         ISO time
 * @property {number} requests
 * @property {number} speedRequests  PageSpeed Insights calls (only with --speed)
 * @property {number} labRuns  pages measured in this computer's Chrome instead (only with --speed)
 * @property {Result[]} results         in playbook order
 * @property {Record<Status, number>} counts
 */

/**
 * @param {DoctorOptions} options
 * @returns {Promise<DoctorReport>}
 */
export async function runDoctor(options) {
  const now = options.now ?? Date.now;
  const fetcher = createFetcher({ fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs, maxRequests: options.allTitles ? MAX_REQUESTS_ALL_TITLES : MAX_REQUESTS });
  /** @type {Result[]} */
  const results = [];
  /** @type {string | null} */
  let finalUrl = null;

  // The project first: phase 10's live checks need to know which ad tags
  // the code has.
  const project = options.project ? resolve(options.project) : null;
  /** @type {import("./market-checks.mjs").AdTagKind | "unknown"} */
  let adTags = "unknown";
  /** @type {Result[]} */
  const projectResults = [];
  if (project) {
    const market = runMarketProjectChecks(project, { liveSiteChecked: Boolean(options.url) });
    adTags = market.adTags;
    projectResults.push(...market.results);
  }

  let speedRequests = 0;
  let labRuns = 0;
  if (options.url) {
    const siteUrl = options.url;
    const site = await runSiteChecks(siteUrl, {
      fetcher,
      resolveTxt: options.resolveTxt,
      sample: options.sample,
      pages: options.pages,
      preview: options.preview ?? null,
      allTitles: options.allTitles,
      now,
    });
    finalUrl = site.finalUrl;
    results.push(...site.results);
    const pages = site.pages ?? [];
    if (finalUrl && pages.length > 0) {
      results.push(...runMarketSiteChecks({ pages, privacy: site.privacy ?? null, finalUrl, adTags }));
    }
    // PageSpeed Insights makes its own independent request and doesn't
    // depend on our fetcher's redirect handling, so a home page the doctor
    // itself couldn't settle on (a Clerk handshake loop, say) doesn't also
    // silently drop the one check that would have caught it.
    if (options.speed) {
      // The home page, then the pages named with --page, then the sample.
      const base = finalUrl ?? normaliseUrl(siteUrl);
      const named = (options.pages ?? []).map((given) => {
        try {
          return new URL(given, base).toString();
        } catch {
          return null;
        }
      });
      const order = [base, ...named.filter((url) => url !== null), ...pages.map((page) => page.url)];
      const unique = order.filter((url, index) => order.indexOf(url) === index);
      const chrome = options.labRun === undefined ? findChrome() : null;
      const labRun = options.labRun === undefined ? (chrome ? chromeLabRun(chrome) : null) : options.labRun;
      const speed = await checkSpeed(unique, { fetchImpl: options.fetchImpl, base, labRun });
      speedRequests = speed.requests;
      labRuns = speed.labRuns;
      results.push(...speed.results);
    } else {
      results.push({
        step: "10.1",
        title: "Pages load fast enough on a phone",
        status: "MANUAL",
        detail: "Run again with --speed: one free PageSpeed Insights request per page (the home page and up to two more, no key). Or read real visitors' numbers in the readiness panel (10.13).",
      });
    }
  }

  /** @type {import("./project-checks.mjs").ProjectMode | null} */
  let projectMode = null;
  if (project) {
    const projectCheck = runProjectChecks(project, { liveSiteChecked: Boolean(finalUrl) });
    results.push(...projectCheck.results);
    results.push(...projectResults);
    projectMode = projectCheck.mode;
  } else {
    results.push({ step: "0.3", title: "A dated rank baseline is saved", status: "MANUAL", detail: "Run with --project to look for docs/seo/baseline-YYYY-MM-DD.md." });
  }

  const automated = new Set(results.map((result) => `${result.step} ${result.title}`));
  for (const manual of MANUAL_STEPS) {
    if (automated.has(`${manual.step} ${manual.title}`)) continue;
    results.push({ step: manual.step, title: manual.title, status: "MANUAL", ...(manual.who ? { who: manual.who } : {}) });
  }

  const ordered = results
    .map((result, index) => ({ result, index }))
    .sort((a, b) => compareSteps(a.result.step, b.result.step) || a.index - b.index)
    .map(({ result }) => result);

  /** @type {Record<Status, number>} */
  const counts = { PASS: 0, FAIL: 0, MANUAL: 0, SKIP: 0 };
  for (const result of ordered) counts[result.status] += 1;

  return {
    url: options.url ?? null,
    finalUrl,
    project,
    preview: options.preview ?? null,
    projectMode,
    checkedAt: new Date(now()).toISOString(),
    requests: fetcher.count(),
    speedRequests,
    labRuns,
    results: ordered,
    counts,
  };
}
