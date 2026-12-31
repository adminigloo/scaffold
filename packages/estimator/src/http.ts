import { z } from "zod";
import { EstimatorInputError } from "./types.js";
import type { WireErrorCode, WireIssue } from "./wire.js";

/**
 * COPIED FROM @adminigloo/scheduling's http.ts (`isCrossSiteRequest`,
 * `HttpError`, `wireIssues`, `toWireError`, `readJsonBody`, `safeDecode`,
 * `createThrottle`); change both or neither. The error-code table and the
 * estimator's own refusal class are this package's.
 *
 * What both handler factories share: the CSRF check, body parsing, the error
 * vocabulary and its HTTP statuses.
 */

function hostOf(value: string): string | null {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Was this request sent by a browser from ANOTHER site? The CSRF check every
 * unkeyed public POST and every staff POST passes before any work.
 *
 *  1. Sec-Fetch-Site, when present, is the browser's own verdict and cannot
 *     be set by a page: same-origin and none (typed, bookmarked) pass;
 *     cross-site does not, and NEITHER DOES same-site (Tenancy 2b-1 review
 *     SEC-04): that is another origin on the same registrable domain, the
 *     business's www site on a CMS or a taken-over sibling subdomain, and
 *     its requests carry the SameSite=Lax session cookie. The business's own
 *     website embeds the estimator with a key, which needs no check here.
 *     Every current browser sends it.
 *  2. Otherwise (an older browser) the Origin header — or, failing that, the
 *     Referer — must name the same host as the request URL. `Origin: null`
 *     (a sandboxed iframe, a file: page, a data: URL) is cross-site by
 *     definition. X-Forwarded-Host also counts as "this host", for apps
 *     behind a proxy that rewrites Host: a page cannot add that header to a
 *     cross-site request without a CORS preflight, which this handler fails.
 *  3. With neither header, the request is allowed only if it carries no
 *     Sec-Fetch-* header at all — i.e. it is not from a browser (a server, a
 *     test, curl). A browser that sends Sec-Fetch-Mode but no Sec-Fetch-Site
 *     or Origin is not one we can vouch for, so it is refused. A non-browser
 *     caller can of course forge any header; CSRF is about a visitor's
 *     browser being driven by another site, and that browser cannot.
 */
export function isCrossSiteRequest(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null) {
    const verdict = site.trim().toLowerCase();
    // same-site is ANOTHER origin on this domain (a sibling subdomain): refused (review SEC-04).
    return !(verdict === "same-origin" || verdict === "none");
  }
  const origin = req.headers.get("origin");
  if (origin !== null && origin.trim().toLowerCase() === "null") return true;
  const source = origin ?? req.headers.get("referer");
  if (source) {
    const from = hostOf(source);
    if (!from) return true;
    const forwarded = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
    return !(from === hostOf(req.url) || (forwarded !== undefined && forwarded !== "" && from === forwarded));
  }
  for (const name of req.headers.keys()) {
    if (name.toLowerCase().startsWith("sec-fetch-")) return true;
  }
  return false;
}

/** The HTTP status for each wire error code (section 8.3 of the contract), both factories. */
export const WIRE_ERROR_STATUS: Readonly<Record<WireErrorCode, number>> = {
  invalid: 400,
  spam_suspected: 400,
  photo_invalid: 400,
  photo_limit: 400,
  product_unavailable: 400,
  product_not_estimatable: 400,
  invalid_measurement: 400,
  invalid_options: 400,
  invalid_supply_basis: 400,
  invalid_recipe_config: 400,
  invalid_price_range: 400,
  discount_exceeds_subtotal: 400,
  empty_estimate: 400,
  no_customer_email: 400,
  unpriced_lines: 400,
  photo_unavailable: 400,
  takeoff_unavailable: 400,
  item_unavailable: 400,
  option_unavailable: 400,
  option_value_unavailable: 400,
  component_unavailable: 400,
  invalid_estimate_rules: 400,
  not_found: 404,
  unauthorized: 401,
  forbidden: 403,
  origin_not_allowed: 403,
  estimates_closed: 403,
  photos_disabled: 403,
  not_changeable: 409,
  transition_not_allowed: 409,
  quote_expired: 409,
  already_answered: 409,
  sample_already_loaded: 409,
  settings_incomplete: 409,
  quote_changed: 409,
  managed_externally: 409,
  rate_limited: 429,
  internal: 500,
};

/** An error a handler answers as is: code, message, and `issues` for a form. */
export class HttpError extends Error {
  readonly name = "HttpError";
  constructor(
    readonly code: WireErrorCode,
    message: string,
    readonly issues?: WireIssue[],
  ) {
    super(message);
  }
}

export const NOT_FOUND_MESSAGE = "Not found.";
/** 0.7: a past date without `estimator.history`. */
export const HISTORY_FORBIDDEN_MESSAGE =
  "Giving a past date needs the “Enter past records” permission. Leave the date out to record it as today, or ask the owner.";
export const INTERNAL_MESSAGE = "Something went wrong. Please try again.";

/**
 * Zod issues → the wire's `issues`, WITHOUT the input values (a form echoes
 * nothing it was sent back to whoever is listening), with the server's field
 * names mapped to the wire's (`customerName` → `name`, say).
 */
