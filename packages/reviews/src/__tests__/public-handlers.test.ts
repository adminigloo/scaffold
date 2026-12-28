import { afterEach, describe, expect, it, vi } from "vitest";
import { createReviewsPublicHandlers, type ReviewSubmitErrorInfo } from "../public-handlers.js";
import { countReviewsByStatus, listReviews } from "../reviews.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * The public submission handler over HTTP-shaped requests: every accepted
 * submission lands pending, the honeypot answers identically to a real
 * submission with no write, a cross-site POST is refused, a configured rate
 * limit is honoured (and skipped entirely when none is wired), an order link
 * is kept ONLY when `verifyOrder` says so, and a store failure is logged
 * with no personal data. COPIED FROM `../admin-handlers.test.ts`'s
 * route-driven shape (`send`, `createTestDb`, `tenant`).
 */

let t: TestDb;
afterEach(async () => {
  await t?.close();
});

function send(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://app.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function valid(over: Record<string, unknown> = {}) {
  return { rating: 5, body: "Would buy again, no question.", reviewerName: "Jane Doe", ...over };
}

describe("createReviewsPublicHandlers", () => {
  it("accepts a valid submission and lands it pending — never auto-approved", async () => {
    t = await createTestDb();
    const a = tenant();
    const { handle } = createReviewsPublicHandlers({ db: t.db, tenantId: a });
    const res = await handle(send(`/api/reviews/v1/submit`, valid()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await countReviewsByStatus(t.db, a, "pending")).toBe(1);
    expect(await countReviewsByStatus(t.db, a, "approved")).toBe(0);
  });

  it("refuses a bad rating, an empty review and a missing name, each as code invalid — and writes nothing", async () => {
    t = await createTestDb();
    const a = tenant();
    const { handle } = createReviewsPublicHandlers({ db: t.db, tenantId: a });
    for (const bad of [valid({ rating: 0 }), valid({ rating: 6 }), valid({ rating: 4.5 }), valid({ body: "   " }), valid({ reviewerName: "" })]) {
      const res = await handle(send(`/api/reviews/v1/submit`, bad));
      expect(res.status).toBe(400);
      const json = (await res.json()) as { ok: boolean; code: string };
      expect(json.ok).toBe(false);
      expect(json.code).toBe("invalid");
    }
    expect(await countReviewsByStatus(t.db, a, "pending")).toBe(0);
  });

  it("the honeypot answers byte-for-byte the SAME as a real submission, and writes nothing", async () => {
    t = await createTestDb();
    const a = tenant();
    const { handle } = createReviewsPublicHandlers({ db: t.db, tenantId: a });
    const accepted = await handle(send(`/api/reviews/v1/submit`, valid()));
    const trapped = await handle(send(`/api/reviews/v1/submit`, valid({ website: "https://spam.example" })));
    expect(trapped.status).toBe(accepted.status);
    expect(await trapped.text()).toBe(await accepted.clone().text());
    // One write happened (the accepted one) — the honeypotted one added none.
    expect(await countReviewsByStatus(t.db, a, "pending")).toBe(1);
  });

  it("a rate limit refusal is honoured, with the retry-after header", async () => {
    t = await createTestDb();
    const a = tenant();
    const { handle } = createReviewsPublicHandlers({
      db: t.db,
      tenantId: a,
      rateLimit: () => ({ ok: false, message: "Slow down.", retryAfterSeconds: 42 }),
    });
    const res = await handle(send(`/api/reviews/v1/submit`, valid()));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect((await res.json()) as { error: string }).toMatchObject({ ok: false, code: "rate_limited", error: "Slow down." });
    expect(await countReviewsByStatus(t.db, a, "pending")).toBe(0);
  });

  it("with no rate limit wired, submissions are never throttled", async () => {
    t = await createTestDb();
    const a = tenant();
    const { handle } = createReviewsPublicHandlers({ db: t.db, tenantId: a });
    for (let i = 0; i < 5; i += 1) {
      const res = await handle(send(`/api/reviews/v1/submit`, valid()));
      expect(res.status).toBe(200);
    }
    expect(await countReviewsByStatus(t.db, a, "pending")).toBe(5);
  });

  it("the honeypot is checked before the rate limit — a trapped submission never counts against it", async () => {
    t = await createTestDb();
    const a = tenant();
    const rateLimit = vi.fn(() => ({ ok: true }));
    const { handle } = createReviewsPublicHandlers({ db: t.db, tenantId: a, rateLimit });
    await handle(send(`/api/reviews/v1/submit`, valid({ website: "spam" })));
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("refuses a cross-site POST, with no tenant lookup and no write", async () => {
    t = await createTestDb();
    const a = tenant();
    const resolveTenant = vi.fn(() => a);
    const { handle } = createReviewsPublicHandlers({ db: t.db, resolveTenant });
    const res = await handle(send(`/api/reviews/v1/submit`, valid(), { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe("cross_site");
    expect(resolveTenant).not.toHaveBeenCalled();
    expect(await countReviewsByStatus(t.db, a, "pending")).toBe(0);
  });

  it("an unknown route, or a tenant that doesn't resolve, is not_found", async () => {
    t = await createTestDb();
    const notHere = await (
      await createReviewsPublicHandlers({ db: t.db, tenantId: tenant() }).handle(send(`/api/reviews/v1/nonsense`, valid()))
    ).json();
    expect((notHere as { code: string }).code).toBe("not_found");

    const noTenant = await createReviewsPublicHandlers({ db: t.db, resolveTenant: () => null }).handle(send(`/api/reviews/v1/submit`, valid()));
    expect(noTenant.status).toBe(404);
  });

  it("an orderId is dropped with no verifyOrder wired, kept only when verifyOrder says yes, and dropped when it says no", async () => {
    t = await createTestDb();
    const a = tenant();

    const noVerifier = createReviewsPublicHandlers({ db: t.db, tenantId: a });
    await noVerifier.handle(send(`/api/reviews/v1/submit`, valid({ orderId: "order-1" })));

    const verifyOrder = vi.fn((input: { orderId: string }) => input.orderId === "order-2");
    const withVerifier = createReviewsPublicHandlers({ db: t.db, tenantId: a, verifyOrder });
    await withVerifier.handle(send(`/api/reviews/v1/submit`, valid({ orderId: "order-2" })));
    await withVerifier.handle(send(`/api/reviews/v1/submit`, valid({ orderId: "order-3" })));

    const { reviews } = await listReviews(t.db, a, { status: "pending", limit: 10 });
    expect(reviews.map((r) => r.orderId).sort()).toEqual([null, null, "order-2"]);
    expect(verifyOrder).toHaveBeenCalledWith({ orderId: "order-2", tenantId: a }, expect.anything());
  });

  it("a verifyOrder that throws drops the order link rather than failing the review", async () => {
    t = await createTestDb();
    const a = tenant();
    const { handle } = createReviewsPublicHandlers({
      db: t.db,
      tenantId: a,
      verifyOrder: () => {
        throw new Error("boom");
      },
    });
    const res = await handle(send(`/api/reviews/v1/submit`, valid({ orderId: "order-9" })));
    expect(res.status).toBe(200);
    const { reviews } = await listReviews(t.db, a, { status: "pending" });
    expect(reviews[0]!.orderId).toBeNull();
  });

  it("a store failure is logged with no personal data, and answers a generic failure", async () => {
    t = await createTestDb();
    const a = tenant();
    const onError = vi.fn<(info: ReviewSubmitErrorInfo) => void>();
    const { handle } = createReviewsPublicHandlers({ db: t.db, tenantId: a, onError });
    // A NUL byte can't be stored in Postgres text — forces a real store error.
    const res = await handle(send(`/api/reviews/v1/submit`, valid({ body: "bad\u0000body", reviewerName: "Secret Name" })));
    expect(res.status).toBe(500);
    expect(((await res.json()) as { code: string }).code).toBe("failed");
    expect(onError).toHaveBeenCalledTimes(1);
    const info = onError.mock.calls[0]![0];
    expect(info.step).toBe("store");
    expect(info.tenantId).toBe(a);
    expect(typeof info.name).toBe("string");
    expect(JSON.stringify(info)).not.toContain("Secret Name");
    expect(JSON.stringify(info)).not.toContain("bad");
  });

  it("a broken onError reporter never breaks the answer", async () => {
    t = await createTestDb();
    const a = tenant();
    const { handle } = createReviewsPublicHandlers({
      db: t.db,
      tenantId: a,
      onError: () => {
        throw new Error("reporter is broken");
      },
    });
    const res = await handle(send(`/api/reviews/v1/submit`, valid({ body: "bad\u0000body" })));
    expect(res.status).toBe(500);
  });
});
