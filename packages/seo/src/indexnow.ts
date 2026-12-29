import { Issues, SeoError } from "./errors.js";
import { pathRule } from "./paths.js";
import { pageUrl, type Site } from "./site.js";

/**
 * IndexNow: tell Bing, Yandex, Seznam, Naver and the other participating
 * engines the moment a page is published or changed, instead of waiting for
 * a crawl. (Google does not take part; its sitemap still matters.)
 *
 * Three pieces:
 *   1. The key file. The engines fetch `https://{host}/{key}.txt` and expect
 *      the key as its whole body. `indexNowKeyFile(key)` gives the path and
 *      body; serve it from a route or your proxy.
 *   2. `submitUrls(site, urls, { key })` after a publish. Production only:
 *      off production it sends nothing. Batches of up to 10,000 URLs (the
 *      protocol's limit), one POST each, with an injectable `fetch`.
 *   3. `submitSitemapUrls(site, { key })`, BY HAND, after a launch or a
 *      batch of pages that went live without a save of their own: reads the
 *      site's own live sitemap and resends everything it lists, once.
 *      `indexNowSubmitAllHandler` is the same, wrapped so a server action or
 *      route handler behind an admin button never has to catch a thrown
 *      `SeoError` itself.
 *
 * The site's path list decides what may be announced, as it decides the
 * sitemap: a URL under a `private` path is a programming error (it throws),
 * and one under a `noindex` path is left out and reported in `excluded`.
 */

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
export const INDEXNOW_MAX_BATCH = 10_000;

const KEY = /^[A-Za-z0-9-]{8,128}$/;

export function isIndexNowKey(key: unknown): key is string {
  return typeof key === "string" && KEY.test(key);
}

/** The key file: serve `body` as text/plain at `path`. */
export function indexNowKeyFile(key: string): { path: string; body: string; contentType: "text/plain; charset=utf-8" } {
  if (!isIndexNowKey(key)) {
    throw new SeoError("invalid_config", "indexNowKeyFile", ["the key must be 8 to 128 letters, digits or dashes (INDEXNOW_KEY)"]);
  }
  return { path: `/${key}.txt`, body: key, contentType: "text/plain; charset=utf-8" };
}

export interface SubmitUrlsOptions {
  key: string;
  /**
   * Where the key file is, when not at `/{key}.txt`: a path, or a URL on the
   * site's own origin. Its folder bounds which URLs may be submitted (a key at
   * /catalog/key.txt covers /catalog/… only), and that is checked here rather
   * than left to the engine's 422.
   */
  keyLocation?: string;
  /** Default https://api.indexnow.org/indexnow (shared by every participating engine). */
  endpoint?: string;
  /** Default 10,000, the protocol's maximum. */
  batchSize?: number;
  /** Per request. Default 10 seconds. */
  timeoutMs?: number;
  /** Default globalThis.fetch. Inject one for tests or a proxy. */
  fetch?: typeof fetch;
}

export interface IndexNowBatch {
  count: number;
  /** HTTP status, or null when the request never got an answer. */
  status: number | null;
  ok: boolean;
  error?: string;
}

export interface IndexNowResult {
  /** Every batch was accepted (200, or 202 while the key is being checked). */
  ok: boolean;
  /** URLs in accepted batches. */
  submitted: number;
  /** Why nothing was sent, when nothing was. */
  skipped?: "not-indexable" | "no-urls";
  /** URLs left out because the path list marks them noindex (absolute, de-duplicated). */
  excluded?: string[];
  batches: IndexNowBatch[];
}

const STATUS_MEANING: Record<number, string> = {
  400: "bad request: the payload was not understood",
  403: "forbidden: the key file does not hold this key",
  422: "unprocessable: a URL is not on this host, or the key does not match it",
  429: "too many requests: submitting too often",
};

/**
 * Submit changed URLs. Never throws for an engine's answer (each batch
 * reports its status); throws `SeoError` for a bad key, a key file off the
 * site, or a URL that is not on this site, outside the key file's folder or
 * under a private path, which are programming errors. A URL under a noindex
 * path is left out and listed in `excluded`.
 */
