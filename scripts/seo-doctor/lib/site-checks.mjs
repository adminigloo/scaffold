// @ts-check
//
// WHAT A SEARCH ENGINE SEES ON THE LIVE SITE. Every check here is a GET (or a
// DNS lookup) and reads only what any visitor could read: no keys, no
// accounts, no paid API. About a dozen requests for a whole run, one at a
// time.

import { resolveTxt as nodeResolveTxt } from "node:dns/promises";
import {
  canonicalOf,
  decodeEntities,
  h1Count,
  h1TextOf,
  imagesOf,
  jsonLdBlocks,
  linksOf,
  metaContent,
  metaContents,
  noindexIn,
  samePage,
  titleOf,
  typedNodes,
  typesOf,
  visibleMarkup,
} from "./html.mjs";
import { describeError, GOOGLEBOT_USER_AGENT } from "./http.mjs";
import { isAllowed, namesAgent, parseRobots } from "./robots.mjs";

/**
 * @typedef {import("./steps.mjs").Result} Result
 * @typedef {import("./http.mjs").Fetcher} Fetcher
 * @typedef {import("./http.mjs").FetchedFollowed} FetchedFollowed
 * @typedef {(hostname: string) => Promise<string[][]>} ResolveTxt
 *
 * @typedef {object} SiteOptions
 * @property {Fetcher} fetcher
 * @property {ResolveTxt} [resolveTxt]
 * @property {number} [sample]          sitemap pages to read besides the home page (default 5)
 * @property {string | null} [preview]  a preview deployment's address, for step 3.8
 * @property {string[]} [pages]         addresses (or paths) always read besides the sample: a product page, an ad's landing page
 * @property {boolean} [allTitles]      read every sitemap page's title, not just the sample (3.9)
 * @property {() => number} [now]
 *
 * @typedef {{ url: string, html: string, headers: Record<string, string> }} Page
 */

/** Search results cut titles at about this many characters (playbook 3.9). */
export const TITLE_MAX = 60;
/** The AI crawlers the playbook's robots.txt step names (3.2). */
export const AI_CRAWLERS = ["GPTBot", "ClaudeBot", "PerplexityBot", "OAI-SearchBot"];
/** A sitemap whose every date is this close to "now" is writing the fetch time (3.4). */
const NOW_WINDOW_MS = 15 * 60 * 1000;
/** A hop through Clerk's development-key handshake (step 0.2): a `*.clerk.accounts.dev` host, or a `__clerk_handshake=` query param. */
const CLERK_HANDSHAKE = /\bclerk\.accounts\.dev\b|[?&]__clerk_handshake=/i;

/** schema.org types that describe something other than the business itself. */
const NOT_BUSINESS = new Set([
  "WebSite", "WebPage", "CollectionPage", "AboutPage", "ContactPage", "FAQPage", "ItemPage", "BreadcrumbList",
  "ListItem", "Question", "Answer", "PostalAddress", "GeoCoordinates", "GeoCircle", "OpeningHoursSpecification",
  "Service", "Offer", "AggregateOffer", "ImageObject", "Person", "Product", "HowTo", "HowToStep", "ItemList",
  "Article", "BlogPosting", "SearchAction", "EntryPoint", "Place", "City", "State", "Country",
  "AdministrativeArea", "AggregateRating", "Review", "Rating", "ContactPoint", "SpeakableSpecification", "Event",
  "PropertyValue", "DefinedRegion", "Brand", "CreativeWork", "VideoObject", "OfferCatalog",
]);
/** Type names that read as a business: LocalBusiness and its subtypes, Organization. */
const BUSINESS_TYPE = /(Business|Organization|Corporation|Store|Contractor|Shop|Agency|Restaurant|Plumber|Electrician|Locksmith|Dentist|Attorney|Physician|Hotel|Service)$/;
/** Types that are an organization but not a local business with an address. */
const NOT_LOCAL = new Set(["Organization", "Corporation", "OnlineBusiness", "OnlineStore", "NGO"]);

/**
 * What the person typed, as an address: https:// added when there is no scheme.
 * @param {string} input
 */
export function normaliseUrl(input) {
  const trimmed = input.trim();
  const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  url.hash = "";
  return url.toString();
}

/**
 * A URL for display: its path on `origin`, else the whole address.
 * @param {string} url
 * @param {string} origin
 */
function shown(url, origin) {
  try {
    const parsed = new URL(url);
    return parsed.origin === origin ? `${parsed.pathname}${parsed.search}` : url;
  } catch {
    return url;
  }
}

/**
 * Collapsed whitespace, lower-cased: "near-identical" for the duplicate
 * content check (3.15), the way a visitor reading two pages wouldn't notice
 * the difference between "Shower Doors" and "shower   doors".
 * @param {string} value
 */