export function wireIssues(error: z.ZodError, rename: Readonly<Record<string, string>> = {}): WireIssue[] {
  return error.issues.map((issue) => {
    const path = issue.path
      .filter((part): part is string | number => typeof part !== "symbol")
      .map((part, index) => (index === 0 && typeof part === "string" && rename[part] ? rename[part] : part));
    return { path, message: issue.message, ...(typeof issue.code === "string" ? { code: issue.code } : {}) };
  });
}

/** The parts of a wire error a handler answers with. */
export interface WireError {
  status: number;
  code: WireErrorCode;
  message: string;
  issues?: WireIssue[];
  /** True for an error the handler did not expect: reported to `onError`, its text never sent. */
  unexpected: boolean;
}

/** Any thrown value → the wire error, never echoing an unknown error's own text. */
export function toWireError(error: unknown, rename: Readonly<Record<string, string>> = {}): WireError {
  if (error instanceof HttpError) {
    return {
      status: WIRE_ERROR_STATUS[error.code],
      code: error.code,
      message: error.message,
      ...(error.issues ? { issues: error.issues } : {}),
      unexpected: error.code === "internal",
    };
  }
  if (error instanceof EstimatorInputError) {
    const code = error.code as WireErrorCode;
    const status = WIRE_ERROR_STATUS[code];
    if (status !== undefined) return { status, code, message: error.message, unexpected: false };
  }
  if (error instanceof z.ZodError) {
    return {
      status: 400,
      code: "invalid",
      message: "Some details need another look.",
      issues: wireIssues(error, rename),
      unexpected: false,
    };
  }
  return { status: 500, code: "internal", message: INTERNAL_MESSAGE, unexpected: true };
}

/** Body limits: a JSON body of at most 20 000 characters; a photo route takes 900 000. */
export const MAX_BODY_CHARS = 20_000;
export const MAX_PHOTO_BODY_CHARS = 900_000;
/**
 * The bytes a photo body may arrive as: its base64 is one byte a character,
 * and the fields around it (the media type, a product id) are short, so the
 * characters plus 16 KiB. Any other body may be up to 3 bytes a character
 * (UTF-8's most for one UTF-16 character), so nothing that fitted before is
 * refused now.
 */
export const MAX_PHOTO_BODY_BYTES = MAX_PHOTO_BODY_CHARS + 16 * 1024;
const UTF8_BYTES_PER_CHAR = 3;

const TOO_LARGE = "Request body is too large.";

/**
 * COPIED FROM @adminigloo/storage's body.ts (`readBodyCapped`, review G10);
 * change all or none.
 *
 * The body's bytes, or `tooLarge()` thrown the moment more than `cap` have
 * arrived (Tenancy 2b-1 review SEC-01). WHY COUNT THE BYTES AS THEY STREAM:
 * `Content-Length` is a promise the client makes, and a chunked request
 * makes none. A platform with a body cap (Vercel's 4.5 MB) stops a big body
 * before the code runs; a self-hosted Node server (`next start`, a host's
 * own) has no cap at all, so `await req.text()` on a 2 GB chunked body
 * holds 2 GB in memory before anything can say no, and the public photo
 * route needs no sign-in. So a declared length over the cap is refused
 * before a byte is read, the rest is counted as it streams, and the stream
 * is cancelled at the cap.
 */
export async function readBodyCapped(req: Request, cap: number, tooLarge: () => Error): Promise<Uint8Array> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\s*\d+\s*$/.test(declared) && Number(declared) > cap) throw tooLarge();
  const body = req.body;
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > cap) {
        // Stop pulling: the rest of the body is never read into memory.
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* already released by cancel */
    }
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/**
 * A JSON object body, tolerant of `text/plain` (sendBeacon). Missing → {}.
 * At most `maxChars` characters, read through `readBodyCapped` at `maxBytes`
 * (review SEC-01), so an oversized body is refused without being held in
 * memory first.
 */
export async function readJsonBody(
  req: Request,
  maxChars = MAX_BODY_CHARS,
  maxBytes = maxChars * UTF8_BYTES_PER_CHAR,
): Promise<Record<string, unknown>> {
  const text = new TextDecoder().decode(await readBodyCapped(req, maxBytes, () => new HttpError("invalid", TOO_LARGE)));
  if (text.length > maxChars) throw new HttpError("invalid", TOO_LARGE);
  if (text.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError("invalid", "Expected a JSON body.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError("invalid", "Expected a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

/** Run `work` at most once per `intervalMs` per key, in this process. Errors are swallowed. */
export function createThrottle(intervalMs: number) {
  const last = new Map<string, number>();
  return async (key: string, nowMs: number, work: () => Promise<unknown>): Promise<boolean> => {
    const previous = last.get(key);
    if (previous !== undefined && nowMs - previous < intervalMs && nowMs >= previous) return false;
    last.set(key, nowMs);
    if (last.size > 1000) {
      // Bounded: tenants come from requests, and an unbounded map is a slow leak.
      for (const stale of [...last.keys()].slice(0, 500)) last.delete(stale);
    }
    try {
      await work();
    } catch {
      /* a failed sweep must not fail the request that triggered it; the next one retries */
    }
    return true;
  };
}