export async function submitUrls(site: Site, urls: readonly string[], options: SubmitUrlsOptions): Promise<IndexNowResult> {
  const issues = new Issues("submitUrls", "invalid_config");
  issues.check(isIndexNowKey(options.key), "key must be 8 to 128 letters, digits or dashes (INDEXNOW_KEY)");
  const batchSize = options.batchSize ?? INDEXNOW_MAX_BATCH;
  issues.check(Number.isInteger(batchSize) && batchSize >= 1 && batchSize <= INDEXNOW_MAX_BATCH, `batchSize must be 1 to ${INDEXNOW_MAX_BATCH}`);
  let keyLocation: string | undefined;
  let keyFolder = `${site.url}/`;
  if (options.keyLocation) {
    let resolved: URL | null = null;
    try {
      resolved = new URL(options.keyLocation, `${site.url}/`);
    } catch {
      issues.add(`keyLocation "${options.keyLocation}" is not a path or URL`);
    }
    if (resolved && resolved.origin !== site.url) issues.add(`keyLocation ${resolved.href} is not on ${site.url}: the engines only accept a key file on the host they are told about`);
    else if (resolved) {
      keyLocation = resolved.href;
      keyFolder = `${resolved.origin}${resolved.pathname.slice(0, resolved.pathname.lastIndexOf("/") + 1)}`;
    }
  }
  issues.throwIfAny();

  if (!site.indexable) return { ok: true, submitted: 0, skipped: "not-indexable", batches: [] };

  const seen = new Set<string>();
  const excluded = new Set<string>();
  const bad: string[] = [];
  for (const raw of urls) {
    let url: string;
    try {
      url = pageUrl(site, raw);
    } catch {
      bad.push(`${raw} is not a page on ${site.url}`);
      continue;
    }
    const rule = pathRule(site.paths, url);
    if (rule === "private") bad.push(`${url} is under a private path in the site's path list; it must never be announced`);
    else if (!url.startsWith(keyFolder)) bad.push(`${url} is outside ${keyFolder}, the folder the key file at ${keyLocation} covers`);
    else if (rule === "noindex") excluded.add(url);
    else seen.add(url);
  }
  if (bad.length > 0) {
    throw new SeoError("invalid_input", "submitUrls", bad.slice(0, 5));
  }
  const unique = [...seen];
  const leftOut = excluded.size > 0 ? { excluded: [...excluded] } : {};
  if (unique.length === 0) return { ok: true, submitted: 0, skipped: "no-urls", ...leftOut, batches: [] };

  const doFetch = options.fetch ?? globalThis.fetch;
  const endpoint = options.endpoint ?? INDEXNOW_ENDPOINT;
  const batches: IndexNowBatch[] = [];
  for (let start = 0; start < unique.length; start += batchSize) {
    const urlList = unique.slice(start, start + batchSize);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
    try {
      const response = await doFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ host: site.host, key: options.key, ...(keyLocation ? { keyLocation } : {}), urlList }),
        signal: controller.signal,
      });
      const ok = response.status === 200 || response.status === 202;
      batches.push({
        count: urlList.length,
        status: response.status,
        ok,
        ...(ok ? {} : { error: STATUS_MEANING[response.status] ?? `unexpected status ${response.status}` }),
      });
    } catch (error) {
      batches.push({
        count: urlList.length,
        status: null,
        ok: false,
        error: controller.signal.aborted ? "timed out" : `request failed: ${(error as Error).message}`,
      });
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    ok: batches.every((batch) => batch.ok),
    submitted: batches.filter((batch) => batch.ok).reduce((sum, batch) => sum + batch.count, 0),
    ...leftOut,
    batches,
  };
}

// ---------------------------------------------------------------------------
// submitSitemapUrls: resend everything the live sitemap lists, once.
// ---------------------------------------------------------------------------

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Every `<loc>` URL in a sitemap (or a sitemap index) body, entities decoded, duplicates dropped, in document order. */
export function extractSitemapLocs(xml: string): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    const url = match[1]!.replace(/&(amp|lt|gt|quot|apos);/g, (_entity, name: string) => XML_ENTITIES[name]!);
    if (!seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }
  return urls;
}

export interface SubmitSitemapOptions extends SubmitUrlsOptions {
  /** Where the sitemap is: a path, or an absolute URL on the site's own host. Default "/sitemap.xml". */
  sitemapUrl?: string;
  /** Fetch the sitemap (and report its URL count) without checking the key file or calling the IndexNow endpoint. */
  dryRun?: boolean;
}

export interface SubmitSitemapResult extends IndexNowResult {
  /** `<loc>` URLs the sitemap listed, before any were excluded (noindex) or refused (another host, a private path). */
  sitemapUrlCount: number;
  dryRun: boolean;
}

/**
 * Reads the site's OWN live sitemap and submits every URL it lists, once —
 * the manual "resend everything" a launch, or a batch of pages that went
 * live without a save of their own, needs. A routine publish should
 * announce just its own URL with `submitUrls`, not re-run this.
 *
 * Before sending anything for real, fetches the key file and checks it
 * answers with the key itself (an earlier app's `scripts/indexnow-submit.mjs`): a
 * key file not yet deployed gets every participating engine refusing the
 * submission with 403, which this turns into one clear error ("deploy the
 * key file, then run this again") instead.
 *
 * Host-locked like `submitUrls`: the sitemap and the key file must both be
 * on the site's own origin, or this throws rather than fetching elsewhere.
 */
