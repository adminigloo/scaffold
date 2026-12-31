// @ts-check
//
// THE PLAYBOOK'S PHASES AND THE STEPS NO MACHINE CAN CHECK. Step numbers are
// docs/seo-playbook.md's, and each has an anchor there (`#step-3-1`). When a
// step is added to or renumbered in the playbook, change it here too; the
// tests read the playbook and fail on a number it no longer has.

/**
 * @typedef {"PASS" | "FAIL" | "MANUAL" | "SKIP"} Status
 *
 * @typedef {object} Result
 * @property {string} step    the playbook step, e.g. "3.1"
 * @property {string} title   what was checked, in a few words
 * @property {Status} status
 * @property {string} [detail] what was looked at and what was found
 * @property {string} [next]   the exact next step, on a FAIL
 * @property {"owner" | "business-owner"} [who] set on steps only the owner or the business owner can do
 */

export const PHASES = /** @type {const} */ ([
  ["0", "Baseline: before you change anything"],
  ["1", "Access and accounts"],
  ["2", "Install and wire the bundle"],
  ["3", "Technical SEO"],
  ["4", "Content"],
  ["5", "Google and Bing"],
  ["6", "Local and reputation"],
  ["7", "Measurement and proof"],
  ["8", "Launch checks"],
  ["9", "Ongoing"],
  ["10", "Ready to market"],
]);

/**
 * The playbook anchor for a step: "3.1" → "step-3-1".
 * @param {string} step
 */
export function anchorFor(step) {
  return `step-${step.replace(/\./g, "-")}`;
}

/**
 * Steps the doctor cannot check, listed so nobody mistakes "no FAIL" for
 * "done". `who` marks the ones only the owner or the business owner can do.
 * @type {readonly { step: string, title: string, who?: "owner" | "business-owner" }[]}
 */
export const MANUAL_STEPS = [
  { step: "0.4", title: "Lighthouse baseline saved: four categories, mobile and desktop" },
  { step: "1.2", title: "GITHUB_TOKEN set in the hosting provider for Production and Preview", who: "owner" },
  { step: "1.3", title: "Search Console says \"Ownership verified\" for the Domain property", who: "owner" },
  { step: "1.5", title: "Service account has no project roles, is a Restricted user, and its downloaded key is deleted", who: "owner" },
  { step: "1.6", title: "Search Console and Business Profile users have the roles decided (Full, not Owner)", who: "owner" },
  { step: "2.4", title: "Tables created on the preview database, then production, before the code" },
  { step: "3.3", title: "Private paths send X-Robots-Tag: noindex (curl -sI <site>/admin)" },
  { step: "3.10", title: "Every published page is reachable by clicking from the home page" },
  { step: "3.12", title: "The site audit leaves noindex-on-purpose pages out of its score" },
  { step: "3.13", title: "Lighthouse 95+ on every public page, four categories, mobile and desktop" },
  { step: "4.1", title: "Every published price and claim approved in writing; removed phrases searched for", who: "owner" },
  { step: "4.2", title: "Service pages open with a one-sentence answer and carry real FAQs" },
  { step: "4.3", title: "Town pages: approved towns, sourced facts, every pair under ~10% overlap" },
  { step: "4.4", title: "One button wording per kind of next step" },
  { step: "4.5", title: "No Product or rating markup without real prices or reviews" },
  { step: "5.1", title: "Sitemap submitted in Search Console and showing \"Success\"" },
  { step: "5.2", title: "URL Inspection: \"Indexing allowed? Yes\" on the home page and two service pages" },
  { step: "5.3", title: "Indexing requests logged in docs/seo/indexing-log.md, within the daily quota" },
  { step: "6.1", title: "Business Profile status read, and the business found in a signed-out Maps search", who: "business-owner" },
  { step: "6.2", title: "Business name on permanent signage or a vehicle, photographed", who: "business-owner" },
  { step: "6.3", title: "Business Profile verified by live video at the business", who: "business-owner" },
  { step: "6.4", title: "Co-owners and managers invited to the Business Profile and accepted", who: "business-owner" },
  { step: "6.5", title: "Google review links turned on only after the profile is verified" },
  { step: "6.7", title: "Directory listings claimed with one exact name, address and phone (docs/seo/citations.md)", who: "business-owner" },
  { step: "6.8", title: "Expectations set (brand in days, general searches in months) and paid ads decided", who: "owner" },
  { step: "7.1", title: "The \"SEO & AEO\" admin page has all ten sections, real or saying when they start" },
  { step: "7.2", title: "Search Console sections say the 2-3 day lag instead of an empty chart" },
  { step: "7.3", title: "Headline counts tested against a hand count (driver numbers through Number())" },
  { step: "7.4", title: "A test proves report components import nothing from server code" },
  { step: "7.6", title: "Every ranking or traffic claim traces to two dated, read records", who: "owner" },
  { step: "8.1", title: "Typecheck, lint, tests and build green; preview clicked through at phone width" },
  { step: "8.3", title: "The live behavior each change claims was checked after deploy, output attached" },
  { step: "9.1", title: "Rank check repeated monthly with the same queries and method" },
  { step: "9.2", title: "Indexing requested daily, a few at a time, until every page is on Google" },
  { step: "9.3", title: "Error Log read weekly; the cron's last success checked; CRON_SECRET set", who: "owner" },
  { step: "9.5", title: "Each new page: approved, linked, in the sitemap and llms.txt, sent to IndexNow and Search Console" },
  { step: "10.7", title: "Search Console is connected, and its last pull is from the last three days", who: "owner" },
  { step: "10.8", title: "Every link you control carries campaign tags: posts, emails, QR codes, ads" },
  { step: "10.12", title: "AI answers can tell you apart: one full name everywhere, and a confirmed competitor list", who: "owner" },
];

/**
 * The phase a step belongs to: "3.10" → "3".
 * @param {string} step
 */
export function phaseOf(step) {
  return step.split(".")[0] ?? step;
}

/**
 * Numeric order for steps: "3.2" before "3.10".
 * @param {string} a
 * @param {string} b
 */
export function compareSteps(a, b) {
  const [aMajor = 0, aMinor = 0] = a.split(".").map(Number);
  const [bMajor = 0, bMinor = 0] = b.split(".").map(Number);
  return aMajor - bMajor || aMinor - bMinor;
}
