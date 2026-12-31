// @ts-check
//
// THE ONLY WAY THE DOCTOR TOUCHES THE NETWORK. GET only, one request at a
// time, a timeout on each, a hard cap on the total, and redirects followed by
// hand so every hop's status code is seen (a 307 that `fetch` follows silently
// is exactly the bug step 3.1 exists for).

export const USER_AGENT = "adminigloo-seo-doctor/1.0 (one-off site check; GET only)";
/** Step 3.14: a public page fetched as Googlebot, with no cookies (the doctor sends none, ever), must answer directly. */
export const GOOGLEBOT_USER_AGENT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
export const MAX_REDIRECTS = 5;
const MAX_BODY_CHARS = 3_000_000;

/**
 * @typedef {(input: string, init: { method: "GET", redirect: "manual", headers: Record<string, string>, signal?: AbortSignal }) => Promise<Response>} FetchLike
 *
 * @typedef {object} Fetched
 * @property {string} url        the address asked for
 * @property {number} status
 * @property {Record<string, string>} headers  lower-cased names
 * @property {string} body       "" for a redirect
 *
 * @typedef {Fetched & { finalUrl: string, chain: { url: string, status: number, location: string | null }[] }} FetchedFollowed
 *
 * @typedef {object} Fetcher
 * @property {(url: string) => Promise<Fetched>} getOnce   one GET, redirects not followed
 * @property {(url: string, userAgent: string) => Promise<Fetched>} getOnceAs  one GET as a given User-Agent (step 3.14's Googlebot check), redirects not followed
 * @property {(url: string) => Promise<FetchedFollowed>} get  redirects followed, up to MAX_REDIRECTS
 * @property {() => number} count  requests made so far
 */

/**
 * @param {{ fetchImpl?: FetchLike, timeoutMs?: number, maxRequests?: number }} [options]
 * @returns {Fetcher}
 */
export function createFetcher(options = {}) {
  const fetchImpl = options.fetchImpl ?? /** @type {FetchLike} */ (globalThis.fetch);
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxRequests = options.maxRequests ?? 30;
  let count = 0;

  /**
   * One GET, redirects not followed. No Cookie header is ever sent — the
   * doctor holds no session — so this already is "no cookies" for whatever
   * User-Agent it carries.
   * @param {string} url
   * @param {string} userAgent
   */
  async function request(url, userAgent) {
    if (count >= maxRequests) throw new Error(`stopped: the doctor's limit of ${maxRequests} requests was reached`);
    count += 1;
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      headers: {
        "user-agent": userAgent,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    /** @type {Record<string, string>} */
    const headers = {};
    response.headers.forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    let body = "";
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
    } else {
      body = (await response.text()).slice(0, MAX_BODY_CHARS);
    }
    return { url, status: response.status, headers, body };
  }

  /** @param {string} url */
  const getOnce = (url) => request(url, USER_AGENT);
  /** @param {string} url @param {string} userAgent */
  const getOnceAs = (url, userAgent) => request(url, userAgent);

  /** @param {string} url */
  async function get(url) {
    /** @type {FetchedFollowed["chain"]} */
    const chain = [];
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const fetched = await getOnce(current);
      const location = fetched.headers["location"] ?? null;
      chain.push({ url: current, status: fetched.status, location });
      if (fetched.status >= 300 && fetched.status < 400 && location) {
        current = new URL(location, current).toString();
        continue;
      }
      return { ...fetched, url, finalUrl: current, chain };
    }
    const error = new Error(`more than ${MAX_REDIRECTS} redirects starting at ${url}`);
    // So a caller can tell a real redirect loop from one caused by a Clerk
    // development-key handshake (step 0.2): the doctor sends no cookies, ever.
    /** @type {{ chain?: typeof chain }} */ (error).chain = chain;
    throw error;
  }

  return { getOnce, getOnceAs, get, count: () => count };
}

/**
 * A network error as one short sentence.
 * @param {unknown} error
 */
export function describeError(error) {
  if (!(error instanceof Error)) return String(error);
  const cause = /** @type {{ cause?: { code?: string, message?: string } }} */ (error).cause;
  if (error.name === "TimeoutError" || error.name === "AbortError") return "no answer before the timeout";
  if (cause?.code) return `${cause.code}${cause.message ? ` (${cause.message})` : ""}`;
  return error.message;
}
