import { approveReview, countReviewsByStatus, getReview, hideReview, listReviews, rejectReview, setReviewFeatured, type ReviewsDb } from "./reviews.js";
import type { ReviewRow } from "./schema.js";
import { isReviewStatus, type ReviewStatus } from "./types.js";
import { REVIEWS_ADMIN_ROUTE_PERMISSIONS, type ReviewsAdminRouteKind } from "./routes.js";
import type { ReviewsPermission } from "./permissions.js";
import type { ReviewErrorWire, ReviewListWire, ReviewWire } from "./wire.js";

/**
 * THE MODERATION QUEUE'S HANDLER (reviews 0.1), mounted by the app at
 * /api/app/{company id}/reviews (a company's) or /api/admin/reviews (one
 * business's). Every route asks `authorize(req, permission, tenantId)` for
 * its one key (REVIEWS_ADMIN_ROUTE_PERMISSIONS: reviews.view to list and
 * read, reviews.manage to approve, reject, hide or feature). A review named
 * in the path is read INSIDE the tenant the request resolved to: another
 * tenant's is "not found". POSTs from another site are refused. No CORS.
 *
 * COPIED FROM @adminigloo/customers's admin-handlers.ts (isCrossSiteRequest,
 * readBodyCapped, readJson, segmentsAfter): change all three copies or none.
 */

export function isCrossSiteRequest(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null) {
    const verdict = site.trim().toLowerCase();
    return !(verdict === "same-origin" || verdict === "none");
  }
  const origin = req.headers.get("origin");
  if (origin !== null && origin.trim().toLowerCase() === "null") return true;
  const source = origin ?? req.headers.get("referer");
  if (source) {
    const host = (value: string) => {
      try {
        return new URL(value).host.toLowerCase();
      } catch {
        return null;
      }
    };
    const from = host(source);
    if (!from) return true;
    const forwarded = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
    return !(from === host(req.url) || (forwarded !== undefined && forwarded !== "" && from === forwarded));
  }
  for (const name of req.headers.keys()) {
    if (name.toLowerCase().startsWith("sec-fetch-")) return true;
  }
  return false;
}

// Exported for `./public-handlers.ts` to catch by instance (same package —
// one error shape for "read the body, capped" everywhere it's done).
export class HttpRefusal extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const NOT_HERE = "That isn't here.";
const INTERNAL = "Something went wrong. Please try again.";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "cache-control": "no-store", "content-type": "application/json; charset=utf-8" } });
}

function failure(error: unknown): Response {
  if (error instanceof HttpRefusal) return json({ error: { code: error.code, message: error.message } } satisfies ReviewErrorWire, error.status);
  return json({ error: { code: "internal", message: INTERNAL } } satisfies ReviewErrorWire, 500);
}

function expected(error: unknown): boolean {
  return error instanceof HttpRefusal;
}

// Exported for `./public-handlers.ts` to reuse (same package — no reason to
// duplicate these three within one install).
export async function readBodyCapped(req: Request, cap: number): Promise<Uint8Array> {
  const tooLarge = () => new HttpRefusal("invalid", 413, "That's too much to send at once.");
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
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* already released */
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

export async function readJson(req: Request, cap = 32 * 1024): Promise<Record<string, unknown>> {
  const text = new TextDecoder().decode(await readBodyCapped(req, cap));
  if (text.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpRefusal("invalid", 400, "Expected a JSON body.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HttpRefusal("invalid", 400, "Expected a JSON object.");
  return parsed as Record<string, unknown>;
}

function segmentsAfter(pathname: string, marker: string): string[] | null {
  const path = pathname.replace(/\/+$/, "");
  const at = path.lastIndexOf(marker);
  if (at < 0) return null;
  const parts = path
    .slice(at + marker.length)
    .split("/")
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return "";
      }
    });
  return parts.some((part) => part === "") ? null : parts;
}

