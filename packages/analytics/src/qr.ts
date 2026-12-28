/**
 * A short link for a printed QR code: `/q/<slug>` always redirects somewhere
 * on THIS site, tagged so the scan counts as `offline` in analytics with the
 * slug as `utm_content`. Pure — no IO, no framework import — so it is the
 * same function a route handler, a test and a script that prints the codes
 * all call.
 *
 * The slug is checked against a strict pattern BEFORE `resolve` ever sees it,
 * and the path `resolve` returns is checked again before it is used: neither
 * is trusted to keep the redirect on this site by itself. A slug (or a
 * resolved path) that fails either check gets `fallbackPath`, tagged the same
 * way, with no `utm_content` — there is nothing honest to put in it.
 *
 * ```ts
 * // src/lib/qr.ts
 * import { createQrShortLink } from "@adminigloo/analytics/qr";
 * export const qrShortLinkTarget = createQrShortLink({
 *   resolve: (slug) => (isKnownProductSlug(slug) ? `/products/${slug}` : null),
 *   fallbackPath: "/",
 * });
 *
 * // app/q/[slug]/route.ts
 * import { NextResponse } from "next/server";
 * import { qrShortLinkTarget } from "@/lib/qr";
 * export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
 *   const { slug } = await params;
 *   // 307, not 308: a browser remembers a permanent redirect, and a printed code must follow a change to resolve().
 *   return NextResponse.redirect(new URL(qrShortLinkTarget(slug), request.url), 307);
 * }
 * ```
 */

/** Lower-case letters and digits in hyphen-separated words: "delicate-arch". */
const DEFAULT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DEFAULT_SLUG_MAX = 100;

const QR_TAGS = { utm_source: "qr", utm_medium: "physical" } as const;

/** Stands in for this site's own origin when a path is resolved to check where it lands. */
const PROBE_ORIGIN = "https://same-site.invalid";

/**
 * True when `path` can only ever point at THIS site: starts with exactly one
 * `/` (never `//…`, a protocol-relative URL), carries no backslash (a
 * browser folds one into a forward slash), no control character and no `..`
 * segment, and still lands on the same origin when resolved the way the
 * `/q/<slug>` route resolves it (`new URL(path, request.url)`). A query or
 * hash after the path is fine and is not inspected.
 *
 * Control characters matter because the URL parser, in Node and in every
 * browser, deletes a tab, line feed or carriage return before it reads the
 * address at all: `"/\t/evil.com"` reads here as a path but resolves to
 * `https://evil.com/`. A path that came from a database, a CMS field or a
 * spreadsheet can carry one without anyone typing it.
 */
export function isSameSitePath(path: string): boolean {
  if (typeof path !== "string" || path.length === 0) return false;
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  if (path.includes("\\")) return false;
  // Every C0 control character and DEL: the parser strips some, and none belongs in a path.
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  const bare = path.split(/[?#]/, 1)[0] ?? path;
  if (bare.split("/").some((segment) => segment === "..")) return false;
  // The last word goes to the same parser the redirect uses, so a trick
  // nothing above names still can't leave the site.
  try {
    return new URL(path, `${PROBE_ORIGIN}/q/probe`).origin === PROBE_ORIGIN;
  } catch {
    return false;
  }
}

export interface CreateQrShortLinkOptions {
  /**
   * Turns a normalized slug (lower-cased, already checked against
   * `slugPattern`) into the site path it should land on — `"/products/delicate-arch"`,
   * for one — or null/undefined when nothing matches. Return a bare path: a
   * query string on it is kept, but a host or scheme on it is never trusted
   * (see `isSameSitePath`) and sends the scan to `fallbackPath` instead.
   */
  resolve: (slug: string) => string | null | undefined;
  /** What a raw slug must fully match before `resolve` is even tried. Default: lower-case letters and digits in hyphen-separated words. */
  slugPattern?: RegExp;
  /** Longest a raw slug may be before it is refused outright. Default 100. */
  slugMax?: number;
  /** Where a slug that doesn't resolve goes. Must itself be a same-site path (throws otherwise). Default `"/"`. */
  fallbackPath?: string;
}

/**
 * Builds the function a `/q/<slug>` route calls with the raw slug from the
 * URL. Always returns a same-site path with the `qr`/`physical` tags on it —
 * never throws on a hostile slug, never redirects off this site.
 */
export function createQrShortLink(options: CreateQrShortLinkOptions): (rawSlug: string) => string {
  const slugPattern = options.slugPattern ?? DEFAULT_SLUG_PATTERN;
  const slugMax = options.slugMax ?? DEFAULT_SLUG_MAX;
  const fallbackPath = options.fallbackPath ?? "/";
  if (!isSameSitePath(fallbackPath)) {
    throw new Error(`createQrShortLink: fallbackPath must be a same-site path (got ${JSON.stringify(fallbackPath)})`);
  }

  return function qrShortLinkTarget(rawSlug: string): string {
    const slug = typeof rawSlug === "string" ? rawSlug.trim().toLowerCase() : "";
    if (slug.length > 0 && slug.length <= slugMax && slugPattern.test(slug)) {
      const target = options.resolve(slug);
      if (typeof target === "string" && isSameSitePath(target)) {
        const [path, query = ""] = target.split("?", 2);
        const params = new URLSearchParams(query);
        params.set("utm_source", QR_TAGS.utm_source);
        params.set("utm_medium", QR_TAGS.utm_medium);
        params.set("utm_content", slug);
        return `${path}?${params.toString()}`;
      }
    }
    return `${fallbackPath}?${new URLSearchParams(QR_TAGS).toString()}`;
  };
}
