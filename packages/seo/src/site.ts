import { Issues, SeoError } from "./errors.js";
import { definePaths, EMPTY_PATHS, isPathList, pathRule, type PathList, type PathListInput } from "./paths.js";
import { isHttpUrl, oneLine } from "./util.js";

/**
 * The site, defined once and passed to every builder: its address, its name,
 * the share image every page falls back to, its path list, and whether this
 * deployment may be indexed at all. One `indexable` value feeds the robots
 * meta tag, the X-Robots-Tag header, robots.txt, the sitemap and IndexNow, so
 * the page and the file can never say different things (the reference site's
 * `INDEXABLE` rule).
 */

/** A share image as the site and page metadata carry it (named apart from `./og`'s `ShareImage` component). */
export interface ShareImageMeta {
  /** Absolute after defineSite / pageMetadata resolve it. */
  readonly url: string;
  readonly width?: number;
  readonly height?: number;
  readonly alt?: string;
  readonly type?: string;
}

/** A path ("/og.png") or URL, or the full descriptor. */
export type ShareImageInput = string | { url: string; width?: number; height?: number; alt?: string; type?: string };

export interface SiteInput {
  /** The production origin, e.g. "https://acmehunts.example.com". No path: base paths are not supported. */
  url: string;
  /** The brand, as it should appear once at the end of a title. */
  name: string;
  /**
   * May this deployment be indexed? Required, so the decision is always made
   * on purpose: pass `isIndexable({ env, host })`. When false, every page is
   * noindex, robots.txt refuses everything, the sitemap is empty and IndexNow
   * sends nothing.
   */
  indexable: boolean;
  /** The default meta description, for pages that do not set their own. */
  description?: string;
  /** Open Graph locale. Default "en_US". */
  locale?: string;
  /** BCP 47 language for JSON-LD `inLanguage`. Default derived from `locale` ("en-US"). */
  language?: string;
  /** Between a page title and the brand. Default " | ". */
  titleSeparator?: string;
  /**
   * The share image a page uses when it has none of its own, at an address
   * that never changes: a static file in public/ or a route handler at a
   * fixed path ("/og.png" — create-app writes app/og.png/route.tsx). NOT a
   * root `opengraph-image.tsx`: Next 16 serves those under a hashed name
   * ("/opengraph-image-2bab54?…"), so "/opengraph-image" is a 404 (0.3).
   * Give width and height (1200×630) so previews draw before the image loads.
   */
  image?: ShareImageInput;
  /** Twitter/X handles, with or without the "@". */
  twitter?: { site?: string; creator?: string };
  /** Match `trailingSlash` in next.config. Default false. */
  trailingSlash?: boolean;
  /** The one path list for robots.txt, noindex and the sitemap. */
  paths?: PathList | PathListInput;
  /**
   * A line the site has to carry wherever it describes itself (0.4), for a
   * site built around somebody else's work: "An unofficial fan site; not
   * affiliated with the author or publisher." llms.txt and llms-full.txt print
   * it under the summary, so an answer engine quoting the site quotes it too;
   * the generated footer and terms show it. One line.
   */
  disclaimer?: string;
  /**
   * Ownership tokens (0.4; 0.7 adds Meta and Pinterest) from each engine's
   * or platform's own "HTML tag"/domain-verification method:
   * `siteMetadata` writes each as its verification meta tag on every page.
   * The token is the tag's `content` value; a pasted
   * `google-site-verification=…` TXT value works too for the search engines.
   * Empty or null is skipped, so `process.env.GOOGLE_SITE_VERIFICATION` can
   * be passed as it is.
   */
  verification?: SiteVerificationInput;
}

/**
 * The engines and platforms `verification` covers: Google, Bing
 * (msvalidate.01) and Yandex (search), plus Meta Business (`facebookDomain`
 * — checked before ads or a catalog feed may link to the domain) and
 * Pinterest (`pinterest`) (0.7).
 */
export interface SiteVerificationInput {
  google?: string | null;
  bing?: string | null;
  yandex?: string | null;
  facebookDomain?: string | null;
  pinterest?: string | null;
}

export interface Site {
  /** The origin, no trailing slash: "https://acmehunts.example.com". */
  readonly url: string;
  readonly host: string;
  readonly name: string;
  readonly indexable: boolean;
  readonly description?: string;
  readonly locale: string;
  readonly language: string;
  readonly titleSeparator: string;
  readonly image?: ShareImageMeta;
  readonly twitter?: { readonly site?: string; readonly creator?: string };
  readonly trailingSlash: boolean;
  readonly paths: PathList;
  readonly disclaimer?: string;
  readonly verification?: {
    readonly google?: string;
    readonly bing?: string;
    readonly yandex?: string;
    readonly facebookDomain?: string;
    readonly pinterest?: string;
  };
}

