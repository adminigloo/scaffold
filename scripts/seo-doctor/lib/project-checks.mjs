// @ts-check
//
// WHAT THE PROJECT FOLDER SAYS, read from disk only. Nothing here runs the
// project, installs anything or prints a secret: a file that holds a key is
// named, never shown.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { AI_CRAWLERS } from "./site-checks.mjs";

/**
 * @typedef {import("./steps.mjs").Result} Result
 *
 * @typedef {object} Project
 * @property {string} root
 * @property {string[]} files                      every file, relative, with "/" separators
 * @property {(rel: string) => string | null} read  a file's text (null when missing or too big)
 * @property {Record<string, string>} deps         dependencies and devDependencies
 * @property {string | null} appDir                "src/app", "app" or null
 */

/** The four packages "add SEO from the igloo" installs together (docs/seo-bundle.md). */
export const BUNDLE = ["@adminigloo/seo", "@adminigloo/seo-reports", "@adminigloo/analytics", "@adminigloo/audience"];
/** The Search Console pull's three variables (playbook 1.5, 2.8). */
export const GSC_ENV = ["GSC_SERVICE_ACCOUNT_EMAIL", "GSC_PRIVATE_KEY", "GSC_PROPERTY"];
/** Functions the kit packages export; an app defining one itself has copied the package (2.1). */
export const KIT_FUNCTIONS = [
  "definePaths",
  "defineSite",
  "robotsPolicy",
  "sitemapEntries",
  "llmsFullTxt",
  "indexNowKeyFile",
  "runSiteCheck",
  "runSeoReport",
  "classifyCrawler",
  "createAnalytics",
  "createAudienceCore",
];

/**
 * The kit functions have a generic stand-in a project that predates the kit
 * (or never installed it) is reasonably likely to have written for itself.
 * Each is read straight from the app's own source, never from the kit, so a
 * hit is real signal and a miss is only ever reported as MANUAL, never FAIL:
 * absence of a hand-written pattern never proves the project is wrong, only
 * that the doctor could not find its own version of the kit's function.
 */