export async function submitSitemapUrls(site: Site, options: SubmitSitemapOptions): Promise<SubmitSitemapResult> {
  const issues = new Issues("submitSitemapUrls", "invalid_config");
  issues.check(isIndexNowKey(options.key), "key must be 8 to 128 letters, digits or dashes (INDEXNOW_KEY)");
  let sitemapUrl: URL | undefined;
  try {
    sitemapUrl = new URL(options.sitemapUrl ?? "/sitemap.xml", `${site.url}/`);
  } catch {
    issues.add(`sitemapUrl "${options.sitemapUrl}" is not a path or URL`);
  }
  if (sitemapUrl && sitemapUrl.origin !== site.url) issues.add(`sitemapUrl ${sitemapUrl.href} is not on ${site.url}: this reads the site's own sitemap only`);
  issues.throwIfAny();

  const dryRun = options.dryRun ?? false;
  if (!site.indexable) return { ok: true, submitted: 0, skipped: "not-indexable", sitemapUrlCount: 0, dryRun, batches: [] };

  const doFetch = options.fetch ?? globalThis.fetch;
  const sitemapResponse = await doFetch(sitemapUrl!.href);
  if (!sitemapResponse.ok) throw new SeoError("invalid_config", "submitSitemapUrls", [`GET ${sitemapUrl!.href} answered ${sitemapResponse.status}`]);
  const urls = extractSitemapLocs(await sitemapResponse.text());
  if (urls.length === 0) throw new SeoError("invalid_config", "submitSitemapUrls", [`${sitemapUrl!.href} lists no URLs`]);

  if (dryRun) return { ok: true, submitted: 0, sitemapUrlCount: urls.length, dryRun: true, batches: [] };

  const keyLocation = options.keyLocation ?? `/${options.key}.txt`;
  let keyUrl: URL;
  try {
    keyUrl = new URL(keyLocation, `${site.url}/`);
  } catch {
    throw new SeoError("invalid_config", "submitSitemapUrls", [`keyLocation "${keyLocation}" is not a path or URL`]);
  }
  if (keyUrl.origin !== site.url) throw new SeoError("invalid_config", "submitSitemapUrls", [`keyLocation ${keyUrl.href} is not on ${site.url}`]);
  const keyResponse = await doFetch(keyUrl.href);
  const keyBody = keyResponse.ok ? (await keyResponse.text()).trim() : "";
  if (!keyResponse.ok || keyBody !== options.key) {
    throw new SeoError("invalid_config", "submitSitemapUrls", [`${keyUrl.href} is not live yet (or doesn't hold the key exactly): deploy the key file, then run this again`]);
  }

  const result = await submitUrls(site, urls, options);
  return { ...result, sitemapUrlCount: urls.length, dryRun: false };
}

export interface IndexNowAdminResult {
  ok: boolean;
  /** A line for the admin button's own result/toast; never a stack trace. */
  message: string;
  submitted: number;
  dryRun: boolean;
}

/**
 * The body of an admin "Send every sitemap page to IndexNow" button
 * (one consumer app's `app/admin/site` `IndexNowCard`): wraps `submitSitemapUrls`
 * so a server action or route handler always gets back a plain, serializable
 * result — never a thrown `SeoError` it would have to catch itself.
 */
export async function indexNowSubmitAllHandler(site: Site, options: SubmitSitemapOptions): Promise<IndexNowAdminResult> {
  const dryRun = options.dryRun ?? false;
  try {
    const result = await submitSitemapUrls(site, options);
    if (result.skipped === "not-indexable") return { ok: true, message: "This deployment is not indexable; nothing was sent.", submitted: 0, dryRun };
    if (result.dryRun) return { ok: true, message: `${result.sitemapUrlCount} URL(s) in the sitemap. Dry run: nothing sent.`, submitted: 0, dryRun: true };
    if (!result.ok) {
      const failed = result.batches
        .filter((batch) => !batch.ok)
        .map((batch) => batch.error)
        .join("; ");
      return { ok: false, message: `IndexNow refused part of the submission: ${failed}`, submitted: result.submitted, dryRun: false };
    }
    return { ok: true, message: `Sent ${result.submitted} URL(s) to IndexNow.`, submitted: result.submitted, dryRun: false };
  } catch (error) {
    const message = error instanceof SeoError ? error.message : `IndexNow submission failed: ${error instanceof Error ? error.message : String(error)}`;
    return { ok: false, message, submitted: 0, dryRun };
  }
}
