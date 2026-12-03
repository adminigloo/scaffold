import type { Instrumentation } from "next";
import { z } from "zod";
import { consoleLogSink, type LogSink } from "./logger.js";
import type { ErrorReporter } from "./reporter.js";
import { resolveRequestId } from "./request.js";

/**
 * `@adminigloo/observability/next` — the two pieces of error reporting that
 * are specific to the framework, promoted from create-app's copied
 * `app/api/error-report/route.ts` and the `onRequestError` hook every
 * generated project was expected to hand-write.
 *
 * NEXT IS IMPORTED AS TYPES ONLY. Nothing here calls into `next` at runtime —
 * `createErrorReportHandler` takes and returns the plain Fetch API
 * `Request`/`Response`, which a Next route handler already speaks, and
 * `createOnRequestError`'s only use of `next` is `Instrumentation.onRequestError`,
 * erased by `verbatimModuleSyntax` before this file is ever bundled. `next` is
 * therefore an OPTIONAL peer: a consumer who installs this package only for
 * `createErrorReportHandler` behind a non-Next framework's route never needs
 * it on disk, and `tsc` only needs it as a devDependency to typecheck this
 * one file.
 */

const MAX_BODY_BYTES_DEFAULT = 8_192;

/**
 * What the browser's `reportClientError` (`./client`) posts, bounded before
 * any of it reaches `reporter.report`. Compiles against Zod 3.25+ and Zod 4 —
 * `z.object`, `.string()`, `.max()`, `.optional()` and `.unknown()` are the
 * whole of what this schema uses, none of it new in either major version.
 */
const ReportBody = z.object({
  message: z.string().max(2_000).optional(),
  name: z.string().max(120).optional(),
  /** Truncated client-side already; bounded again here regardless. */
  stack: z.string().max(8_000).optional(),
  /** Next's error digest, when React produced one. */
  digest: z.string().max(64).optional(),
  boundary: z.string().max(64).optional(),
  /** The page that failed, not this endpoint. */
  url: z.string().max(2_048).optional(),
  extra: z.unknown().optional(),
});

export interface CreateErrorReportHandlerOptions {
  readonly reporter: ErrorReporter;
  /**
   * A host rate-limit hook: return `false` to refuse the request. Checked
   * AFTER the same-origin check and BEFORE the body is read, so a refused
   * caller never pays for parsing a payload this package is about to drop.
   * A hook that throws is treated as "not allowed" — a broken rate limiter
   * must fail closed on the one endpoint that takes anonymous, unauthenticated
   * writes, never fail open into exactly the flood it exists to stop.
   */
  readonly allow?: ((request: Request) => boolean | Promise<boolean>) | undefined;
  /** Refuse a cross-origin POST. Default `true`. */
  readonly sameOriginOnly?: boolean;
  /** Default 8192. Checked against `Content-Length` first, then against the bytes actually read. */
  readonly maxBodyBytes?: number;
}

/**
 * Build the route handler a React error boundary's `reportClientError` POSTs
 * to: `app/api/error-report/route.ts`'s `export const POST = createErrorReportHandler({ reporter })`.
 *
 * IT IS AN UNAUTHENTICATED WRITE ENDPOINT, on purpose. The errors most worth
 * having are the ones on a page whose render just failed — which may include
 * the auth path — so requiring a session would silently drop exactly the
 * reports that matter. It is bounded instead: same-origin (not
 * authentication; curl sets any header it likes, but it removes the drive-by
 * case that arrives by the million), the host's own rate limit through
 * `allow`, a hard cap on body size, and a Zod schema with no unbounded field —
 * and then deduplicated by fingerprint inside `reporter.report` itself, so
 * even an accepted flood cannot push a real bug off the first page of an
 * admin panel.
 *
 * NEVER A 5xx FOR BAD INPUT. Cross-origin, rate-limited, oversized and
 * malformed all answer a 4xx with an empty body; nothing about what a caller
 * sent can make this handler's own response a server error. `reporter.report`
 * already promises never to throw, so nothing it does can either.
 */