function toWire(row: ReviewRow): ReviewWire {
  return {
    id: row.id,
    rating: row.rating,
    title: row.title,
    body: row.body,
    status: row.status,
    isTest: row.isTest,
    featured: row.featured,
    featuredAt: row.featuredAt ? new Date(row.featuredAt).toISOString() : null,
    orderId: row.orderId,
    userId: row.userId,
    reviewerName: row.reviewerName,
    isVerifiedBuyer: Boolean(row.orderId),
    moderatedBy: row.moderatedBy,
    moderatedAt: row.moderatedAt ? new Date(row.moderatedAt).toISOString() : null,
    rejectionReason: row.rejectionReason,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export type ReviewsAuthorizeResult = boolean | { userId?: string | number | null } | Response;

export interface CreateReviewsAdminHandlersOptions {
  readonly db: ReviewsDb;
  /** A fixed business (one business). Pass this or `resolveTenant`. */
  readonly tenantId?: string;
  readonly resolveTenant?: (req: Request) => string | null | Promise<string | null>;
  readonly authorize: (req: Request, permission: ReviewsPermission, tenantId: string) => ReviewsAuthorizeResult | Promise<ReviewsAuthorizeResult>;
  readonly onError?: (error: unknown, context: { tenantId: string | null; route: string }) => void;
}

interface Matched {
  kind: ReviewsAdminRouteKind;
  id?: string;
}

function route(pathname: string, method: string): Matched | null {
  const parts = segmentsAfter(pathname, "/v1/");
  if (!parts) return null;
  const get = method === "GET" || method === "HEAD";
  const post = method === "POST";
  const [a, b, c] = parts;
  const n = parts.length;
  if (a === "reviews") {
    if (n === 1 && get) return { kind: "list" };
    if (n === 2 && get) return { kind: "get", id: b as string };
    if (n === 3 && post && c === "approve") return { kind: "approve", id: b as string };
    if (n === 3 && post && c === "reject") return { kind: "reject", id: b as string };
    if (n === 3 && post && c === "hide") return { kind: "hide", id: b as string };
    if (n === 3 && post && c === "feature") return { kind: "feature", id: b as string };
  }
  return null;
}

export function createReviewsAdminHandlers(options: CreateReviewsAdminHandlersOptions): { handle: (req: Request) => Promise<Response> } {
  if (!options.tenantId && !options.resolveTenant) throw new Error("createReviewsAdminHandlers needs `tenantId` (one business) or `resolveTenant` (one per company).");
  if (typeof options.authorize !== "function") throw new Error("createReviewsAdminHandlers needs `authorize`.");
  const report = (error: unknown, tenantId: string | null, routeName: string) => {
    try {
      options.onError?.(error, { tenantId, route: routeName });
    } catch {
      /* never let a reporter break an answer */
    }
  };
  const notFound = () => new HttpRefusal("not_found", 404, NOT_HERE);
  const found = <T>(value: T | null): T => {
    if (value === null) throw notFound();
    return value;
  };

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const matched = route(url.pathname, req.method);
    if (!matched) return failure(notFound());
    if (req.method === "POST" && isCrossSiteRequest(req)) return failure(new HttpRefusal("cross_site", 403, "This request came from another site, so it was refused."));
    let tenantId: string | null = null;
    try {
      tenantId = options.resolveTenant ? await options.resolveTenant(req) : (options.tenantId ?? null);
      if (!tenantId) return failure(notFound());
      const scoped: string = tenantId;
      const permission = REVIEWS_ADMIN_ROUTE_PERMISSIONS[matched.kind];
      const verdict = await options.authorize(req, permission, scoped);
      if (verdict instanceof Response) return verdict;
      if (!verdict) return failure(new HttpRefusal("forbidden", 403, "You don't have permission to do that."));
      const userId = typeof verdict === "object" && verdict.userId !== undefined && verdict.userId !== null ? String(verdict.userId) : null;
      const id = matched.id ?? "";
      switch (matched.kind) {
        case "list": {
          const statusParam = url.searchParams.get("status");
          let status: ReviewStatus | undefined;
          if (statusParam) {
            if (!isReviewStatus(statusParam)) throw new HttpRefusal("invalid", 400, "Unknown status.");
            status = statusParam;
          }
          const page = await listReviews(options.db, scoped, {
            status,
            cursor: url.searchParams.get("cursor"),
            limit: Number(url.searchParams.get("limit") ?? "") || undefined,
          });
          return json({ reviews: page.reviews.map(toWire), nextCursor: page.nextCursor } satisfies ReviewListWire);
        }
        case "get":
          return json({ review: toWire(found(await getReview(options.db, scoped, id))) });
        case "approve":
          await readJson(req);
          return json({ review: toWire(found(await approveReview(options.db, scoped, id, userId))) });
        case "reject": {
          const body = await readJson(req);
          const reason = typeof body.reason === "string" ? body.reason : null;
          return json({ review: toWire(found(await rejectReview(options.db, scoped, id, userId, reason))) });
        }
        case "hide":
          await readJson(req);
          return json({ review: toWire(found(await hideReview(options.db, scoped, id, userId))) });
        case "feature": {
          const body = await readJson(req);
          const featured = body.featured !== false;
          return json({ review: toWire(found(await setReviewFeatured(options.db, scoped, id, featured, userId))) });
        }
      }
    } catch (error) {
      if (!expected(error)) report(error, tenantId, matched.kind);
      return failure(error);
    }
  }

  return { handle };
}

// Re-exported for a badge count on an app's own moderation tab ("3 waiting").
export { countReviewsByStatus };
