import { z } from "zod";
import { HttpRefusal, isCrossSiteRequest, readJson } from "./admin-handlers.js";
import { createReview, REVIEW_BODY_MAX, REVIEW_NAME_MAX, REVIEW_REF_MAX, REVIEW_TITLE_MAX, type ReviewsDb } from "./reviews.js";
import { defineReviewsTables, type ReviewsTables } from "./schema.js";

/**
 * THE PUBLIC SUBMISSION HANDLER (reviews 0.2) — the other half of "usable out
 * of the box": `./admin-handlers.ts` lets staff moderate a review; this lets
 * a visitor LEAVE one. Mounted by the app at any base path:
 *
 *   // app/api/reviews/[...path]/route.ts
 *   const { handle } = createReviewsPublicHandlers({ db, tenantId: "primary" });
 *   export { handle as POST };
 *
 * ONE ROUTE, `POST {mount}/v1/submit`. In order:
 *
 *   1. A cross-site POST is refused before any work (same check
 *      `./admin-handlers.ts` uses — copy it there or here, never drift).
 *   2. zod: rating a whole number 1-5, a body with real words (1-4,000
 *      characters, the same cap `createReview` itself enforces — see
 *      `./reviews.ts`), a display name (1-80 characters), an optional title.
 *   3. The honeypot (`website`): a filled one gets the EXACT SAME SUCCESS
 *      ANSWER as a real submission, with NO database write at all — not
 *      even a rate-limit check. A script probing the form learns nothing
 *      that tells it apart from a real one.
 *   4. The rate limit, IF WIRED (`rateLimit`) — OPTIONAL and a no-op when
 *      omitted. LEAVE IT UNSET ONLY ON PURPOSE: an anonymous form with
 *      nothing here can be used to flood the moderation queue with
 *      unlimited rows. Wire a real one (Upstash, Vercel KV, even an
 *      in-memory counter for a low-traffic site) before this goes live.
 *   5. A submitted `orderId` is used ONLY IF `verifyOrder` says it is real —
 *      see that option's own comment. Omit `verifyOrder` and every `orderId`
 *      a visitor sends is dropped; nothing here ever trusts one unchecked.
 *   6. `createReview` — which ALWAYS lands the row `pending` (see
 *      `./reviews.ts`; there is no path in this handler, or in the store it
 *      calls, that can mark a new review approved). A store failure is
 *      logged by its name and Postgres SQLSTATE and the business id ONLY —
 *      never the rating, title, body or name someone wrote.
 *
 * The answer is `{ ok: true }` for BOTH an accepted review and a
 * honeypotted one — byte-for-byte the same response, so nothing about the
 * trap is observable from outside.
 */

export const REVIEW_SUBMIT_HONEYPOT_FIELD = "website";

export const reviewSubmitSchema = z.object({
  rating: z.number().int().min(1, "Choose a rating from 1 to 5 stars.").max(5, "Choose a rating from 1 to 5 stars."),
  title: z.string().trim().max(REVIEW_TITLE_MAX).optional(),
  body: z.string().trim().min(1, "Write a few words about your experience.").max(REVIEW_BODY_MAX, "That review is too long."),
  reviewerName: z.string().trim().min(1, "Enter your name.").max(REVIEW_NAME_MAX, "That name is too long."),
  orderId: z.string().trim().max(REVIEW_REF_MAX).optional(),
  /** The honeypot. A person never sees or fills this field — see `./ui.tsx`'s `ReviewForm`. */
  [REVIEW_SUBMIT_HONEYPOT_FIELD]: z.string().max(500).optional(),
});
export type ReviewSubmitInput = z.infer<typeof reviewSubmitSchema>;

export type ReviewSubmitCode = "invalid" | "rate_limited" | "failed" | "not_found" | "cross_site";

/** What `submit`, and the HTTP handler built on it, answer — ONE shape for every outcome. */
export type ReviewSubmitResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: ReviewSubmitCode; readonly error: string; readonly retryAfterSeconds?: number };