export function createErrorReportHandler(
  options: CreateErrorReportHandlerOptions,
): (request: Request) => Promise<Response> {
  const sameOriginOnly = options.sameOriginOnly ?? true;
  const maxBodyBytes = options.maxBodyBytes ?? MAX_BODY_BYTES_DEFAULT;

  return async (request: Request): Promise<Response> => {
    if (sameOriginOnly && !isSameOrigin(request)) return bare(403);

    if (options.allow) {
      // A synchronous throw and a rejected promise are both "not allowed":
      // `Promise.resolve(fn()).catch(...)` only catches the second, because
      // `fn()` throwing happens before there is a promise to attach `.catch`
      // to at all.
      let allowed: boolean;
      try {
        allowed = await options.allow(request);
      } catch {
        allowed = false;
      }
      if (!allowed) return bare(429);
    }

    // A cheap short-circuit for a caller honest about `Content-Length`; the
    // streamed read below is the one that actually enforces the cap, since
    // a chunked body carries no such header at all and a caller can simply
    // lie about this one.
    const declared = request.headers.get("content-length");
    if (declared !== null && Number(declared) > maxBodyBytes) return bare(413);

    const read = await readBodyCapped(request, maxBodyBytes);
    if (read === "too-large") return bare(413);
    if (read === null) return bare(400);
    const text = read;

    let json: unknown;
    try {
      json = text.length === 0 ? {} : JSON.parse(text);
    } catch {
      return bare(400);
    }

    const parsed = ReportBody.safeParse(json);
    if (!parsed.success) return bare(400);
    const body = parsed.data;

    await options.reporter.report({
      error: clientErrorFrom(body),
      source: "browser",
      digest: body.digest,
      url: body.url,
      // The browser cannot see the request id of the document it is
      // displaying — this is THIS POST's own id, which is still the join
      // back to the server's log line for the request that recorded it.
      requestId: resolveRequestId(request.headers),
      context: reportContext(body),
    });

    // 204: recorded, or deliberately not (an existing fingerprint merely
    // incremented). Nothing in the response says which, which keeps this
    // endpoint from being a probe of the error log.
    return bare(204);
  };
}

function bare(status: number): Response {
  return new Response(null, { status });
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Read `request`'s body up to `maxBodyBytes`, enforcing the cap AS BYTES
 * ARRIVE rather than after the whole body already sits in memory.
 *
 * A plain `request.text()` reads the ENTIRE body before anything about it
 * can be measured. That's fine for a caller honest about `Content-Length`
 * (already refused above, before this is ever called) but this is a
 * public, unauthenticated endpoint, and a caller using chunked transfer —
 * or simply lying about `Content-Length` — can make a bare `.text()`
 * buffer an arbitrarily large body, bounded only by the runtime, before a
 * 413 comes back. `maxBodyBytes` defaults to a small 8 KB specifically
 * because this cap is meant to be hard and cheap; reading everything first
 * defeats that for exactly the caller it exists to stop.
 *
 * Returns the decoded text, the literal string `"too-large"` the instant the
 * running total exceeds `maxBodyBytes` (the stream is cancelled immediately
 * rather than drained to the end), or `null` for a body that could not be
 * read at all.
 */
async function readBodyCapped(
  request: Request,
  maxBodyBytes: number,
): Promise<string | "too-large" | null> {
  const body = request.body;
  // No readable stream to meter — some test doubles, and any request sent
  // with no body at all. `.text()` cannot buffer something that was never a
  // stream of chunks, so measuring it after the fact is still a real cap.
  if (body === null) {
    const text = await request.text().catch(() => null);
    if (text === null) return null;
    return byteLength(text) > maxBodyBytes ? "too-large" : text;
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBodyBytes) {
        await reader.cancel().catch(() => {
          /* best effort — the response is 413 either way */
        });
        return "too-large";
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } catch {
    return null;
  }
}

/**
 * `Origin` against `Host`, the same comparison create-app's own route used:
 * it works unchanged on `localhost`, on `127.0.0.1`, and on a preview
 * deployment whose hostname nobody knew in advance, where comparing against a
 * configured app URL would not.
 */
function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin === null || host === null) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * THE DIGEST GOES IN `name`. A fingerprint is computed from the name, the
 * NORMALISED message and the stack, and normalising replaces every run of
 * four or more digits — exactly the shape of a Next digest — with a
 * placeholder. Putting the digest only in the message would collapse every
 * digest-bearing report into one row, which matters because in a production
 * build React refuses to send the real message to the browser at all: the
 * generic replacement is byte-identical for every server render error there
 * will ever be, so the message alone carries no identity. The digest is
 * repeated in the message too, for whoever reads the row.
 *
 * The stack, when the browser sent one, is kept as-is (unlike create-app's
 * old server-synthesised placeholder, which deliberately carried none): this
 * is the browser's own stack, not a stand-in invented after the fact, so it
 * is exactly the kind of frame data `errorFingerprint` exists to read.
 */