export function normalizedText(value) {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Up to `count` items spread evenly through `items`, in order.
 * @template T
 * @param {T[]} items
 * @param {number} count
 * @returns {T[]}
 */
export function spread(items, count) {
  if (items.length <= count) return [...items];
  /** @type {T[]} */
  const out = [];
  const step = items.length / count;
  for (let i = 0; i < count; i += 1) {
    const item = items[Math.floor(i * step)];
    if (item !== undefined) out.push(item);
  }
  return out;
}

/**
 * The text of every `<tag>` in an XML document.
 * @param {string} xml
 * @param {string} tag
 */
function xmlValues(xml, tag) {
  /** @type {string[]} */
  const out = [];
  const pattern = new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`, "gi");
  for (let match = pattern.exec(xml); match; match = pattern.exec(xml)) out.push(decodeEntities(match[1] ?? ""));
  return out;
}

/**
 * Whether a page asks to be left out of search, and how.
 * @param {string} html
 * @param {Record<string, string>} headers
 * @returns {string | null}
 */
function noindexReason(html, headers) {
  const header = headers["x-robots-tag"];
  if (header && noindexIn(header)) return `X-Robots-Tag: ${header}`;
  for (const name of ["robots", "googlebot"]) {
    for (const content of metaContents(html, name)) {
      if (noindexIn(content)) return `<meta name="${name}" content="${content}">`;
    }
  }
  return null;
}

/**
 * @param {unknown} value
 */
function present(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/**
 * The node that describes the business, when the page has one.
 * @param {Record<string, unknown>[]} nodes
 */
export function businessNode(nodes) {
  const candidates = nodes.filter((node) => {
    const types = typesOf(node);
    if (!types.some((type) => !NOT_BUSINESS.has(type))) return false;
    return types.some((type) => BUSINESS_TYPE.test(type)) || present(node["address"]);
  });
  /** @param {Record<string, unknown>} node */
  const score = (node) =>
    ["name", "address", "telephone", "url"].filter((key) => present(node[key])).length +
    (typesOf(node).some((type) => !NOT_LOCAL.has(type)) ? 0.5 : 0);
  return candidates.sort((a, b) => score(b) - score(a))[0] ?? null;
}

/**
 * The names a Search Console TXT record may sit on: the bare domain first,
 * then its parents, at most three.
 * @param {string} host
 */
export function dnsNames(host) {
  const labels = host.replace(/^www\./i, "").split(".").filter(Boolean);
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i <= labels.length - 2 && out.length < 3; i += 1) out.push(labels.slice(i).join("."));
  return out;
}

/**
 * Every check of the live site.
 * @param {string} input
 * @param {SiteOptions} options
 * @returns {Promise<{ results: Result[], finalUrl: string | null, pages?: Page[], privacy?: Page | null }>}
 */
export async function runSiteChecks(input, options) {
  const { fetcher } = options;
  const resolveTxt = options.resolveTxt ?? nodeResolveTxt;
  const sample = Math.max(1, Math.min(10, options.sample ?? 5));
  const now = options.now ?? Date.now;
  /** @type {Result[]} */
  const results = [];
  /** @param {Result} result */
  const add = (result) => results.push(result);

  const startUrl = normaliseUrl(input);

  // ---- The home page --------------------------------------------------------
  /** @type {FetchedFollowed} */
  let home;
  try {
    home = await fetcher.get(startUrl);
  } catch (error) {
    const chain = /** @type {{ chain?: { url: string, status: number, location: string | null }[] }} */ (error)?.chain ?? [];
    const handshakeHop = chain.find((hop) => CLERK_HANDSHAKE.test(hop.url) || (hop.location !== null && CLERK_HANDSHAKE.test(hop.location)));
    add(
      handshakeHop
        ? {
            step: "0.2",
            title: "The live site answers",
            status: "FAIL",
            detail: `${startUrl}: redirected through what looks like a Clerk development-key handshake (${chain.map((hop) => hop.url).slice(0, 3).join(" → ")}${chain.length > 3 ? " → ..." : ""}) and never settled.`,
            next: "This usually means a local or preview Clerk instance, not a live-site indexing problem: the doctor (like Googlebot) never carries the dev-browser cookie Clerk's handshake sets, so every hop looks cookie-less again and the loop repeats. Run against the deployed production domain (or a preview using Clerk's production keys) instead.",
          }
        : {
            step: "0.2",
            title: "The live site answers",
            status: "FAIL",
            detail: `${startUrl}: ${describeError(error)}.`,
            next: "Check the address, its DNS and the hosting provider. Nothing else on the site can be checked until it answers.",
          },
    );
    return { results, finalUrl: null };
  }
  const finalUrl = home.finalUrl;
  const final = new URL(finalUrl);
  const origin = final.origin;
  const host = final.hostname;
  /** @param {string} url */
  const at = (url) => shown(url, origin);

  if (home.status !== 200) {
    add({
      step: "0.2",
      title: "The home page answers 200",
      status: "FAIL",
      detail: `${finalUrl} answered ${home.status}.`,
      next: "Make the home page answer 200 on the production domain; search engines drop pages that answer with an error.",
    });
  }

  const headerTag = home.headers["x-robots-tag"];
  add(
    headerTag && noindexIn(headerTag)
      ? {
          step: "0.2",
          title: "No noindex header on the home page",
          status: "FAIL",
          detail: `${finalUrl} sends X-Robots-Tag: ${headerTag}. Google drops every page that says this.`,
          next: "Find what sets the header: the proxy (middleware.ts), next.config headers(), vercel.json headers, or the hosting provider's settings. Remove it for production, then check with curl -sI and Search Console's live test (5.2).",
        }
      : {
          step: "0.2",
          title: "No noindex header on the home page",
          status: "PASS",
          detail: headerTag ? `X-Robots-Tag: ${headerTag} (no noindex).` : "No X-Robots-Tag header.",
        },
  );

  const metaReason = (() => {
    for (const name of ["robots", "googlebot"]) {
      for (const content of metaContents(home.body, name)) if (noindexIn(content)) return `<meta name="${name}" content="${content}">`;
    }
    return null;
  })();
  add(
    metaReason
      ? {
          step: "0.2",
          title: "The home page's robots meta tag allows indexing",
          status: "FAIL",
          detail: `The page carries ${metaReason}.`,
          next: "Production must be indexable: check `indexable` in site.ts (isIndexable with VERCEL_ENV and productionHosts, playbook 2.2) and any page that passes noindex: true.",
        }
      : {
          step: "0.2",
          title: "The home page's robots meta tag allows indexing",
          status: "PASS",
          detail: metaContent(home.body, "robots") ? `robots: "${metaContent(home.body, "robots")}".` : "No robots meta tag (indexable by default).",
        },
  );

  // ---- Googlebot's own User-Agent, with no cookies (3.14) -------------------
  // No Cookie header is ever sent by this tool, so this is already "a
  // crawler's first fetch". The failure this catches is auth/session
  // middleware (Clerk, NextAuth…) whose matcher runs on every route: a
  // crawler never carries a session cookie, so it hits the sign-in redirect
  // every single time (found on an earlier app).
  try {
    const asGooglebot = await fetcher.getOnceAs(finalUrl, GOOGLEBOT_USER_AGENT);
    if (asGooglebot.status === 200) {
      add({
        step: "3.14",
        title: "Googlebot reaches the home page directly: one 200, no redirect",
        status: "PASS",
        detail: `${finalUrl} answered 200 to Googlebot's User-Agent with no cookies.`,
      });
    } else if (asGooglebot.status >= 300 && asGooglebot.status < 400) {
      add({
        step: "3.14",
        title: "Googlebot reaches the home page directly: one 200, no redirect",
        status: "FAIL",
        detail: `${finalUrl} answered ${asGooglebot.status} to Googlebot's User-Agent (location: ${asGooglebot.headers["location"] ?? "none"}).`,
        next: "A redirect with no cookie sent is usually auth/session middleware whose matcher runs on every route. Scope it to the private routes only, e.g. matcher: [\"/admin(.*)\", \"/my-account(.*)\", \"/sign-in(.*)\", \"/(api|trpc)(.*)\"] (3.14).",
      });
    } else {
      add({
        step: "3.14",
        title: "Googlebot reaches the home page directly: one 200, no redirect",
        status: "FAIL",
        detail: `${finalUrl} answered ${asGooglebot.status} to Googlebot's User-Agent.`,
        next: "Make the home page answer 200 to a crawler that sends no cookies (3.14).",
      });
    }
  } catch (error) {
    add({
      step: "3.14",
      title: "Googlebot reaches the home page directly: one 200, no redirect",
      status: "FAIL",
      detail: `${finalUrl} did not answer to Googlebot's User-Agent: ${describeError(error)}.`,
      next: "Make the home page answer to a crawler (3.14).",
    });
  }

  // ---- robots.txt -----------------------------------------------------------
  /** @type {import("./robots.mjs").ParsedRobots | null} */
  let robots = null;
  try {
    const fetched = await fetcher.get(`${origin}/robots.txt`);
    const looksLikeHtml = /^\s*</.test(fetched.body);
    if (fetched.status === 200 && !looksLikeHtml) {
      robots = parseRobots(fetched.body);
      const blocked = ["Googlebot", "Bingbot"].filter((agent) => robots && !isAllowed(robots, agent, "/"));
      add(
        blocked.length > 0
          ? {
              step: "0.2",
              title: "robots.txt lets Google and Bing read the site",
              status: "FAIL",
              detail: `robots.txt blocks the home page for ${blocked.join(" and ")}.`,
              next: "Build robots.txt with robotsPolicy(site, { crawlers }) (3.2); it disallows only the private paths, and only off production does it disallow everything.",
            }
          : { step: "0.2", title: "robots.txt lets Google and Bing read the site", status: "PASS", detail: "Googlebot and Bingbot may read /." },
      );
      const unnamed = AI_CRAWLERS.filter((agent) => robots && !namesAgent(robots, agent));
      const problems = [
        ...(unnamed.length > 0 ? [`does not name ${unnamed.join(", ")}`] : []),
        ...(robots.sitemaps.length === 0 ? ["has no Sitemap line"] : []),
      ];
      add(
        problems.length > 0
          ? {
              step: "3.2",
              title: "robots.txt names the AI crawlers and links the sitemap",
              status: "FAIL",
              detail: `robots.txt ${problems.join(" and ")}.`,
              next: "app/robots.ts: return robotsPolicy(site, { crawlers: [...KNOWN_CRAWLERS, ...ROBOTS_CONTROL_TOKENS] }) with the list from @adminigloo/analytics/crawlers.",
            }
          : {
              step: "3.2",
              title: "robots.txt names the AI crawlers and links the sitemap",
              status: "PASS",
              detail: `Names ${AI_CRAWLERS.join(", ")}; Sitemap: ${robots.sitemaps.join(", ")}.`,
            },
      );
    } else if (fetched.status >= 500) {
      add({
        step: "0.2",
        title: "robots.txt lets Google and Bing read the site",
        status: "FAIL",
        detail: `robots.txt answered ${fetched.status}. Google stops crawling a site while its robots.txt answers with a server error.`,
        next: "Make /robots.txt answer 200 (3.2).",
      });
    } else {
      add({
        step: "0.2",
        title: "robots.txt lets Google and Bing read the site",
        status: "PASS",
        detail: `No robots.txt (it answered ${fetched.status}${looksLikeHtml ? " with a web page" : ""}), so nothing is blocked.`,
      });
      add({
        step: "3.2",
        title: "robots.txt is served",
        status: "FAIL",
        detail: `${origin}/robots.txt answered ${fetched.status}${looksLikeHtml ? " with a web page, not a robots file" : ""}.`,
        next: "Add app/robots.ts returning robotsPolicy(site, { crawlers }) from @adminigloo/seo (3.2).",
      });
    }
  } catch (error) {
    add({
      step: "0.2",
      title: "robots.txt lets Google and Bing read the site",
      status: "FAIL",
      detail: `robots.txt did not answer: ${describeError(error)}.`,
      next: "Make /robots.txt answer 200 (3.2).",
    });
  }

  // ---- The other host (www or bare) ----------------------------------------
  const isName = /[a-z]/i.test(host) && host.includes(".") && !host.endsWith(".localhost");
  if (isName) {
    const otherHost = host.startsWith("www.") ? host.slice(4) : `www.${host}`;
    const otherUrl = `${final.protocol}//${otherHost}/`;
    // The address typed may already be the other host's home page (the bare
    // domain, say): its first hop is then the answer, with no second request.
    const firstHop = home.chain[0];
    const firstHopUrl = firstHop ? new URL(firstHop.url) : null;
    /** @type {{ status: number, location: string | null } | null} */
    let answer =
      firstHop && firstHopUrl && firstHopUrl.hostname === otherHost && firstHopUrl.protocol === final.protocol && firstHopUrl.pathname === "/"
        ? firstHop
        : null;
    /** @type {string | null} */
    let failure = null;
    if (!answer) {
      try {
        const fetched = await fetcher.getOnce(otherUrl);
        answer = { status: fetched.status, location: fetched.headers["location"] ?? null };
      } catch (error) {
        failure = describeError(error);
      }
    }
    if (!answer) {
      add({
        step: "3.1",
        title: `${otherHost} redirects permanently to ${host}`,
        status: "MANUAL",
        detail: `${otherUrl} did not answer (${failure}). If people may type it, add it in the hosting provider as a 308 redirect to ${host}.`,
      });
    } else {
      const target = answer.location ? new URL(answer.location, otherUrl) : null;
      if ((answer.status === 301 || answer.status === 308) && target?.hostname === host) {
        add({ step: "3.1", title: `${otherHost} redirects permanently to ${host}`, status: "PASS", detail: `${otherUrl} → ${answer.status} → ${target.toString()}` });
      } else if (answer.status === 301 || answer.status === 308) {
        add({
          step: "3.1",
          title: `${otherHost} redirects permanently to ${host}`,
          status: "FAIL",
          detail: `${otherUrl} → ${answer.status} → ${target?.toString() ?? "(no location)"}, not ${host}.`,
          next: `Point ${otherHost} at ${host} in the hosting provider's domain settings.`,
        });
      } else if (answer.status >= 300 && answer.status < 400) {
        add({
          step: "3.1",
          title: `${otherHost} redirects permanently to ${host}`,
          status: "FAIL",
          detail: `${otherUrl} → ${answer.status} (temporary) → ${target?.toString() ?? "(no location)"}.`,
          next: `In the hosting provider's domain settings (Vercel: Domains, edit ${otherHost}), change the redirect to 308, then check with curl -sI ${otherUrl}`,
        });
      } else {
        add({
          step: "3.1",
          title: `${otherHost} redirects permanently to ${host}`,
          status: "FAIL",
          detail: `${otherUrl} answered ${answer.status} instead of redirecting${answer.status === 200 ? ": the site is served on two hosts" : ""}.`,
          next: `Make ${otherHost} a 308 redirect to ${host} in the hosting provider's domain settings.`,
        });
      }
    }
  }

  // ---- The sitemap ----------------------------------------------------------
  const sitemapUrl = robots?.sitemaps[0] ?? `${origin}/sitemap.xml`;
  /** @type {string[]} */
  let sitemapUrls = [];
  let sitemapRead = false;
  try {
    const fetched = await fetcher.get(sitemapUrl);
    let xml = fetched.body;
    let note = "";
    if (fetched.status === 200 && /<sitemapindex[\s>]/i.test(xml)) {
      const files = xmlValues(xml, "loc");
      note = ` (a sitemap index of ${files.length} files; the first was read)`;
      const first = files[0];
      xml = "";
      if (first) {
        const child = await fetcher.get(first);
        if (child.status === 200) xml = child.body;
      }
    }
    if (fetched.status !== 200) {
      add({
        step: "3.4",
        title: "The sitemap is served and lists the site's pages",
        status: "FAIL",
        detail: `${sitemapUrl} answered ${fetched.status}.`,
        next: "Add app/sitemap.ts returning toNextSitemap(sitemapEntries(site, [...pathEntries(site), ...]) ) from @adminigloo/seo (3.4).",
      });
    } else if (!/<urlset[\s>]/i.test(xml)) {
      add({
        step: "3.4",
        title: "The sitemap is served and lists the site's pages",
        status: "FAIL",
        detail: `${sitemapUrl}${note} is not a sitemap (no <urlset>).`,
        next: "Serve the sitemap from app/sitemap.ts with @adminigloo/seo's sitemapEntries (3.4).",
      });
    } else {
      sitemapRead = true;
      sitemapUrls = xmlValues(xml, "loc");
      const offHost = sitemapUrls.filter((url) => {
        try {
          return new URL(url).origin !== origin;
        } catch {
          return true;
        }
      });
      add(
        sitemapUrls.length === 0 || offHost.length > 0
          ? {
              step: "3.4",
              title: "The sitemap is served and lists the site's pages",
              status: "FAIL",
              detail:
                sitemapUrls.length === 0
                  ? `${sitemapUrl}${note} lists no pages.`
                  : `${offHost.length} of ${sitemapUrls.length} addresses are not on ${origin}, e.g. ${offHost.slice(0, 3).join(", ")}.`,
              next:
                sitemapUrls.length === 0
                  ? "List the public pages: sitemapEntries(site, [...pathEntries(site), ...content rows]) (3.4)."
                  : `List only the main host's addresses: defineSite({ url: "${origin}" }) and sitemapEntries refuse any other (3.4).`,
            }
          : { step: "3.4", title: "The sitemap is served and lists the site's pages", status: "PASS", detail: `${sitemapUrl}${note}: ${sitemapUrls.length} addresses on ${origin}.` },
      );
      const lastmods = xmlValues(xml, "lastmod");
      const times = lastmods.map((value) => Date.parse(value)).filter((time) => Number.isFinite(time));
      const allNow = times.length >= 2 && times.every((time) => Math.abs(now() - time) < NOW_WINDOW_MS);
      add(
        allNow
          ? {
              step: "3.4",
              title: "Sitemap dates are content dates, not the fetch time",
              status: "FAIL",
              detail: `All ${times.length} <lastmod> dates are within 15 minutes of now (${lastmods[0]}): the sitemap writes the time it was fetched.`,
              next: "Give each entry its content's real updatedAt, or a fixed date for static pages, or null; never new Date() (3.4).",
            }
          : {
              step: "3.4",
              title: "Sitemap dates are content dates, not the fetch time",
              status: "PASS",
              detail: times.length === 0 ? "No <lastmod> dates (allowed: a page with no known date has none)." : `${times.length} dates, not all \"now\".`,
            },
      );
    }
  } catch (error) {
    add({
      step: "3.4",
      title: "The sitemap is served and lists the site's pages",
      status: "FAIL",
      detail: `${sitemapUrl} did not answer: ${describeError(error)}.`,
      next: "Make the sitemap answer 200 (3.4).",
    });
  }

  // ---- A sample of pages ----------------------------------------------------
  /** @type {Page[]} */
  const pages = [];
  if (home.status === 200) pages.push({ url: finalUrl, html: home.body, headers: home.headers });
  const fromSitemap = sitemapRead && sitemapUrls.length > 0;
  const pool = (
    fromSitemap
      ? sitemapUrls
      : linksOf(home.body, finalUrl).filter((url) => {
          try {
            return new URL(url).origin === origin;
          } catch {
            return false;
          }
        })
  ).filter((url) => !samePage(url, finalUrl));
  // Pages named with --page are always read, first: a product page or an
  // ad's landing page is what phase 10 has to see, and a sitemap sample may
  // miss it.
  /** @type {string[]} */
  const named = [];
  for (const given of options.pages ?? []) {
    try {
      const url = new URL(given, finalUrl).toString();
      if (!samePage(url, finalUrl) && !named.some((other) => samePage(other, url))) named.push(url);
    } catch {
      // not an address; the CLI already refused it
    }
  }
  const picked = [...named, ...spread(pool.filter((url) => !named.some((other) => samePage(other, url))), sample)];
  /** @type {string[]} */
  const pageProblems = [];
  for (const url of picked) {
    try {
      const fetched = await fetcher.get(url);
      if (fetched.chain.length > 1) pageProblems.push(`${at(url)} redirects to ${at(fetched.finalUrl)}: list the final address`);
      if (fetched.status !== 200) {
        pageProblems.push(`${at(url)} answers ${fetched.status}`);
        continue;
      }
      const reason = noindexReason(fetched.body, fetched.headers);
      if (reason) pageProblems.push(`${at(url)} asks to be left out of search (${reason})`);
      pages.push({ url: fetched.finalUrl, html: fetched.body, headers: fetched.headers });
    } catch (error) {
      pageProblems.push(`${at(url)}: ${describeError(error)}`);
    }
  }
  if (picked.length > 0) {
    const where = fromSitemap ? `${picked.length} of the sitemap's ${sitemapUrls.length} pages` : `${picked.length} pages linked from the home page (no sitemap)`;
    add(
      pageProblems.length > 0
        ? {
            step: "3.4",
            title: "Sampled pages answer 200 and may be indexed",
            status: "FAIL",
            detail: `Read ${where}: ${pageProblems.join("; ")}.`,
            next: "The sitemap lists only live, indexable, final addresses: fix or remove each one above (3.4).",
          }
        : { step: "3.4", title: "Sampled pages answer 200 and may be indexed", status: "PASS", detail: `Read ${where}: ${picked.map(at).join(", ")}.` },
    );
  }

  // ---- Every sitemap page's title, with --all-titles -------------------------
  // The owner's "Done when" asks for every page, not a sample: read only
  // enough of each to get its <title> (still a plain GET, same fetcher), and
  // reuse a page already read above instead of fetching it twice.
  if (options.allTitles && sitemapRead && sitemapUrls.length > 0) {
    /** @param {string} url */
    const alreadyRead = (url) => pages.find((page) => samePage(page.url, url)) ?? null;
    /** @type {string[]} */
    const allTitleProblems = [];
    /** @type {Map<string, string[]>} */
    const byTitleAll = new Map();
    for (const url of sitemapUrls) {
      try {
        const existing = alreadyRead(url);
        let html;
        if (existing) {
          html = existing.html;
        } else {
          const fetched = await fetcher.get(url);
          if (fetched.status !== 200) {
            allTitleProblems.push(`${at(url)} answers ${fetched.status}`);
            continue;
          }
          html = fetched.body;
        }
        const title = titleOf(html);
        if (!title) {
          allTitleProblems.push(`${at(url)} has no title`);
          continue;
        }
        if (title.length > TITLE_MAX) allTitleProblems.push(`${at(url)}: "${title}" is ${title.length} characters`);
        byTitleAll.set(title, [...(byTitleAll.get(title) ?? []), at(url)]);
      } catch (error) {
        allTitleProblems.push(`${at(url)}: ${describeError(error)}`);
      }
    }
    for (const [title, where] of byTitleAll) if (where.length > 1) allTitleProblems.push(`"${title}" is the title of ${where.join(" and ")}`);
    const overBudget = sitemapUrls.length > 30 ? " (more than the doctor's normal 30-request budget; raised for --all-titles)" : "";
    add(
      allTitleProblems.length > 0
        ? {
            step: "3.9",
            title: `Every sitemap page's title is present, under ${TITLE_MAX} characters, and unique`,
            status: "FAIL",
            detail: `Read all ${sitemapUrls.length} sitemap pages' titles${overBudget}: ${allTitleProblems.join("; ")}.`,
            next: `Give every sitemap page its own title, under ${TITLE_MAX} characters (3.9).`,
          }
        : {
            step: "3.9",
            title: `Every sitemap page's title is present, under ${TITLE_MAX} characters, and unique`,
            status: "PASS",
            detail: `All ${sitemapUrls.length} sitemap pages' titles are present, unique and under ${TITLE_MAX} characters${overBudget}.`,
          },
    );
  }

  // ---- Per page: canonical, title, description, h1, images -------------------
  if (pages.length > 0) {
    /** @type {string[]} */
    const canonicalProblems = [];
    for (const page of pages) {
      const canonical = canonicalOf(page.html);
      if (canonical === null || canonical === "") {
        canonicalProblems.push(`${at(page.url)} has no canonical`);
        continue;
      }
      let resolved = "";
      try {
        resolved = new URL(canonical, page.url).toString();
      } catch {
        canonicalProblems.push(`${at(page.url)}: canonical "${canonical}" is not an address`);
        continue;
      }
      if (!samePage(resolved, page.url)) canonicalProblems.push(`${at(page.url)} names ${resolved}`);
    }
    add(
      canonicalProblems.length > 0
        ? {
            step: "2.3",
            title: "Each page's canonical is itself, on the main host",
            status: "FAIL",
            detail: `${canonicalProblems.join("; ")}.`,
            next: "Build each page's metadata with pageMetadata(site, { path, ... }): the canonical is then always the page itself on site.url's host (2.3).",
          }
        : { step: "2.3", title: "Each page's canonical is itself, on the main host", status: "PASS", detail: `${pages.length} pages checked, each names itself on ${host}.` },
    );

    /** @type {string[]} */
    const titleProblems = [];
    /** @type {Map<string, string[]>} */
    const byTitle = new Map();
    for (const page of pages) {
      const title = titleOf(page.html);
      if (!title) {
        titleProblems.push(`${at(page.url)} has no title`);
        continue;
      }
      if (title.length > TITLE_MAX) titleProblems.push(`${at(page.url)}: "${title}" is ${title.length} characters`);
      byTitle.set(title, [...(byTitle.get(title) ?? []), at(page.url)]);
    }
    for (const [title, where] of byTitle) if (where.length > 1) titleProblems.push(`"${title}" is the title of ${where.join(" and ")}`);
    add(
      titleProblems.length > 0
        ? {
            step: "3.9",
            title: `Titles present, under ${TITLE_MAX} characters, and unique`,
            status: "FAIL",
            detail: `${titleProblems.join("; ")}.`,
            next: `Shorten the words, not the brand: pageMetadata adds the brand once; keep the whole title under about ${TITLE_MAX} characters and different on every page (3.9).`,
          }
        : { step: "3.9", title: `Titles present, under ${TITLE_MAX} characters, and unique`, status: "PASS", detail: `${pages.length} pages, longest ${Math.max(...[...byTitle.keys()].map((t) => t.length))} characters.` },
    );

    /** @type {string[]} */
    const descriptionProblems = [];
    /** @type {Map<string, string[]>} */
    const byDescription = new Map();
    for (const page of pages) {
      const description = metaContent(page.html, "description")?.trim() ?? "";
      if (!description) {
        descriptionProblems.push(`${at(page.url)} has none`);
        continue;
      }
      byDescription.set(description, [...(byDescription.get(description) ?? []), at(page.url)]);
    }
    for (const [, where] of byDescription) if (where.length > 1) descriptionProblems.push(`${where.join(" and ")} share one`);
    add(
      descriptionProblems.length > 0
        ? {
            step: "3.9",
            title: "Meta descriptions present and unique",
            status: "FAIL",
            detail: `${descriptionProblems.join("; ")}.`,
            next: "Give every page its own description of about 50 to 160 characters through pageMetadata's description (3.9).",
          }
        : { step: "3.9", title: "Meta descriptions present and unique", status: "PASS", detail: `${pages.length} pages, each with its own.` },
    );

    const headingProblems = pages
      .map((page) => ({ page, count: h1Count(page.html) }))
      .filter(({ count }) => count !== 1)
      .map(({ page, count }) => `${at(page.url)} has ${count}`);
    add(
      headingProblems.length > 0
        ? {
            step: "3.9",
            title: "One main heading (h1) per page",
            status: "FAIL",
            detail: `${headingProblems.join("; ")}.`,
            next: "Give each page exactly one <h1> that says what the page is; make the others h2 (3.9).",
          }
        : { step: "3.9", title: "One main heading (h1) per page", status: "PASS", detail: `${pages.length} pages, one h1 each.` },
    );

    /** @type {string[]} */
    const missingAlt = [];
    /** @type {string[]} */
    const emptyAlt = [];
    for (const page of pages) {
      const images = imagesOf(page.html);
      const missing = images.filter((image) => image.alt === null).length;
      const empty = images.filter((image) => image.alt === "").length;
      if (missing > 0) missingAlt.push(`${at(page.url)}: ${missing}`);
      if (empty > 0) emptyAlt.push(`${at(page.url)}: ${empty}`);
    }
    add(
      missingAlt.length > 0
        ? {
            step: "3.11",
            title: "Every image has an alt attribute",
            status: "FAIL",
            detail: `Images with no alt at all: ${missingAlt.join("; ")}.`,
            next: "Describe what each image shows in its alt; only a purely decorative image gets alt=\"\" (3.11).",
          }
        : { step: "3.11", title: "Every image has an alt attribute", status: "PASS", detail: `${pages.length} pages read.` },
    );
    if (emptyAlt.length > 0) {
      add({
        step: "3.11",
        title: "Empty alt=\"\" images are really decorative",
        status: "MANUAL",
        detail: `Look at each: ${emptyAlt.join("; ")}. A picture that shows the service is not decorative.`,
      });
    }

    // ---- Duplicate content across the sampled pages (3.15) -----------------
    // No extra requests: the same pages 3.9 already read. Whitespace and case
    // are normalized, so "Shower Doors" and "shower   doors" count as one, the
    // way one shop's /areas/{slug} duplicated /services/{slug}.
    /** @param {string} html */
    const descriptionOf = (html) => metaContent(html, "description");
    /** @type {[string, (html: string) => string | null][]} */
    const fields = [["title", titleOf], ["h1", h1TextOf], ["description", descriptionOf]];
    /** @type {string[]} */
    const duplicates = [];
    for (const [field, reader] of fields) {
      /** @type {Map<string, string[]>} */
      const byValue = new Map();
      for (const page of pages) {
        const value = reader(page.html);
        if (!value || !value.trim()) continue;
        const key = normalizedText(value);
        byValue.set(key, [...(byValue.get(key) ?? []), at(page.url)]);
      }
      for (const [value, where] of byValue) if (where.length > 1) duplicates.push(`${field} "${value}" on ${where.join(" and ")}`);
    }
    add(
      duplicates.length > 0
        ? {
            step: "3.15",
            title: "No two different pages share a title, h1 or description",
            status: "FAIL",
            detail: `${duplicates.join("; ")}.`,
            next: "Give each page its own content, or make the one that is not the real page answer 404 or noindex; a dynamic route's generateMetadata should never fall through to another page's values (3.15).",
          }
        : { step: "3.15", title: "No two different pages share a title, h1 or description", status: "PASS", detail: `${pages.length} pages checked; no shared title, h1 or description.` },
    );
  }

  // ---- llms.txt -------------------------------------------------------------
  try {
    const fetched = await fetcher.get(`${origin}/llms.txt`);
    const isHtml = /^\s*</.test(fetched.body);
    if (fetched.status === 200 && !isHtml && /^\s*#\s/.test(fetched.body)) {
      const links = (fetched.body.match(/\]\(https?:\/\//g) ?? []).length;
      add({ step: "3.5", title: "llms.txt is served", status: "PASS", detail: `${origin}/llms.txt: ${fetched.body.split("\n").length} lines, ${links} links.` });
    } else {
      add({
        step: "3.5",
        title: "llms.txt is served",
        status: "FAIL",
        detail:
          fetched.status !== 200
            ? `${origin}/llms.txt answered ${fetched.status}.`
            : isHtml
              ? `${origin}/llms.txt answers with a web page, not the text file.`
              : `${origin}/llms.txt does not start with a "# Title" line.`,
        next: "Add app/llms.txt/route.ts and app/llms-full.txt/route.ts returning llmsResponse(llmsTxt(site, registry)) and llmsResponse(llmsFullTxt(site, registry)) (3.5).",
      });
    }
  } catch (error) {
    add({ step: "3.5", title: "llms.txt is served", status: "FAIL", detail: `llms.txt did not answer: ${describeError(error)}.`, next: "Serve /llms.txt (3.5)." });
  }

  // ---- Structured data on the home page ------------------------------------
  if (home.status === 200) {
    const blocks = jsonLdBlocks(home.body);
    const broken = blocks.filter((block) => block.error !== undefined);
    const nodes = blocks.flatMap((block) => (block.error === undefined ? typedNodes(block.value) : []));
    const business = businessNode(nodes);
    if (blocks.length === 0) {
      add({
        step: "3.6",
        title: "Structured data describes the business",
        status: "FAIL",
        detail: "The home page has no JSON-LD.",
        next: "Render graph(localBusiness(site, {...}), webSite(site), ...) through <JsonLd> from @adminigloo/seo/react (3.6).",
      });
    } else if (broken.length > 0) {
      add({
        step: "3.6",
        title: "Structured data describes the business",
        status: "FAIL",
        detail: `${broken.length} of ${blocks.length} JSON-LD blocks do not parse (${broken[0]?.error}).`,
        next: "Render JSON-LD through <JsonLd> from @adminigloo/seo/react, which escapes it (3.6).",
      });
    } else if (!business) {
      add({
        step: "3.6",
        title: "Structured data describes the business",
        status: "FAIL",
        detail: `JSON-LD found (${[...new Set(nodes.flatMap(typesOf))].join(", ") || "no types"}), but no business node.`,
        next: "Add the business with localBusiness(site, { name, address, telephone, ... }) and a specific type (3.6, 6.6).",
      });
    } else {
      const types = typesOf(business);
      // The type decides: a LocalBusiness subtype needs an address and a
      // phone; an Organization or an online store is not held to them.
      const local = types.some((type) => !NOT_LOCAL.has(type));
      const missing = ["name", "url", ...(local ? ["address", "telephone"] : [])].filter((key) => !present(business[key]));
      const sameAs = business["sameAs"];
      const label = `${types.join(", ")} "${typeof business["name"] === "string" ? business["name"] : "?"}"`;
      if (missing.length > 0) {
        add({
          step: "3.6",
          title: "Structured data describes the business",
          status: "FAIL",
          detail: `${label} is missing ${missing.join(", ")}.`,
          next: "Fill them in with the exact name, address and phone the business uses everywhere (6.6).",
        });
      } else if (!local) {
        add({
          step: "3.6",
          title: "Structured data describes the business",
          status: "MANUAL",
          detail: `${label} is not a local business type, so its address and telephone were not checked. If customers come to a place, or it serves an area, use localBusiness with both (6.6).`,
        });
      } else {
        add({
          step: "3.6",
          title: "Structured data describes the business",
          status: "PASS",
          detail: `${label} with name, address, telephone and url; sameAs: ${Array.isArray(sameAs) ? sameAs.length : present(sameAs) ? 1 : 0}.`,
        });
      }
      const alternate = business["alternateName"];
      add(
        present(alternate)
          ? { step: "3.7", title: "The business's other names are listed (alternateName)", status: "PASS", detail: `alternateName: ${Array.isArray(alternate) ? alternate.join("; ") : String(alternate)}.` }
          : {
              step: "3.7",
              title: "The business's other names are listed (alternateName)",
              status: "MANUAL",
              detail: "No alternateName. If the business is known by other names (initials, a reversed name, an old name), list them; never invent one.",
            },
      );
    }

    const verification = metaContent(home.body, "google-site-verification");
    add(
      verification
        ? { step: "1.4", title: "Search Console HTML-tag verification is on the page", status: "PASS", detail: "<meta name=\"google-site-verification\"> is present." }
        : {
            step: "1.4",
            title: "Search Console HTML-tag verification is on the page",
            status: "FAIL",
            detail: "No google-site-verification meta tag, so the site depends on the DNS record alone.",
            next: "defineSite({ verification: { google: process.env.GOOGLE_SITE_VERIFICATION } }) and set the value from Search Console's HTML-tag method (1.4).",
          },
    );
  }

  // ---- DNS: the Search Console record ---------------------------------------
  if (isName) {
    const names = dnsNames(host);
    /** @type {string | null} */
    let foundOn = null;
    /** @type {string | null} */
    let lookupError = null;
    for (const name of names) {
      try {
        const records = await resolveTxt(name);
        if (records.some((chunks) => chunks.join("").startsWith("google-site-verification="))) {
          foundOn = name;
          break;
        }
      } catch (error) {
        const code = /** @type {{ code?: string }} */ (error).code;
        if (code !== "ENODATA" && code !== "ENOTFOUND") lookupError = `${code ?? "error"} looking up ${name}`;
      }
    }
    add(
      foundOn
        ? { step: "1.3", title: "Search Console DNS record is live", status: "PASS", detail: `google-site-verification TXT record on ${foundOn}.` }
        : lookupError
          ? { step: "1.3", title: "Search Console DNS record is live", status: "MANUAL", detail: `Could not look it up (${lookupError}); check the TXT record at the registrar.` }
          : {
              step: "1.3",
              title: "Search Console DNS record is live",
              status: "FAIL",
              detail: `No google-site-verification TXT record on ${names.join(" or ")}.`,
              next: "Owner: Search Console, Add property, Domain; add the TXT record it gives at the registrar on host @; then Verify (1.3).",
              who: "owner",
            },
    );
  }

  // ---- The privacy page ------------------------------------------------------
  const privacyLink =
    linksOf(home.body, finalUrl).find((url) => {
      try {
        const parsed = new URL(url);
        return parsed.origin === origin && /privacy/i.test(parsed.pathname);
      } catch {
        return false;
      }
    }) ?? `${origin}/privacy`;
  const sampledPrivacy = pages.find((page) => samePage(page.url, privacyLink));
  /** @type {Page | null} */
  let privacyPage = null;
  try {
    const privacy = sampledPrivacy ?? (await fetcher.get(privacyLink).then((fetched) => (fetched.status === 200 ? { url: fetched.finalUrl, html: fetched.body, headers: fetched.headers } : null)));
    if (!privacy) {
      add({
        step: "4.6",
        title: "The privacy page says what the analytics does",
        status: "FAIL",
        detail: `No privacy page found at ${at(privacyLink)}.`,
        next: "Publish a privacy page with the analytics README's suggested paragraph, checked against the code (4.6).",
      });
    } else {
      privacyPage = privacy;
      const text = visibleMarkup(privacy.html).replace(/<[^>]+>/g, " ");
      const mentions = /analytics|without cookies|cookieless|count(s|ed|ing)? visits/i.test(text);
      add(
        mentions
          ? { step: "4.6", title: "The privacy page says what the analytics does", status: "PASS", detail: `${at(privacy.url)} mentions the visit counting.` }
          : {
              step: "4.6",
              title: "The privacy page says what the analytics does",
              status: "FAIL",
              detail: `${at(privacy.url)} never mentions analytics or counting visits.`,
              next: "Add the paragraph from @adminigloo/analytics' README (\"We count visits without cookies. ...\"), checked line by line against the code (4.6).",
            },
      );
    }
  } catch (error) {
    add({ step: "4.6", title: "The privacy page says what the analytics does", status: "MANUAL", detail: `${at(privacyLink)} did not answer (${describeError(error)}); check it by hand.` });
  }

  // ---- A preview deployment ---------------------------------------------------
  if (options.preview) {
    results.push(await checkPreview(options.preview, fetcher));
  } else {
    add({ step: "3.8", title: "Preview deployments are closed to search", status: "MANUAL", detail: "Run again with --preview <a preview deployment's address> to check it." });
  }

  return { results, finalUrl, pages, privacy: privacyPage };
}

/**
 * Step 3.8: a preview deployment serves noindex, a closed robots.txt, an
 * empty sitemap and no llms.txt.
 * @param {string} input
 * @param {Fetcher} fetcher
 * @returns {Promise<Result>}
 */
export async function checkPreview(input, fetcher) {
  const start = normaliseUrl(input);
  const origin = new URL(start).origin;
  /** @type {string[]} */
  const open = [];
  /** @type {string[]} */
  const closed = [];
  /** @param {number} status */
  const isProtected = (status) => status === 401 || status === 403;

  try {
    const home = await fetcher.get(start);
    if (isProtected(home.status)) closed.push(`the home page answers ${home.status} (protected)`);
    else if (noindexReason(home.body, home.headers)) closed.push("the home page sends noindex");
    else open.push("the home page has no noindex");
  } catch (error) {
    return { step: "3.8", title: "Preview deployments are closed to search", status: "MANUAL", detail: `${start} did not answer (${describeError(error)}).` };
  }

  try {
    const robots = await fetcher.get(`${origin}/robots.txt`);
    if (isProtected(robots.status)) closed.push(`robots.txt answers ${robots.status}`);
    else if (robots.status === 200 && !isAllowed(parseRobots(robots.body), "Googlebot", "/")) closed.push("robots.txt disallows everything");
    else open.push(robots.status === 200 ? "robots.txt lets Googlebot in" : `robots.txt answers ${robots.status}, which lets every crawler in`);
  } catch (error) {
    open.push(`robots.txt did not answer (${describeError(error)})`);
  }

  try {
    const sitemap = await fetcher.get(`${origin}/sitemap.xml`);
    const count = sitemap.status === 200 ? xmlValues(sitemap.body, "loc").length : 0;
    if (count > 0) open.push(`the sitemap lists ${count} addresses`);
    else closed.push(sitemap.status === 200 ? "the sitemap is empty" : `the sitemap answers ${sitemap.status}`);
  } catch (error) {
    closed.push(`the sitemap did not answer (${describeError(error)})`);
  }

  try {
    const llms = await fetcher.get(`${origin}/llms.txt`);
    if (llms.status === 200 && llms.body.trim() !== "" && !/^\s*</.test(llms.body)) open.push("llms.txt is served");
    else closed.push(`llms.txt answers ${llms.status}`);
  } catch (error) {
    closed.push(`llms.txt did not answer (${describeError(error)})`);
  }

  return open.length > 0
    ? {
        step: "3.8",
        title: "Preview deployments are closed to search",
        status: "FAIL",
        detail: `${start}: ${open.join("; ")}.`,
        next: "Decide indexability once: defineSite({ indexable: isIndexable({ env: process.env.VERCEL_ENV, ... }) }); robots, sitemap, llms.txt and the noindex tag all follow it (2.2, 3.8).",
      }
    : { step: "3.8", title: "Preview deployments are closed to search", status: "PASS", detail: `${start}: ${closed.join("; ")}.` };
}