/** What a verification token may contain: the characters the engines and platforms issue (letters, digits, - and _). */
const VERIFICATION_TOKEN = /^[A-Za-z0-9_-]{8,200}$/;

/**
 * Prefixes pasted straight from each method's own instructions, so copying
 * the TXT-record value (the search engines) or the full meta tag's content
 * still works. Meta's and Pinterest's domain-verification methods issue the
 * token alone, with no prefix to strip.
 */
const VERIFICATION_PREFIXES: Readonly<Record<keyof SiteVerificationInput, string>> = {
  google: "google-site-verification=",
  bing: "msvalidate.01=",
  yandex: "yandex-verification:",
  facebookDomain: "",
  pinterest: "",
};

function verificationTokens(
  issues: Issues,
  input: SiteVerificationInput | undefined,
): { google?: string; bing?: string; yandex?: string; facebookDomain?: string; pinterest?: string } | undefined {
  if (input === undefined) return undefined;
  const out: { google?: string; bing?: string; yandex?: string; facebookDomain?: string; pinterest?: string } = {};
  for (const engine of ["google", "bing", "yandex", "facebookDomain", "pinterest"] as const) {
    const raw = input[engine];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== "string") {
      issues.add(`verification.${engine} must be text`);
      continue;
    }
    let token = raw.trim();
    const prefix = VERIFICATION_PREFIXES[engine];
    if (token.toLowerCase().startsWith(prefix)) token = token.slice(prefix.length).trim();
    if (token === "") continue;
    if (!VERIFICATION_TOKEN.test(token)) {
      issues.add(`verification.${engine} should be the token alone (the meta tag's content: 8 to 200 letters, digits, - or _), got ${JSON.stringify(raw)}`);
      continue;
    }
    out[engine] = token;
  }
  return Object.keys(out).length > 0 ? Object.freeze(out) : undefined;
}

export function defineSite(input: SiteInput): Site {
  const issues = new Issues("defineSite", "invalid_config");
  let origin = "";
  let host = "";
  if (typeof input.url !== "string" || !isHttpUrl(input.url)) {
    issues.add(
      input.url === undefined || input.url === ""
        ? 'url is missing: a build without NEXT_PUBLIC_APP_URL (CI) should pass url: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000", which isIndexable() already refuses'
        : `url must be an absolute http(s) URL, got ${JSON.stringify(input.url)}`,
    );
  } else {
    const parsed = new URL(input.url);
    if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
      issues.add(`url must be an origin with no path, query or fragment (got "${input.url}"); base paths are not supported`);
    }
    origin = parsed.origin;
    host = parsed.host;
  }
  const name = typeof input.name === "string" ? oneLine(input.name) : "";
  issues.check(name !== "", "name is required");
  issues.check(typeof input.indexable === "boolean", "indexable is required: pass isIndexable({ env, host })");
  const separator = input.titleSeparator ?? " | ";
  issues.check(separator.trim() !== "", 'titleSeparator must contain a visible character, e.g. " | " or " · "');
  const disclaimer = typeof input.disclaimer === "string" ? oneLine(input.disclaimer) : "";
  issues.check(input.disclaimer === undefined || typeof input.disclaimer === "string", "disclaimer must be text");
  const verification = verificationTokens(issues, input.verification);
  issues.throwIfAny();

  const locale = input.locale ?? "en_US";
  const paths = !input.paths ? EMPTY_PATHS : isPathList(input.paths) ? input.paths : definePaths(input.paths);
  const base = { url: origin, host };
  const image = input.image === undefined ? undefined : resolveShareImage(base, input.image, "image");

  const site: Site = {
    url: origin,
    host,
    name,
    indexable: input.indexable,
    ...(input.description ? { description: oneLine(input.description) } : {}),
    locale,
    language: input.language ?? locale.replace("_", "-"),
    titleSeparator: separator,
    ...(image ? { image } : {}),
    ...(input.twitter ? { twitter: normalizeTwitter(input.twitter) } : {}),
    trailingSlash: input.trailingSlash ?? false,
    paths,
    ...(disclaimer ? { disclaimer } : {}),
    ...(verification ? { verification } : {}),
  };

  if (image && image.url.startsWith(`${origin}/`)) {
    const rule = pathRule(paths, image.url);
    if (rule === "private") {
      throw new SeoError("invalid_config", "defineSite", [
        `the default share image ${image.url} is under a private path, so link previewers that obey robots.txt (Twitterbot) cannot fetch it`,
      ]);
    }
  }
  return Object.freeze(site);
}

function normalizeTwitter(twitter: { site?: string; creator?: string }): { site?: string; creator?: string } {
  const handle = (value: string | undefined): string | undefined => {
    if (!value || value.trim() === "") return undefined;
    const trimmed = value.trim();
    return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
  };
  const site = handle(twitter.site);
  const creator = handle(twitter.creator);
  return { ...(site ? { site } : {}), ...(creator ? { creator } : {}) };
}