function clientErrorFrom(body: z.infer<typeof ReportBody>): Error {
  const detail = body.message ?? "Client-reported error";
  const error = new Error(body.digest === undefined ? detail : `${detail} (digest ${body.digest})`);
  error.name = body.digest === undefined ? (body.name ?? "ClientError") : `ClientError(${body.digest})`;
  if (body.stack !== undefined) error.stack = body.stack;
  return error;
}

function reportContext(body: z.infer<typeof ReportBody>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (body.boundary !== undefined) out["boundary"] = body.boundary;
  if (body.extra !== undefined && typeof body.extra === "object" && body.extra !== null) {
    out["extra"] = body.extra;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

export interface CreateOnRequestErrorOptions {
  readonly reporter: ErrorReporter;
  /** Where this hook complains about ITS OWN failures (never about the error it was handed — that is `reporter`'s job). */
  readonly logger?: LogSink | undefined;
  /** Extra context merged in alongside the route's own (request id, deployment, …). Called once per error; a throw is logged and ignored. */
  readonly extraContext?: (() => Record<string, unknown> | undefined) | undefined;
  /**
   * Called once per error, with the SAME `(error, request, context)` Next
   * handed this hook, right before `reporter.report` runs. Nothing here can
   * change what gets reported — it is a side effect, not a filter.
   *
   * Exists so swapping `instrumentation.ts` over to this export does not
   * silently drop a per-request log line an app already writes on every
   * unhandled error — `reporter.report` writes to `error_log`, not to the
   * app's own log stream, and this hook otherwise has no other place that
   * runs on EVERY reported error to put that line. For example:
   *
   * ```ts
   * createOnRequestError({
   *   reporter,
   *   onReported: ({ error, request }) =>
   *     log.error({ err: error, path: request.path }, "Unhandled server error"),
   * })
   * ```
   *
   * A throw is logged (through `logger`) and ignored, the same as
   * `extraContext`'s — a broken hook here must not make a request that
   * already failed fail twice, or lose the report that was about to happen.
   */
  readonly onReported?: ((...args: Parameters<Instrumentation.onRequestError>) => void) | undefined;
}

/**
 * Build `instrumentation.ts`'s `onRequestError` export:
 *
 * ```ts
 * import { createOnRequestError } from "@adminigloo/observability/next";
 * export const onRequestError = createOnRequestError({ reporter });
 * ```
 *
 * `error`'s `digest`, when Next attached one, is folded in the same way
 * `createErrorReportHandler` folds in the browser's — this is the SERVER side
 * of the same collapse, and a server error is at least as likely to carry
 * nothing but a digest as a client one is.
 *
 * Never throws. `reporter.report` already promises that; this wraps the two
 * things here that are NOT its promise — `extraContext` and `onReported`,
 * both caller-supplied code — so a broken hook cannot make a request that
 * already failed fail twice.
 */
export function createOnRequestError(
  options: CreateOnRequestErrorOptions,
): Instrumentation.onRequestError {
  const logger = options.logger ?? consoleLogSink;

  return async (error, request, context) => {
    if (options.onReported) {
      try {
        options.onReported(error, request, context);
      } catch (cause) {
        safely(() =>
          logger.warn(
            { err: cause instanceof Error ? cause.message : String(cause) },
            "createOnRequestError's onReported threw",
          ),
        );
      }
    }

    let extra: Record<string, unknown> | undefined;
    if (options.extraContext) {
      try {
        extra = options.extraContext();
      } catch (cause) {
        safely(() =>
          logger.warn(
            { err: cause instanceof Error ? cause.message : String(cause) },
            "createOnRequestError's extraContext threw; reporting without it",
          ),
        );
      }
    }

    const digest =
      typeof error === "object" &&
      error !== null &&
      "digest" in error &&
      typeof (error as { digest?: unknown }).digest === "string"
        ? (error as { digest: string }).digest
        : undefined;

    await options.reporter.report({
      error,
      source: "server",
      digest,
      url: request.path,
      context: {
        method: request.method,
        routerKind: context.routerKind,
        routePath: context.routePath,
        routeType: context.routeType,
        ...(context.renderSource !== undefined ? { renderSource: context.renderSource } : {}),
        ...(context.revalidateReason !== undefined ? { revalidateReason: context.revalidateReason } : {}),
        ...extra,
      },
    });
  };
}

function safely(write: () => void): void {
  try {
    write();
  } catch {
    /* nowhere left to write */
  }
}
