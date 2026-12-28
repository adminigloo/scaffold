import { afterEach, describe, expect, it } from "vitest";
import { createReviewsAdminHandlers } from "../admin-handlers.js";
import { createReview, getReview } from "../reviews.js";
import { REVIEWS_ADMIN_ROUTE_PERMISSIONS, REVIEWS_ADMIN_ROUTES } from "../routes.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * The review handler over HTTP-shaped requests: every route of the route
 * table answers, another tenant's review named in the path is "not found"
 * and leaks nothing, a cross-site POST is refused, and the permission asked
 * is the table's. COPIED FROM @adminigloo/customers's handlers.test.tsx
 * (the route-table-driven shape).
 */

let t: TestDb;
afterEach(async () => {
  await t?.close();
});

function handler(asked: string[], allow: (permission: string) => boolean = () => true) {
  return createReviewsAdminHandlers({
    db: t.db,
    resolveTenant: (req) => new URL(req.url).pathname.split("/")[3] ?? null,
    authorize: (_req, permission) => {
      asked.push(permission);
      return allow(permission) ? { userId: "u1" } : false;
    },
  });
}

function send(path: string, method: "GET" | "POST", body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://app.test${path}`, { method, headers: { "content-type": "application/json", ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}

function fill(text: string, rows: Record<string, string>) {
  return text.replace(/\{([a-z-]+)\}/g, (_, name: string) => rows[name] ?? `missing-${name}`);
}

async function plant(tenantId: string, label: string) {
  const review = await createReview(t.db, tenantId, { rating: 5, body: `${label} body`, reviewerName: `${label} Reviewer` });
  return { review: review.id };
}

describe("the reviews handler", () => {
  it("answers every route of the table, asking that route's permission", async () => {
    t = await createTestDb();
    const a = tenant();
    const rows = await plant(a, "alpha");
    const asked: string[] = [];
    const { handle } = handler(asked);
    for (const route of REVIEWS_ADMIN_ROUTES) {
      const res = await handle(send(`/api/app/${a}/reviews/${fill(route.path, rows)}`, route.method, route.method === "POST" ? route.body : undefined, { "sec-fetch-site": "same-origin" }));
      expect(res.status, `${route.kind}: ${await res.clone().text()}`).toBeLessThan(300);
      expect(asked.at(-1)).toBe(REVIEWS_ADMIN_ROUTE_PERMISSIONS[route.kind]);
      expect(route.permission).toBe(REVIEWS_ADMIN_ROUTE_PERMISSIONS[route.kind]);
    }
  });

  it("another tenant's review is not found, and nothing of it comes back", async () => {
    t = await createTestDb();
    const a = tenant();
    const b = tenant();
    const aRows = await plant(a, "alpha");
    await plant(b, "bravo");
    const { handle } = handler([]);
    for (const route of REVIEWS_ADMIN_ROUTES) {
      const res = await handle(send(`/api/app/${b}/reviews/${fill(route.path, aRows)}`, route.method, route.method === "POST" ? route.body : undefined, { "sec-fetch-site": "same-origin" }));
      const text = await res.text();
      expect(text, route.kind).not.toContain("alpha");
      if (/\{/.test(route.path)) expect(res.status, route.kind).toBe(404);
    }
    expect((await getReview(t.db, a, aRows.review))!.status).toBe("pending");
  });

  it("refuses without the manage permission, allows with only view", async () => {
    t = await createTestDb();
    const a = tenant();
    const rows = await plant(a, "charlie");
    const viewOnly = handler([], (permission) => permission === "reviews.view");
    const list = await viewOnly.handle(send(`/api/app/${a}/reviews/v1/reviews`, "GET"));
    expect(list.status).toBe(200);
    const approve = await viewOnly.handle(send(`/api/app/${a}/reviews/v1/reviews/${rows.review}/approve`, "POST", {}, { "sec-fetch-site": "same-origin" }));
    expect(approve.status).toBe(403);
  });

  it("refuses a POST from another site", async () => {
    t = await createTestDb();
    const a = tenant();
    const rows = await plant(a, "delta");
    const { handle } = handler([]);
    const cross = await handle(send(`/api/app/${a}/reviews/v1/reviews/${rows.review}/approve`, "POST", {}, { "sec-fetch-site": "cross-site" }));
    expect(cross.status).toBe(403);
    expect(((await cross.json()) as { error: { code: string } }).error.code).toBe("cross_site");
  });

  it("list filters by status and paginates", async () => {
    t = await createTestDb();
    const a = tenant();
    const rows = await plant(a, "echo");
    await plant(a, "foxtrot");
    const { handle } = handler([]);
    await handle(send(`/api/app/${a}/reviews/v1/reviews/${rows.review}/approve`, "POST", {}, { "sec-fetch-site": "same-origin" }));
    const approved = await handle(send(`/api/app/${a}/reviews/v1/reviews?status=approved`, "GET"));
    const approvedBody = (await approved.json()) as { reviews: { id: string }[] };
    expect(approvedBody.reviews.map((r) => r.id)).toEqual([rows.review]);
    const bad = await handle(send(`/api/app/${a}/reviews/v1/reviews?status=nonsense`, "GET"));
    expect(bad.status).toBe(400);
  });

  it("reject keeps the reason, feature toggles, hide hides — in the JSON response", async () => {
    t = await createTestDb();
    const a = tenant();
    const rows = await plant(a, "golf");
    const { handle } = handler([]);
    const rejected = await handle(send(`/api/app/${a}/reviews/v1/reviews/${rows.review}/reject`, "POST", { reason: "Looks fake." }, { "sec-fetch-site": "same-origin" }));
    const rejectedBody = (await rejected.json()) as { review: { status: string; rejectionReason: string } };
    expect(rejectedBody.review.status).toBe("rejected");
    expect(rejectedBody.review.rejectionReason).toBe("Looks fake.");

    const featured = await handle(send(`/api/app/${a}/reviews/v1/reviews/${rows.review}/feature`, "POST", { featured: true }, { "sec-fetch-site": "same-origin" }));
    expect(((await featured.json()) as { review: { featured: boolean } }).review.featured).toBe(true);

    const hidden = await handle(send(`/api/app/${a}/reviews/v1/reviews/${rows.review}/hide`, "POST", {}, { "sec-fetch-site": "same-origin" }));
    expect(((await hidden.json()) as { review: { status: string } }).review.status).toBe("hidden");
  });

  it("a review never carries an isVerifiedBuyer flag an admin could set by hand — it's always Boolean(orderId)", async () => {
    t = await createTestDb();
    const a = tenant();
    const withOrder = await createReview(t.db, a, { rating: 5, reviewerName: "Buyer", orderId: "order-1" });
    const withoutOrder = await createReview(t.db, a, { rating: 5, reviewerName: "Visitor" });
    const { handle } = handler([]);
    const withOrderRes = await handle(send(`/api/app/${a}/reviews/v1/reviews/${withOrder.id}`, "GET"));
    const withoutOrderRes = await handle(send(`/api/app/${a}/reviews/v1/reviews/${withoutOrder.id}`, "GET"));
    expect(((await withOrderRes.json()) as { review: { isVerifiedBuyer: boolean } }).review.isVerifiedBuyer).toBe(true);
    expect(((await withoutOrderRes.json()) as { review: { isVerifiedBuyer: boolean } }).review.isVerifiedBuyer).toBe(false);
  });
});
