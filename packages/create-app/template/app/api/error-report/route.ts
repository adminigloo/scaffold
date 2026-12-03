import { createErrorReportHandler } from "__SCOPE__/observability/next";
import { clientIpFromHeaders, type RateLimitPolicy } from "__SCOPE__/observability";
import { reporter } from "@/server/error-reporter";
import { failClosedLimiter } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Where a React error boundary posts what it caught — now
 * `@adminigloo/observability/next`'s `createErrorReportHandler`, which owns
 * the shape this route used to carry by hand: same-origin checking, a bounded
 * body parsed by a Zod schema, deduplicated-by-fingerprint recording, and
 * NEVER a 5xx for bad input. This file is left with exactly one decision that
 * is this app's own: how hard to rate-limit an unauthenticated write.
 *
 * FAIL CLOSED, still. `failClosedLimiter` is built with
 * `onStoreFailure: "deny"`, so a Redis outage refuses instead of quietly
 * becoming no limit at all — behind this endpoint is an unauthenticated
 * write, and an open one during the incident that took the store out is how
 * the error log fills with junk at the moment it is most needed. An
 * over-budget caller and an unreachable store get the same answer from
 * `allow`, on purpose: nothing the client could do differs between the two,
 * and the difference is in the warning the limiter writes through `log`,
 * which is where an operator looks.
 */
const REPORT_POLICY: RateLimitPolicy = { limit: 5, windowMs: 60_000 };

export const POST = createErrorReportHandler({
  reporter,
  allow: async (request) => {
    const verdict = await failClosedLimiter.limit({
      // Everything unattributable shares one bucket, deliberately departing
      // from `clientIpFromHeaders`'s usual advice (null, so a laptop with no
      // proxy doesn't rate-limit its own developer): this is an
      // unauthenticated write, and "we cannot identify you" must not mean
      // "you are unlimited".
      key: `error-report:${clientIpFromHeaders(request.headers) ?? "unknown"}`,
      policy: REPORT_POLICY,
    });
    return verdict.allowed;
  },
});