export interface ReviewRateLimitInfo {
  readonly tenantId: string;
  /** Best-effort; resolved from the request's own forwarding headers (see `ipOf`). */
  readonly ip: string | null;
}

export interface ReviewRateLimitDecision {
  readonly ok: boolean;
  /** Seconds until the visitor may retry; sent back as `retryAfterSeconds` and the `Retry-After` header. */
  readonly retryAfterSeconds?: number;
  /** The sentence the visitor reads. Default: a generic "too many" message. */
  readonly message?: string;
}

/** Logged by name and Postgres SQLSTATE (if any) and the BUSINESS id only — never anything a reviewer wrote. */
export interface ReviewSubmitErrorInfo {
  readonly step: "store";
  readonly name: string;
  readonly code: string | null;
  readonly tenantId: string;
}

export interface CreateReviewsPublicHandlersOptions {
  readonly db: ReviewsDb;
  readonly tables?: ReviewsTables;
  /** A fixed business (one business). Pass this or `resolveTenant`. */
  readonly tenantId?: string;
  readonly resolveTenant?: (req: Request) => string | null | Promise<string | null>;
  /**
   * Throttles submissions, keyed however the host likes (usually by IP).
   * OPTIONAL and a no-op when omitted — LEAVE IT UNSET ONLY ON PURPOSE. The
   * kit ships no rate-limit package of its own; an anonymous form with
   * nothing here can be used to flood the moderation queue. Wire a real one
   * before this goes live.
   */
  readonly rateLimit?: (info: ReviewRateLimitInfo) => Promise<ReviewRateLimitDecision> | ReviewRateLimitDecision;
  /**
   * Does `orderId` really belong to this reviewer, for this business? Asked
   * ONLY when a submission sends one. `true` keeps it on the row (so the
   * review earns "Verified buyer" — `Boolean(orderId)`, computed, see
   * `./reviews.ts`); anything else (`false`, or a throw) DROPS it — the
   * review is still accepted, just without the link. OMITTED: every
   * `orderId` a visitor sends is dropped, always — this package never
   * trusts an unverified order id from the client. There is no default
   * verifier, because what "really belongs to this reviewer" means depends
   * on the host's own order/session model (`@adminigloo/commerce`, a cookie, a
   * signed-in account, …).
   */
  readonly verifyOrder?: (input: { readonly orderId: string; readonly tenantId: string }, req: Request) => boolean | Promise<boolean>;
  readonly onError?: (info: ReviewSubmitErrorInfo) => void;
}

export interface ReviewsPublicHandlers {
  handle: (req: Request) => Promise<Response>;
}

const NOT_HERE = "That isn't here.";
const CROSS_SITE_MESSAGE = "This request came from another site, so it was refused.";
const GENERIC_FAILURE = "We couldn't send that review just now. Please try again in a moment.";
const DEFAULT_RATE_LIMITED_MESSAGE = "Too many reviews just now. Please try again in a few minutes.";
const GENERIC_INVALID_MESSAGE = "That review couldn't be sent. Please check what you wrote and try again.";

function json(body: ReviewSubmitResult, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "cache-control": "no-store", "content-type": "application/json; charset=utf-8", ...headers } });
}

/** The first zod issue's own message, when it has one — matches a single field a person can go fix. */
function invalidMessage(error: z.ZodError): string {
  return error.issues[0]?.message || GENERIC_INVALID_MESSAGE;
}

/** The SAME "did the caller name a fact a database error might repeat" guard `@adminigloo/signups` uses. */
const SQLSTATE = /^[0-9A-Z]{5}$/;
function sqlStateOf(error: unknown): string | null {
  for (const candidate of [error, error instanceof Error ? error.cause : undefined]) {
    const code = (candidate as { readonly code?: unknown } | null | undefined)?.code;
    if (typeof code === "string" && SQLSTATE.test(code)) return code;
  }
  return null;
}