const OWN_BEACON_CALL = /\bnavigator\.sendBeacon\s*\(|\bfetch\(\s*["'`][^"'`]*\/(?:api\/)?(?:track|beacon|analytics?|pageview|visit)\b/i;
const OWN_CRAWLER_LOG = /(?=[\s\S]*\b(?:Googlebot|Bingbot|GPTBot|ClaudeBot|PerplexityBot|OAI-SearchBot)\b)(?=[\s\S]*\b(?:log|record|insert|track|save)\w*\s*\()/i;
const OWN_CONVERSION_CALL = /\bfbq\(|\bgtag\(\s*["'`]event["'`]|\bga\(\s*["'`]send["'`]|\b(?:recordConversion|logConversion|trackConversion|createLead|insertLead|saveLead)\w*\s*\(/i;
const OWN_MAINTENANCE_CALL = /\b(?:cleanup|cleanUp|prune|purge|rotateSalt|expireSession|clearOldSession|deleteOld|removeOld|vacuum)\w*\s*\(/i;

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", ".vercel", ".turbo", "dist", "build", "out", "coverage", ".cache", ".pnpm-store", "playwright-report", "test-results"]);
const MAX_FILES = 20_000;
const MAX_FILE_BYTES = 1_000_000;
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
/** URL segments that are never public pages. */
const PRIVATE_SEGMENTS = new Set([
  "admin", "api", "account", "my-account", "dashboard", "portal", "settings", "sign-in", "sign-up", "signin", "signup",
  "login", "logout", "register", "auth", "sso-callback", "invoice", "invoices", "quote", "quotes", "checkout", "cart",
  "app", "staff", "internal", "dev", "[token]",
]);
const PRIVATE_GROUPS = new Set(["(admin)", "(dashboard)", "(auth)", "(app)", "(account)", "(private)", "(staff)"]);

/**
 * Read a project folder once.
 * @param {string} root
 * @returns {Project}
 */
export function loadProject(root) {
  /** @type {string[]} */
  const files = [];
  /** @type {string[]} */
  const stack = [""];
  while (stack.length > 0 && files.length < MAX_FILES) {
    const rel = /** @type {string} */ (stack.pop());
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !(entry.name.startsWith(".") && entry.name !== ".github")) stack.push(child);
      } else if (entry.isFile()) {
        files.push(child);
      }
    }
  }
  files.sort();

  /** @type {Map<string, string | null>} */
  const cache = new Map();
  /** @param {string} rel */
  const read = (rel) => {
    if (cache.has(rel)) return cache.get(rel) ?? null;
    let text = null;
    try {
      const path = join(root, rel);
      if (statSync(path).size <= MAX_FILE_BYTES) text = readFileSync(path, "utf8");
    } catch {
      text = null;
    }
    cache.set(rel, text);
    return text;
  };

  /** @type {Record<string, string>} */
  let deps = {};
  const pkgText = read("package.json");
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText);
      deps = { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) };
    } catch {
      deps = {};
    }
  }
  const appDir = existsSync(join(root, "src", "app")) ? "src/app" : existsSync(join(root, "app")) ? "app" : null;
  return { root, files, read, deps, appDir };
}

/**
 * A test file, fixture or end-to-end suite: not evidence that the app does something.
 * @param {string} rel
 */
export function isTestFile(rel) {
  return /(^|\/)(__tests__|__mocks__|test|tests|e2e|fixtures)\//.test(rel) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel);
}

/**
 * Source text without its comments, so a comment that mentions a function or
 * a component is never taken for code that uses it. Rough on purpose: a `//`
 * right after a colon, a quote or a backslash (a URL, a string) is kept.
 * @param {string} text
 */
export function withoutComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** @type {WeakMap<Project, Map<string, string>>} */
const codeCache = new WeakMap();

/**
 * A code file's text without comments.
 * @param {Project} project
 * @param {string} rel
 */
export function codeOf(project, rel) {
  let cache = codeCache.get(project);
  if (!cache) {
    cache = new Map();
    codeCache.set(project, cache);
  }
  let code = cache.get(rel);
  if (code === undefined) {
    code = withoutComments(project.read(rel) ?? "");
    cache.set(rel, code);
  }
  return code;
}

/**
 * App code (not tests) whose text, comments aside, matches.
 * @param {Project} project
 * @param {RegExp} pattern
 */
export function codeMatching(project, pattern) {
  return project.files.filter((rel) => CODE.test(rel) && !isTestFile(rel) && pattern.test(codeOf(project, rel)));
}

/**
 * The `@adminigloo/*` packages a project depends on, directly: `[]` for a
 * project that predates the kit (two earlier apps did) or never installed
 * it, whatever its own code happens to look like (2.1-2.9, 3.2, 3.4, 3.5).
 * @param {Record<string, string>} deps
 */
export function adminiglooDepsOf(deps) {
  return Object.keys(deps).filter((name) => name.startsWith("@adminigloo/"));
}

/**
 * A hand-rolled `robots.ts`'s own text names an AI crawler and links the
 * sitemap, the same two things `robotsPolicy` would have written (3.2). Null
 * means the doctor found neither, which is reported as MANUAL, not FAIL: the
 * rules may well be built from an imported constant this text scan can't see.
 * @param {string} text
 */
export function robotsEquivalentSignal(text) {
  const namesAiCrawler = AI_CRAWLERS.some((name) => text.includes(name));
  const linksSitemap = /\bsitemap\b/i.test(text);
  return namesAiCrawler && linksSitemap ? "names an AI crawler and links the sitemap" : null;
}

/**
 * The first of several possible files that exists.
 * @param {Project} project
 * @param {string[]} candidates
 */
function firstExisting(project, candidates) {
  return candidates.find((rel) => project.files.includes(rel)) ?? null;
}

/**
 * A route file under the app directory, in any of its extensions.
 * @param {Project} project
 * @param {string} base  e.g. "robots" or "llms.txt/route"
 */
function routeFile(project, base) {
  if (!project.appDir) return null;
  return firstExisting(
    project,
    ["ts", "tsx", "js", "jsx", "mjs"].map((ext) => `${project.appDir}/${base}.${ext}`),
  );
}

/**
 * The URL segments of an app-directory file ("src/app/(marketing)/about/page.tsx" → ["(marketing)", "about"]).
 * @param {Project} project
 * @param {string} rel
 */
function segmentsOf(project, rel) {
  return rel.slice((project.appDir ?? "").length + 1).split("/").slice(0, -1);
}

/**
 * Whether an app-directory file sits under a private part of the site.
 * @param {Project} project
 * @param {string} rel
 */
export function isPrivateRoute(project, rel) {
  return segmentsOf(project, rel).some((segment) => {
    const lower = segment.toLowerCase();
    return PRIVATE_SEGMENTS.has(lower) || PRIVATE_GROUPS.has(lower) || lower.startsWith("_") || lower.startsWith("@");
  });
}

/** A layout's `metadata` export sets `robots: { index: false }` (or `generateMetadata` returning it). */
const LAYOUT_NOINDEX = /\brobots\s*:\s*\{[^}]*\bindex\s*:\s*false\b/;

/**
 * Whether a page sits under an ancestor `layout.tsx` (its own directory, or
 * any directory above it up to the app root) that sets `robots: { index:
 * false }` for the whole subtree. Such a page needs no metadata of its own,
 * the same as `isPrivateRoute`'s segment list: the layout has already taken
 * it out of search (2.3).
 * @param {Project} project
 * @param {string} rel  a page file, e.g. "src/app/event-builder/[eventId]/page.tsx"
 */
export function hasNoindexAncestorLayout(project, rel) {
  if (!project.appDir) return false;
  let dir = rel.slice(0, rel.lastIndexOf("/"));
  while (dir.length >= project.appDir.length) {
    const layout = firstExisting(project, ["tsx", "ts", "jsx", "js"].map((ext) => `${dir}/layout.${ext}`));
    if (layout && LAYOUT_NOINDEX.test(codeOf(project, layout))) return true;
    if (dir === project.appDir) break;
    const parent = dir.slice(0, dir.lastIndexOf("/"));
    if (!parent.startsWith(project.appDir)) break;
    dir = parent;
  }
  return false;
}

/**
 * Whether a cron schedule runs at least daily ("0 0 * * *", "*\/15 * * * *").
 * @param {unknown} schedule
 */
export function isDailyOrMore(schedule) {
  if (typeof schedule !== "string") return false;
  const fields = schedule.trim().split(/\s+/);
  return fields.length === 5 && fields[2] === "*" && fields[3] === "*" && fields[4] === "*";
}

/**
 * @typedef {object} ProjectMode
 * @property {boolean} usesKit
 * @property {string} detail  one line: which mode ran, and why
 *
 * @typedef {object} ProjectCheckReport
 * @property {Result[]} results
 * @property {ProjectMode | null} mode  null only when the folder/package.json itself is missing
 */

/**
 * Every check of the project folder.
 * @param {string} root
 * @param {{ liveSiteChecked?: boolean }} [options]
 * @returns {ProjectCheckReport}
 */
export function runProjectChecks(root, options = {}) {
  /** @type {Result[]} */
  const results = [];
  /** @param {Result} result */
  const add = (result) => results.push(result);

  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return { results: [{ step: "0.1", title: "The project folder exists", status: "FAIL", detail: `${root} is not a folder.`, next: "Pass the project's root folder (the one with package.json) as --project." }], mode: null };
  }
  const project = loadProject(root);
  if (project.read("package.json") === null) {
    return {
      results: [{ step: "0.1", title: "The project folder has a package.json", status: "FAIL", detail: `No package.json in ${root}.`, next: "Pass the project's root folder (the one with package.json) as --project." }],
      mode: null,
    };
  }
  const { deps, appDir } = project;
  const hasAnalytics = Boolean(deps["@adminigloo/analytics"]);
  const adminiglooDeps = adminiglooDepsOf(deps);
  // Many projects the doctor runs on predate the kit
  // or never installed it. A step that only recognizes the kit's own
  // functions would FAIL every one of them for that reason alone, even when
  // the project has a working hand-rolled equivalent. usesKit gates every
  // such step below: a kit project keeps today's exact behavior; a non-kit
  // project gets a PASS when its own equivalent is found, or MANUAL — never
  // FAIL — when it can't be told apart from a real gap.
  const usesKit = adminiglooDeps.length > 0;
  /** @type {ProjectMode} */
  const mode = {
    usesKit,
    detail: usesKit
      ? `Kit project: ${adminiglooDeps.join(", ")} in package.json, so steps that check the kit's own functions run as usual.`
      : "Non-kit project: no @adminigloo package in package.json, so steps that only recognize the kit's own functions (1.1, 2.1, 2.3, 2.5-2.7, 2.9, 3.2, 3.4, 3.5) look for the project's own working equivalent instead, and report MANUAL rather than FAIL when they can't tell.",
  };

  // 0.3 — the rank baseline
  const baselines = project.files.filter((rel) => /^docs\/seo\/baseline-\d{4}-\d{2}-\d{2}\.md$/.test(rel));
  add(
    baselines.length > 0
      ? { step: "0.3", title: "A dated rank baseline is saved in the project", status: "PASS", detail: baselines.join(", ") }
      : {
          step: "0.3",
          title: "A dated rank baseline is saved in the project",
          status: "FAIL",
          detail: "No docs/seo/baseline-YYYY-MM-DD.md.",
          next: "Before any SEO change ships, run the fixed query list on Google and Bing (signed out) and save it as docs/seo/baseline-YYYY-MM-DD.md; the template is at the end of the playbook (0.3).",
        },
  );

  // 1.1 — .npmrc
  const npmrc = project.read(".npmrc");
  const registry = npmrc !== null && /^\s*@adminigloo:registry\s*=\s*https:\/\/npm\.pkg\.github\.com\/?\s*$/m.test(npmrc);
  const tokenValue = npmrc === null ? null : (/^\s*\/\/npm\.pkg\.github\.com\/:_authToken\s*=(.*)$/m.exec(npmrc)?.[1]?.trim() ?? null);
  const npmrcNext = "Commit .npmrc with exactly two lines: @adminigloo:registry=https://npm.pkg.github.com and //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN} (1.1).";
  const npmrcManual = { step: "1.1", title: ".npmrc points @adminigloo at GitHub Packages", status: /** @type {const} */ ("MANUAL"), detail: "The kit isn't used here (no @adminigloo package in package.json); check this project's own package registry and auth setup by hand." };
  if (npmrc === null) {
    add(usesKit ? { step: "1.1", title: ".npmrc points @adminigloo at GitHub Packages", status: "FAIL", detail: "No .npmrc.", next: npmrcNext } : npmrcManual);
  } else if (tokenValue && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(tokenValue)) {
    // A real secret sitting in .npmrc is a problem whether or not the
    // project uses the kit: never excuse it as "the kit isn't used here".
    add({
      step: "1.1",
      title: ".npmrc points @adminigloo at GitHub Packages",
      status: "FAIL",
      detail: ".npmrc holds a token itself, not ${GITHUB_TOKEN}. (Its value is not shown.)",
      next: "Replace the value with ${GITHUB_TOKEN}, revoke that token on GitHub (Settings, Developer settings, Personal access tokens), and keep the new one only in the hosting provider (1.2). If it was committed, it is in git history: revoking is the fix.",
    });
  } else if (!registry || !tokenValue) {
    add(
      usesKit
        ? {
            step: "1.1",
            title: ".npmrc points @adminigloo at GitHub Packages",
            status: "FAIL",
            detail: `.npmrc is missing ${[!registry ? "the @adminigloo registry line" : "", !tokenValue ? "the _authToken=${GITHUB_TOKEN} line" : ""].filter(Boolean).join(" and ")}.`,
            next: npmrcNext,
          }
        : npmrcManual,
    );
  } else {
    add({ step: "1.1", title: ".npmrc points @adminigloo at GitHub Packages", status: "PASS", detail: `Registry line and _authToken=${tokenValue}.` });
  }

  // 1.5 — no Search Console key on disk
  const keyFiles = project.files.filter((rel) => {
    if (!rel.endsWith(".json")) return false;
    const text = project.read(rel) ?? "";
    return /"type"\s*:\s*"service_account"/.test(text) && /"private_key"\s*:/.test(text);
  });
  const envWithKey = project.files.filter(
    (rel) => /(^|\/)\.env(\.[\w.-]+)?$/.test(rel) && !/\.(example|sample|template)$/.test(rel) && /^\s*GSC_PRIVATE_KEY\s*=\s*\S/m.test(project.read(rel) ?? ""),
  );
  add(
    keyFiles.length + envWithKey.length > 0
      ? {
          step: "1.5",
          title: "No Google service-account key on disk in the project",
          status: "FAIL",
          detail: `Key material in: ${[...keyFiles, ...envWithKey].join(", ")}. (Contents not shown.)`,
          next: "Delete it: the key lives only in the hosting provider. If it was ever committed or shared, delete that key in Google Cloud (Service accounts, Keys) and make a new one (1.5).",
          who: "owner",
        }
      : { step: "1.5", title: "No Google service-account key on disk in the project", status: "PASS", detail: "No service-account JSON and no GSC_PRIVATE_KEY value in .env files." },
  );

  // 2.1 — the packages, installed not copied
  const missing = BUNDLE.filter((name) => !deps[name]);
  const loose = BUNDLE.filter((name) => deps[name] && !/^\d+\.\d+\.\d+$/.test(deps[name] ?? ""));
  add(
    missing.length === 0
      ? {
          step: "2.1",
          title: "The bundle's four packages are installed",
          status: "PASS",
          detail: `${BUNDLE.map((name) => `${name} ${deps[name]}`).join(", ")}.${loose.length > 0 ? " Not pinned exactly (the package READMEs say pin exactly)." : ""}`,
        }
      : usesKit
        ? {
            step: "2.1",
            title: "The bundle's four packages are installed",
            status: "FAIL",
            detail: `package.json lacks ${missing.join(", ")}.`,
            next: `npm install ${missing.join(" ")}, pinned to the versions in the kit's packages/create-app/src/versions.ts (2.1). Install all four, not one.`,
          }
        : {
            step: "2.1",
            title: "The bundle's four packages are installed",
            status: "MANUAL",
            detail: "The kit isn't used here (no @adminigloo package in package.json); check this project's own SEO and analytics setup by hand.",
          },
  );

  const kitDefinition = new RegExp(`export\\s+(?:async\\s+)?function\\s+(${KIT_FUNCTIONS.join("|")})\\b|export\\s+const\\s+(${KIT_FUNCTIONS.join("|")})\\s*=`);
  const copied = codeMatching(project, kitDefinition);
  add(
    copied.length > 0
      ? {
          step: "2.1",
          title: "No copy of kit package source in the project",
          status: "FAIL",
          detail: `These files define kit functions themselves: ${copied.slice(0, 5).map((rel) => `${rel} (${kitDefinition.exec(codeOf(project, rel))?.slice(1).find(Boolean)})`).join(", ")}${copied.length > 5 ? `, and ${copied.length - 5} more` : ""}.`,
          next: "Import from the installed package instead, then delete the copied folder and its ported tests (2.1).",
        }
      : { step: "2.1", title: "No copy of kit package source in the project", status: "PASS", detail: "No app file defines a kit function itself." },
  );

  // 2.3 — every public page sets its own metadata, through pageMetadata
  if (appDir) {
    const metadataExport = /export\s+(const\s+metadata\b|(async\s+)?function\s+generateMetadata\b|\{[^}]*\b(metadata|generateMetadata)\b[^}]*\}\s*from)/;
    const pages = project.files.filter(
      (rel) => rel.startsWith(`${appDir}/`) && /\/page\.(tsx|ts|jsx|js|mdx)$/.test(rel) && !isPrivateRoute(project, rel) && !hasNoindexAncestorLayout(project, rel),
    );
    // A page that only redirects (no markup returned) needs no metadata.
    const redirectOnly = (/** @type {string} */ rel) => {
      const code = codeOf(project, rel);
      return /\b(permanentRedirect|redirect)\s*\(/.test(code) && !/return\s*\(?\s*</.test(code);
    };
    const inheriting = pages.filter((rel) => {
      if (redirectOnly(rel)) return false;
      const dir = rel.slice(0, rel.lastIndexOf("/"));
      const layout = firstExisting(project, ["tsx", "ts", "jsx", "js"].map((ext) => `${dir}/layout.${ext}`));
      return !metadataExport.test(codeOf(project, rel)) && !(layout && metadataExport.test(codeOf(project, layout)));
    });
    const usesPackage = codeMatching(project, /\bpageMetadata\s*\(/).length > 0 && codeMatching(project, /from\s+["']@adminigloo\/seo["']/).length > 0;
    // Missing metadata is a real gap whether or not the kit is used — keep
    // it a FAIL either way. Only "nothing calls pageMetadata" is a reason
    // that is purely about not using the kit, so it only counts for a
    // project that already has the kit installed (2.3).
    const problems = [
      ...(usesKit && !usesPackage ? ["nothing calls pageMetadata from @adminigloo/seo"] : []),
      ...(inheriting.length > 0 ? [`${inheriting.length} of ${pages.length} public pages set no metadata of their own (${inheriting.slice(0, 6).join(", ")}${inheriting.length > 6 ? ", ..." : ""})`] : []),
    ];
    add(
      problems.length > 0
        ? {
            step: "2.3",
            title: "Every public page sets its metadata through pageMetadata",
            status: "FAIL",
            detail: `${problems.join("; ")}.`,
            next: "Each page exports pageMetadata(site, { path, title, description }) (a \"use client\" page does it in a layout.tsx beside it); the root layout exports siteMetadata(site) (2.3).",
          }
        : usesKit
          ? { step: "2.3", title: "Every public page sets its metadata through pageMetadata", status: "PASS", detail: `${pages.length} public pages, each with its own metadata.` }
          : {
              step: "2.3",
              title: "Every public page sets its metadata through pageMetadata",
              status: "PASS",
              detail: `${pages.length} public pages, each with its own metadata via the framework's own metadata API (own equivalent, not @adminigloo/seo's pageMetadata).`,
            },
    );
  } else {
    add({ step: "2.3", title: "Every public page sets its metadata through pageMetadata", status: "SKIP", detail: "No app/ or src/app/ folder: the doctor reads Next.js App Router projects. Check by hand." });
  }

  // 2.5 — the beacon, on public pages only
  if (!hasAnalytics && usesKit) {
    add({ step: "2.5", title: "The analytics beacon is on public pages only", status: "FAIL", detail: "@adminigloo/analytics is not installed.", next: "Install the bundle (2.1), then mount <AnalyticsBeacon> in the public pages' layout (2.5)." });
  } else if (!hasAnalytics) {
    // Non-kit project: look for a hand-rolled beacon instead of the kit's
    // <AnalyticsBeacon>. Placement on public pages only isn't verified here
    // the way it is for the kit's own component below — found at all is as
    // far as a generic text scan can go, so say so.
    const ownBeacon = codeMatching(project, OWN_BEACON_CALL);
    add(
      ownBeacon.length > 0
        ? {
            step: "2.5",
            title: "The analytics beacon is on public pages only",
            status: "PASS",
            detail: `${ownBeacon.slice(0, 3).join(", ")}${ownBeacon.length > 3 ? ", ..." : ""} looks like the project's own analytics beacon (own equivalent, not @adminigloo/analytics). Its placement on public pages only was not verified — check by hand.`,
          }
        : {
            step: "2.5",
            title: "The analytics beacon is on public pages only",
            status: "MANUAL",
            detail: "The kit isn't used here (no @adminigloo package in package.json); check that the project's own analytics beacon is mounted on public pages only, by hand.",
          },
    );
  } else if (appDir) {
    // The file that imports the beacon (statically or through next/dynamic),
    // then the layouts and pages that mount it, or mount the component that
    // wraps it. Only .tsx/.jsx files can mount anything.
    const beaconFiles = codeMatching(project, /\bAnalyticsBeacon\b/).filter((rel) => /["']@adminigloo\/analytics\/client["']/.test(codeOf(project, rel)));
    const mountable = project.files.filter((file) => file.startsWith(`${appDir}/`) && /\.(tsx|jsx)$/.test(file) && !isTestFile(file));
    /** @type {Set<string>} */
    const placements = new Set();
    /** @type {string[]} */
    const unmounted = [];
    for (const rel of beaconFiles) {
      if (mountable.includes(rel)) {
        placements.add(rel);
        continue;
      }
      const names = [...codeOf(project, rel).matchAll(/export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Z]\w*)|export\s+const\s+([A-Z]\w*)\s*=/g)]
        .map((m) => m[1] ?? m[2] ?? "")
        .filter((name) => /^[A-Z][a-z]/.test(name));
      const users = mountable.filter((file) => names.some((name) => new RegExp(`<${name}[\\s/>]`).test(codeOf(project, file))));
      if (users.length === 0) unmounted.push(rel);
      for (const user of users) placements.add(user);
    }
    const rootLayouts = ["tsx", "jsx", "ts", "js"].map((ext) => `${appDir}/layout.${ext}`);
    const wrong = [...placements].filter((rel) => rootLayouts.includes(rel) || isPrivateRoute(project, rel));
    add(
      placements.size === 0
        ? {
            step: "2.5",
            title: "The analytics beacon is on public pages only",
            status: "FAIL",
            detail: unmounted.length > 0 ? `${unmounted.join(", ")} wraps the beacon, but no page or layout mounts it.` : "No page or layout mounts <AnalyticsBeacon>.",
            next: "Mount <AnalyticsBeacon disabled={process.env.VERCEL_ENV !== \"production\"} /> in the public pages' layout, e.g. app/(marketing)/layout.tsx (2.5).",
          }
        : wrong.length > 0
          ? {
              step: "2.5",
              title: "The analytics beacon is on public pages only",
              status: "FAIL",
              detail: `Mounted in ${wrong.join(", ")}${wrong.some((rel) => rootLayouts.includes(rel)) ? " (the root layout also wraps admin and sign-in)" : ""}.`,
              next: "Move it into the public pages' layout only, e.g. app/(marketing)/layout.tsx (2.5).",
            }
          : { step: "2.5", title: "The analytics beacon is on public pages only", status: "PASS", detail: `Mounted in ${[...placements].join(", ")}.` },
    );
  }

  // 2.6, 2.7 — crawler log and conversions
  /**
   * @param {string} step
   * @param {string} title
   * @param {RegExp} pattern
   * @param {string} next
   * @param {RegExp} [ownPattern]  a generic, non-kit equivalent to look for
   * @param {string} [ownLabel]    what a hit on ownPattern looks like
   */
  const wired = (step, title, pattern, next, ownPattern, ownLabel) => {
    if (!hasAnalytics && !usesKit) {
      const own = ownPattern ? codeMatching(project, ownPattern) : [];
      add(
        own.length > 0
          ? { step, title, status: "PASS", detail: `${own.slice(0, 3).join(", ")}${own.length > 3 ? ", ..." : ""} looks like ${ownLabel} (own equivalent, not @adminigloo/analytics).` }
          : { step, title, status: "MANUAL", detail: `The kit isn't used here (no @adminigloo package in package.json); check ${ownLabel} by hand.` },
      );
      return;
    }
    const where = codeMatching(project, pattern);
    add(
      !hasAnalytics
        ? { step, title, status: "FAIL", detail: "@adminigloo/analytics is not installed.", next: `Install the bundle (2.1), then: ${next}` }
        : where.length > 0
          ? { step, title, status: "PASS", detail: `In ${where.slice(0, 3).join(", ")}${where.length > 3 ? ", ..." : ""}.` }
          : { step, title, status: "FAIL", detail: "No app code calls it.", next },
    );
  };
  wired(
    "2.6",
    "Crawler visits are logged",
    /\brecordCrawlerHit\s*\(/,
    "in the proxy, classifyCrawler(userAgent) from @adminigloo/analytics/crawlers; on a match, analytics.recordCrawlerHit({ ... }) inside after() (2.6).",
    OWN_CRAWLER_LOG,
    "the project's own crawler-visit logging",
  );
  wired(
    "2.7",
    "Leads are recorded as conversions",
    /\brecordConversion\s*\(/,
    "call analytics.recordConversion({ tenantId, ip, userAgent, name, headers }) where estimate requests, contact messages and bookings are saved (2.7).",
    OWN_CONVERSION_CALL,
    "the project's own lead/conversion recording",
  );

  // 2.8 — the Search Console pull reads its variables
  const gscMissing = GSC_ENV.filter((name) => codeMatching(project, new RegExp(`\\b${name}\\b`)).length === 0);
  add(
    gscMissing.length > 0
      ? {
          step: "2.8",
          title: "The Search Console pull reads its three variables",
          status: "FAIL",
          detail: `No app code reads ${gscMissing.join(", ")}.`,
          next: "Install @adminigloo/search-console and call createSearchConsole({ db }) (or getGscConfig()) somewhere in the app; it reads all three (2.8).",
        }
      : { step: "2.8", title: "The Search Console pull reads its three variables", status: "PASS", detail: `${GSC_ENV.join(", ")} are read.` },
  );

  // 2.9 — a daily cron, running analytics upkeep
  const vercelText = project.read("vercel.json");
  /** @type {{ path?: unknown, schedule?: unknown }[]} */
  let crons = [];
  if (vercelText) {
    try {
      const parsed = JSON.parse(vercelText);
      crons = Array.isArray(parsed.crons) ? parsed.crons : [];
    } catch {
      crons = [];
    }
  }
  const daily = crons.filter((cron) => isDailyOrMore(cron.schedule) && typeof cron.path === "string");
  const routed = daily.filter((cron) => routeFile(project, `${String(cron.path).replace(/^\//, "").replace(/\/$/, "")}/route`) !== null);
  add(
    routed.length > 0
      ? { step: "2.9", title: "A daily cron runs", status: "PASS", detail: routed.map((cron) => `${cron.path} at "${cron.schedule}"`).join(", ") }
      : {
          step: "2.9",
          title: "A daily cron runs",
          status: "FAIL",
          detail: daily.length > 0 ? `vercel.json schedules ${daily.map((cron) => cron.path).join(", ")}, but no route file serves it.` : vercelText ? "vercel.json has no daily cron." : "No vercel.json.",
          next: "Add one daily job (vercel.json \"crons\": [{ \"path\": \"/api/cron/daily\", \"schedule\": \"0 0 * * *\" }] and its route), or add the steps to the one the app already has (2.9).",
        },
  );
  if (!hasAnalytics && !usesKit) {
    // Non-kit project: look for the daily route clearing its own old data,
    // whatever it calls that.
    const dailyRoutes = daily.map((cron) => routeFile(project, `${String(cron.path).replace(/^\//, "").replace(/\/$/, "")}/route`)).filter((rel) => rel !== null);
    const ownMaintenance = dailyRoutes.find((rel) => OWN_MAINTENANCE_CALL.test(codeOf(project, rel)));
    add(
      ownMaintenance
        ? { step: "2.9", title: "The daily job runs analytics upkeep", status: "PASS", detail: `${ownMaintenance} looks like it clears its own old data (own equivalent, not @adminigloo/analytics' runMaintenance).` }
        : {
            step: "2.9",
            title: "The daily job runs analytics upkeep",
            status: "MANUAL",
            detail: "The kit isn't used here (no @adminigloo package in package.json); check that the daily job clears any old analytics or session data, by hand.",
          },
    );
  } else {
    add(
      !hasAnalytics
        ? { step: "2.9", title: "The daily job runs analytics upkeep", status: "FAIL", detail: "@adminigloo/analytics is not installed.", next: "Install the bundle (2.1), then call analytics.runMaintenance({ timeZone }) from the daily cron (2.9)." }
        : codeMatching(project, /\brunMaintenance\s*\(/).length > 0
          ? { step: "2.9", title: "The daily job runs analytics upkeep", status: "PASS", detail: `runMaintenance is called in ${codeMatching(project, /\brunMaintenance\s*\(/).slice(0, 2).join(", ")}.` }
          : {
              step: "2.9",
              title: "The daily job runs analytics upkeep",
              status: "FAIL",
              detail: "No app code calls runMaintenance, so old salts and sessions are never cleared.",
              next: "In the daily cron, in its own try/catch: await analytics.runMaintenance({ timeZone }); await audience.maintain(); (2.9).",
            },
    );
  }

  // 3.2, 3.4, 3.5 — the routes that read site.ts
  /**
   * @param {string} step
   * @param {string} title
   * @param {string[]} bases
   * @param {string} staticFile
   * @param {RegExp} builder
   * @param {string} next
   * @param {(text: string) => string[]} [extraProblems]  real problems, independent of the kit (a stale export, a missing sibling, ...)
   * @param {(text: string) => string | null} [nonKitSignal]  for a non-kit project with no extraProblems and no builder call: a one-line reason to PASS, or null to report MANUAL instead
   */
  const routeCheck = (step, title, bases, staticFile, builder, next, extraProblems, nonKitSignal) => {
    if (!appDir) {
      add({ step, title, status: "SKIP", detail: "No app/ or src/app/ folder; check by hand." });
      return;
    }
    const route = bases.map((base) => routeFile(project, base)).find((rel) => rel !== null) ?? null;
    const text = route ? (project.read(route) ?? "") : "";
    const staticProblem = project.files.includes(staticFile) ? `${staticFile} is a fixed file: it can't follow the path list or close previews` : null;
    const usesBuilder = route !== null && builder.test(text);
    const extra = route && extraProblems ? extraProblems(text).map((problem) => `${route} ${problem}`) : [];
    if (!route || usesBuilder || usesKit) {
      // Unchanged behavior: no route at all, a route that calls the kit's
      // own builder, or any route in a project that already has the kit
      // installed (it has @adminigloo/seo already — it should use it here too).
      const problems = [staticProblem, !route ? "no route serves it" : usesBuilder ? null : `${route} is written by hand, not with @adminigloo/seo`, ...extra].filter(Boolean);
      add(problems.length > 0 ? { step, title, status: "FAIL", detail: `${problems.join("; ")}.`, next } : { step, title, status: "PASS", detail: `${route}.` });
      return;
    }
    // A hand-rolled route in a project that uses no @adminigloo package at
    // all: a real problem (the static file, or one of extraProblems) still
    // FAILs — neither is about the kit. Otherwise, look for the route's own
    // working equivalent; not finding one is MANUAL, never FAIL, since the
    // doctor can't prove it is missing.
    const realProblems = [staticProblem, ...extra].filter(Boolean);
    if (realProblems.length > 0) {
      add({ step, title, status: "FAIL", detail: `${realProblems.join("; ")}.`, next });
      return;
    }
    const signal = nonKitSignal ? nonKitSignal(text) : "no stale revalidate export and no new Date() fallback";
    add(
      signal
        ? { step, title, status: "PASS", detail: `${route}: ${signal} (own equivalent, not @adminigloo/seo).` }
        : { step, title, status: "MANUAL", detail: `The kit isn't used here (no @adminigloo package in package.json); check ${route} by hand: ${next}` },
    );
  };
  routeCheck(
    "3.2",
    "robots.txt is built by robotsPolicy",
    ["robots", "robots.txt/route"],
    "public/robots.txt",
    /\brobotsPolicy\s*\(/,
    "app/robots.ts: return robotsPolicy(site, { crawlers: [...KNOWN_CRAWLERS, ...ROBOTS_CONTROL_TOKENS] }), and no public/robots.txt (3.2).",
    undefined,
    robotsEquivalentSignal,
  );
  routeCheck(
    "3.4",
    "The sitemap is built by sitemapEntries, dynamic, with real dates",
    ["sitemap", "sitemap.xml/route"],
    "public/sitemap.xml",
    /\b(sitemapEntries|buildSitemaps)\s*\(/,
    "app/sitemap.ts: toNextSitemap(sitemapEntries(site, [...pathEntries(site), ...rows with their updatedAt])), no revalidate export, never new Date() (3.4).",
    (text) => [
      ...(/export\s+const\s+revalidate\b/.test(text) ? ["exports revalidate, so it serves a stale copy after a save"] : []),
      ...(/new\s+Date\(\s*\)/.test(text) ? ["writes new Date() for a page's date, which can report the fetch time instead of its real update time"] : []),
    ],
  );
  routeCheck(
    "3.5",
    "llms.txt and llms-full.txt are built from the content",
    ["llms.txt/route"],
    "public/llms.txt",
    /\bllmsTxt\s*\(/,
    "app/llms.txt/route.ts and app/llms-full.txt/route.ts returning llmsResponse(llmsTxt(site, registry)) and llmsResponse(llmsFullTxt(site, registry)) (3.5).",
    () => (routeFile(project, "llms-full.txt/route") ? [] : ["has no llms-full.txt sibling"]),
    () => "both llms.txt and llms-full.txt are served, with no shared builder",
  );

  // 4.6 — the privacy page, from the source when the live site wasn't read
  if (!options.liveSiteChecked) {
    const privacyPages = appDir ? project.files.filter((rel) => rel.startsWith(`${appDir}/`) && /\/privacy[^/]*\/page\.(tsx|ts|jsx|js|mdx)$/.test(rel)) : [];
    const mentions = privacyPages.some((rel) => /analytics|without cookies|cookieless|count(s|ed|ing)? visits/i.test(project.read(rel) ?? ""));
    add(
      mentions
        ? { step: "4.6", title: "The privacy page says what the analytics does", status: "PASS", detail: `${privacyPages.join(", ")} mentions it.` }
        : {
            step: "4.6",
            title: "The privacy page says what the analytics does",
            status: "FAIL",
            detail: privacyPages.length > 0 ? `${privacyPages.join(", ")} never mentions analytics or counting visits (if the text lives in a CMS, run with --url to read the live page).` : "No privacy page in the app folder.",
            next: "Add the paragraph from @adminigloo/analytics' README (\"We count visits without cookies. ...\"), checked line by line against the code (4.6).",
          },
    );
  }

  // 5.4 — IndexNow, through the kit or a project's own working setup
  const indexNow = codeMatching(project, /\b(submitUrls|indexNowKeyFile)\s*\(/);
  // A project that predates the kit (one store did) can still have this really
  // wired: a live key file at public/<32 lowercase hex>.txt, plus a script or
  // route that posts straight to IndexNow's own endpoint.
  const indexNowKeyFile = project.files.find((rel) => /^public\/[0-9a-f]{32}\.txt$/.test(rel));
  const genericSubmit = codeMatching(project, /api\.indexnow\.org/).filter((rel) => /\bPOST\b/.test(codeOf(project, rel)));
  add(
    indexNow.length > 0
      ? { step: "5.4", title: "IndexNow is wired", status: "PASS", detail: `In ${indexNow.slice(0, 3).join(", ")}.` }
      : indexNowKeyFile && genericSubmit.length > 0
        ? {
            step: "5.4",
            title: "IndexNow is wired",
            status: "PASS",
            detail: `${indexNowKeyFile} and ${genericSubmit.slice(0, 3).join(", ")} post straight to api.indexnow.org — wired, not through the kit's indexNowKeyFile/submitUrls.`,
          }
        : {
            step: "5.4",
            title: "IndexNow is wired",
            status: "FAIL",
            detail: "No app code calls submitUrls or indexNowKeyFile.",
            next: "Serve indexNowKeyFile(INDEXNOW_KEY) from the proxy and call submitUrls(site, [path], { key }) where pages are published; start with a button for a trusted role (5.4).",
          },
  );

  // 7.5 — no paid AI checker without the owner's yes
  add(
    deps["@adminigloo/aeo"]
      ? {
          step: "7.5",
          title: "No paid AI-citation checker without the owner's yes",
          status: "MANUAL",
          detail: `@adminigloo/aeo ${deps["@adminigloo/aeo"]} is installed. It calls a paid AI API: keep it only with the owner's written yes, the model, the cost per check in cents and a hard monthly cap.`,
          who: "owner",
        }
      : { step: "7.5", title: "No paid AI-citation checker without the owner's yes", status: "PASS", detail: "@adminigloo/aeo is not installed." },
  );

  return { results, mode };
}