/**
 * An absolute URL for a path or URL. A path resolves against the site; an
 * absolute URL on another host (a CDN image, a social profile) is kept.
 */
export function absoluteUrl(site: Pick<Site, "url">, pathOrUrl: string): string {
  if (isHttpUrl(pathOrUrl)) return new URL(pathOrUrl).href;
  if (!pathOrUrl.startsWith("/")) {
    throw new SeoError("invalid_input", "absoluteUrl", [`"${pathOrUrl}" is neither an absolute URL nor a path starting with "/"`]);
  }
  return new URL(pathOrUrl, `${site.url}/`).href;
}

const TRACKING_PARAMS = /^(utm_[a-z_]+|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|twclid|ttclid|li_fat_id|mc_cid|mc_eid|_ga|_gl|igshid)$/i;

/**
 * The canonical URL of a page on this site: absolute, on the site's own
 * origin, fragment dropped, campaign parameters (utm_*, gclid, fbclid, …)
 * dropped, trailing slash per `site.trailingSlash`. Throws for another host:
 * a canonical pointing off-site is a decision, never a fallback.
 */
export function pageUrl(site: Pick<Site, "url" | "trailingSlash">, path: string): string {
  if (typeof path !== "string" || path.trim() === "") {
    throw new SeoError("invalid_input", "pageUrl", ["path is required: a canonical is the page itself, never a fallback to the homepage"]);
  }
  const url = new URL(absoluteUrl(site, path));
  if (url.origin !== site.url) {
    throw new SeoError("invalid_input", "pageUrl", [`${url.href} is not on ${site.url}; a page's canonical is on its own site`]);
  }
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
  if (url.pathname !== "/") {
    const last = url.pathname.split("/").pop() ?? "";
    const looksLikeFile = /\.[a-z0-9]{1,8}$/i.test(last);
    if (site.trailingSlash && !url.pathname.endsWith("/") && !looksLikeFile) url.pathname = `${url.pathname}/`;
    if (!site.trailingSlash) url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  }
  return url.href;
}

export function resolveShareImage(site: Pick<Site, "url">, input: ShareImageInput, field: string): ShareImageMeta {
  const descriptor = typeof input === "string" ? { url: input } : input;
  const issues = new Issues("shareImage");
  issues.check(typeof descriptor.url === "string" && descriptor.url !== "", `${field}.url is required`);
  for (const key of ["width", "height"] as const) {
    const value = descriptor[key];
    if (value !== undefined) issues.check(Number.isInteger(value) && value > 0, `${field}.${key} must be a positive integer`);
  }
  issues.throwIfAny();
  return Object.freeze({
    url: absoluteUrl(site, descriptor.url),
    ...(descriptor.width !== undefined ? { width: descriptor.width } : {}),
    ...(descriptor.height !== undefined ? { height: descriptor.height } : {}),
    ...(descriptor.alt ? { alt: oneLine(descriptor.alt) } : {}),
    ...(descriptor.type ? { type: descriptor.type } : {}),
  });
}

/** Directives `robotsHeader` may add to a noindex answer. */
export const EXTRA_ROBOTS_DIRECTIVES = ["noarchive", "nosnippet", "noimageindex", "notranslate"] as const;
export type ExtraRobotsDirective = (typeof EXTRA_ROBOTS_DIRECTIVES)[number];

/**
 * The `X-Robots-Tag` value for a request path, or null to send none. For a
 * proxy/middleware, so crawlers that never parse the page's HTML (and every
 * non-HTML response) still get the answer:
 *
 *   - off production: `noindex, nofollow` on everything;
 *   - a private path: `noindex, nofollow`;
 *   - a noindex path: `noindex` (links on it may still be followed);
 *   - anything else: null.
 *
 * `extra` is appended to every header it sends, e.g. one consumer app's
 * `["noarchive", "nosnippet"]` (`noindex, nofollow, noarchive, nosnippet`).
 */
export function robotsHeader(
  site: Pick<Site, "indexable" | "paths">,
  pathnameOrUrl: string,
  options: { extra?: readonly ExtraRobotsDirective[] } = {},
): string | null {
  const extra = options.extra ?? [];
  const unknown = extra.filter((directive) => !EXTRA_ROBOTS_DIRECTIVES.includes(directive));
  if (unknown.length > 0) {
    throw new SeoError("invalid_config", "robotsHeader", [`extra may only hold ${EXTRA_ROBOTS_DIRECTIVES.join(", ")} (got ${unknown.join(", ")})`]);
  }
  const rule = site.indexable ? pathRule(site.paths, pathnameOrUrl) : "private";
  const base = rule === "private" ? ["noindex", "nofollow"] : rule === "noindex" ? ["noindex"] : null;
  return base ? [...base, ...extra.filter((directive, i) => extra.indexOf(directive) === i)].join(", ") : null;
}