/** The caller's IP as the NEAREST proxy saw it (the last `x-forwarded-for` entry — `@adminigloo/feedback`'s rule: the first entry is whatever the caller chose to send). */
function ipOf(req: Request): string | null {
  const forwarded = (req.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return forwarded.at(-1) ?? req.headers.get("x-real-ip") ?? null;
}

export function createReviewsPublicHandlers(options: CreateReviewsPublicHandlersOptions): ReviewsPublicHandlers {
  if (!options.tenantId && !options.resolveTenant) throw new Error("createReviewsPublicHandlers needs `tenantId` (one business) or `resolveTenant` (one per company).");
  const tables = options.tables ?? defineReviewsTables();

  function report(error: unknown, tenantId: string): void {
    try {
      options.onError?.({ step: "store", name: error instanceof Error ? error.name : typeof error, code: sqlStateOf(error), tenantId });
    } catch {
      /* a broken reporter must never turn an answer into a crash */
    }
  }

  /**
   * The core, independent of HTTP: validate, honeypot, rate limit, verify
   * any order link, store as pending. `handle` below is this wrapped in
   * Request parsing and the cross-site check.
   */
  async function submit(raw: unknown, tenantId: string, req: Request): Promise<ReviewSubmitResult> {
    const parsed = reviewSubmitSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, code: "invalid", error: invalidMessage(parsed.error) };
    const { rating, title, body, reviewerName, orderId, [REVIEW_SUBMIT_HONEYPOT_FIELD]: trap } = parsed.data;

    // The honeypot. A person never sees or fills this field; anything in it
    // is a script. Same success, nothing read, written or rate-limited.
    if (trap && trap.trim().length > 0) return { ok: true };

    if (options.rateLimit) {
      const decision = await options.rateLimit({ tenantId, ip: ipOf(req) });
      if (!decision.ok) {
        return {
          ok: false,
          code: "rate_limited",
          error: decision.message ?? DEFAULT_RATE_LIMITED_MESSAGE,
          ...(decision.retryAfterSeconds != null ? { retryAfterSeconds: decision.retryAfterSeconds } : {}),
        };
      }
    }

    let verifiedOrderId: string | null = null;
    if (orderId && options.verifyOrder) {
      try {
        if (await options.verifyOrder({ orderId, tenantId }, req)) verifiedOrderId = orderId;
      } catch {
        // Fails closed: an order link this package can't confirm is simply left off — never worth failing an honest review over.
        verifiedOrderId = null;
      }
    }

    try {
      await createReview(
        options.db,
        tenantId,
        { rating, title: title ?? null, body, reviewerName, orderId: verifiedOrderId, isTest: false },
        tables,
      );
    } catch (error) {
      report(error, tenantId);
      return { ok: false, code: "failed", error: GENERIC_FAILURE };
    }

    return { ok: true };
  }

  async function handle(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname.replace(/\/+$/, "");
    if (req.method !== "POST" || !path.endsWith("/v1/submit")) return json({ ok: false, code: "not_found", error: NOT_HERE }, 404);
    if (isCrossSiteRequest(req)) return json({ ok: false, code: "cross_site", error: CROSS_SITE_MESSAGE }, 403);
    const tenantId = options.resolveTenant ? await options.resolveTenant(req) : (options.tenantId ?? null);
    if (!tenantId) return json({ ok: false, code: "not_found", error: NOT_HERE }, 404);
    let body: Record<string, unknown>;
    try {
      body = await readJson(req);
    } catch (error) {
      const message = error instanceof HttpRefusal ? error.message : "Expected a JSON body.";
      return json({ ok: false, code: "invalid", error: message }, error instanceof HttpRefusal ? error.status : 400);
    }
    const result = await submit(body, tenantId, req);
    if (result.ok) return json(result, 200);
    const status = result.code === "rate_limited" ? 429 : result.code === "invalid" ? 400 : result.code === "cross_site" ? 403 : result.code === "not_found" ? 404 : 500;
    const headers: Record<string, string> = result.retryAfterSeconds != null ? { "retry-after": String(Math.max(0, Math.ceil(result.retryAfterSeconds))) } : {};
    return json(result, status, headers);
  }

  return { handle };
}
