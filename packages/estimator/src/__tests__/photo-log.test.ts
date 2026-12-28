import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEstimatorAdminHandlers } from "../admin-handlers.js";
import { estimatorPhotoAlertKinds, estimatorPhotoAlertsFor, type EstimatorAlertDraft } from "../alerts.js";
import { createProduct } from "../catalog.js";
import { createEstimatorHandlers } from "../handlers.js";
import { sha256Hex } from "../image.js";
import {
  checkPhotoAlerts,
  CLEARED_NETWORK_KEY,
  photoDayState,
  photoEstimatesReport,
  photoOutcomeOf,
  placeFromVercelHeaders,
  recordPhotoRequest,
  trimUserAgent,
  withPhotoRequestLog,
} from "../photo-log.js";
import { requesterHashFor } from "../requester.js";
import { estimatorPhotoRequests, estimatorTakeoffs } from "../schema.js";
import { updateEstimatorSettings } from "../settings.js";
import { ADMIN_BASE, fakeModel, photo, PUBLIC_BASE, readJson, request } from "./fixtures.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * THE PHOTO-REQUEST LOG (0.8): every request to read a photo, refused ones
 * too, written at the route; today's spend against the budget; the three
 * alerts; and the staff screen's numbers. Ported from adminigloo-studio's
 * estimate-photo-log.test.ts and photo-estimates-admin.test.ts, on the
 * package's own tables and on PGlite.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.close();
});

const NOW = new Date("2026-11-28T15:00:00Z");
const READ = { seen: true, risers: 3, riserHeightIn: { low: 7.5, high: 8.5 }, confidence: "medium" };
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/** A stand-in for the host's classifier (@adminigloo/analytics' isBotLike in create-app). */
const botLike = (ua: string) => /curl|python|headless|bot/i.test(ua);

async function shop(budgetCents = 100) {
  const tenantId = tenant("log");
  await updateEstimatorSettings(t.db, tenantId, { instantEstimatesEnabled: true, businessName: "Summit Ramps", taxRateBp: 725, aiDailyBudgetCents: budgetCents, aiPerRequesterDaily: 5 });
  const ramp = await createProduct(t.db, { tenantId, name: "Ramp", recipe: "ramp_over_steps" });
  return { tenantId, ramp: ramp.id };
}

function takeoffRequest(productId: string, tag: string, headers: Record<string, string> = {}) {
  return request("POST", `${PUBLIC_BASE}/v1/takeoff`, { productId, ...photo(tag) }, { "x-forwarded-for": "203.0.113.10", "user-agent": CHROME, ...headers });
}

async function rows(tenantId: string) {
  const all = await t.db.select().from(estimatorPhotoRequests).where(eq(estimatorPhotoRequests.tenantId, tenantId));
  return all.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
}

/** A reading already booked today, at a given cost (micro-dollars). */
async function booked(tenantId: string, productId: string, costMicros: number, at = NOW, status = "read") {
  await t.db.insert(estimatorTakeoffs).values({ tenantId, productId, recipe: "ramp_over_steps", photoHash: `h-${Math.random()}`, status, costMicros, createdAt: at });
}

async function logged(tenantId: string, outcome: string, networkKey: string, at = NOW, extra: Partial<{ botLike: boolean; city: string }> = {}) {
  await recordPhotoRequest(t.db, {
    tenantId,
    productId: null,
    outcome,
    httpStatus: outcome === "rate_limited" ? 429 : 200,
    networkKey,
    country: "US",
    region: "UT",
    city: extra.city ?? "Provo",
    userAgent: CHROME,
    botLike: extra.botLike ?? false,
    at,
  });
}

describe("what one request records", () => {
  it("decodes Vercel's place headers, and has none elsewhere", () => {
    const headers = new Headers({ "x-vercel-ip-country": "US", "x-vercel-ip-country-region": "UT", "x-vercel-ip-city": "Salt%20Lake%20City" });
    expect(placeFromVercelHeaders(headers)).toEqual({ country: "US", region: "UT", city: "Salt Lake City" });
    expect(placeFromVercelHeaders(new Headers())).toEqual({ country: null, region: null, city: null });
  });

  it("trims the user agent to one line of at most 256 characters", () => {
    expect(trimUserAgent("  curl/8.4\r\n\tx ")).toBe("curl/8.4 x");
    expect(trimUserAgent("a".repeat(400))).toHaveLength(256);
    expect(trimUserAgent("   ")).toBeNull();
  });

  it("reads the outcome from a clone, so the visitor still gets the whole answer", async () => {
    const answer = Response.json({ status: "read", reading: { takeoffId: "x" } });
    expect(await photoOutcomeOf(answer)).toBe("read");
    expect(await answer.json()).toEqual({ status: "read", reading: { takeoffId: "x" } });
    expect(await photoOutcomeOf(Response.json({ error: { code: "rate_limited", message: "Too many" } }, { status: 429 }))).toBe("rate_limited");
    expect(await photoOutcomeOf(Response.json({ error: { code: "Not A Code!" } }, { status: 400 }))).toBe("other");
    expect(await photoOutcomeOf(new Response("<html>", { status: 502 }))).toBe("http_502");
  });
});

describe("every photo request is written down at the route", () => {
  it("records the readings and the rate limit's refusals, with the product, the day's key and the place; the visitor gets the same answers", async () => {
    const { tenantId, ramp } = await shop();
    const model = fakeModel();
    model.fallback = READ;
    let takeoffs = 0;
    const inner = createEstimatorHandlers({
      db: t.db,
      tenantId,
      takeoff: { model },
      now: () => NOW,
      rateLimit: (_req, bucket) => (bucket === "takeoff" ? ++takeoffs <= 2 : true),
    });
    const handlers = withPhotoRequestLog(inner, { db: t.db, tenantId, isBotLike: botLike, now: () => NOW });
    const place = { "x-vercel-ip-country": "US", "x-vercel-ip-country-region": "UT", "x-vercel-ip-city": "Provo" };
    const answers = [];
    for (const tag of ["a", "b", "c"]) answers.push(await handlers.handle(takeoffRequest(ramp, tag, place)));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 429]);
    expect((await readJson(answers[0]!)).status).toBe("read");
    expect((await readJson(answers[2]!)).error.code).toBe("rate_limited");

    const log = await rows(tenantId);
    expect(log.map((row) => row.outcome)).toEqual(["read", "read", "rate_limited"]);
    expect(log.map((row) => row.httpStatus)).toEqual([200, 200, 429]);
    // The product the body named, once the handler read it (the rate limit answers before the body).
    expect(log.map((row) => row.productId)).toEqual([ramp, ramp, null]);
    const key = await requesterHashFor(t.db, tenantId, "ip:203.0.113.10", NOW);
    for (const row of log) {
      expect(row.networkKey).toBe(key);
      expect(row.networkKey).not.toContain("203.0.113.10");
      expect(row.networkKey).not.toBe(await sha256Hex("ip:203.0.113.10"));
      expect([row.city, row.region, row.country]).toEqual(["Provo", "UT", "US"]);
      expect(row.botLike).toBe(false);
      expect(row.userAgent).toBe(CHROME);
    }
  });

  it("flags no user agent and the host's bots as bot-like, and leaves every other route alone", async () => {
    const { tenantId, ramp } = await shop();
    const model = fakeModel();
    model.fallback = READ;
    const handlers = withPhotoRequestLog(createEstimatorHandlers({ db: t.db, tenantId, takeoff: { model }, now: () => NOW }), { db: t.db, tenantId, isBotLike: botLike, now: () => NOW });
    await handlers.handle(takeoffRequest(ramp, "s1", { "user-agent": "" }));
    await handlers.handle(takeoffRequest(ramp, "s2", { "user-agent": "python-requests/2.31" }));
    expect((await handlers.handle(request("GET", `${PUBLIC_BASE}/v1/config`))).status).toBe(200);
    expect((await handlers.handle(request("POST", `${PUBLIC_BASE}/v1/calculate`, { productId: ramp, inputs: { steps: 3 } }))).status).toBe(200);
    const log = await rows(tenantId);
    expect(log.map((row) => [row.userAgent, row.botLike])).toEqual([
      [null, true],
      ["python-requests/2.31", true],
    ]);
  });

  it("a request the handler refused before knowing the tenant (cross-site) is logged under the wrapper's tenant", async () => {
    const { tenantId, ramp } = await shop();
    const handlers = withPhotoRequestLog(createEstimatorHandlers({ db: t.db, tenantId }), { db: t.db, tenantId, now: () => NOW });
    const res = await handlers.handle(takeoffRequest(ramp, "x", { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect((await rows(tenantId)).map((row) => row.outcome)).toEqual(["forbidden"]);
  });

  it("keeps the visitor's answer when the write fails, and reports the failure", async () => {
    const { tenantId, ramp } = await shop();
    const model = fakeModel();
    model.fallback = READ;
    const errors: unknown[] = [];
    const broken = { ...t.db, insert: () => { throw new Error("database down"); } } as unknown as typeof t.db;
    const handlers = withPhotoRequestLog(createEstimatorHandlers({ db: t.db, tenantId, takeoff: { model }, now: () => NOW }), {
      db: broken,
      tenantId,
      now: () => NOW,
      onError: (error) => errors.push(error),
    });
    const res = await handlers.handle(takeoffRequest(ramp, "w1"));
    expect(res.status).toBe(200);
    expect((await readJson(res)).status).toBe("read");
    expect(errors).toHaveLength(1);
  });

  it("with `defer`, the write waits until after the answer (Next's after())", async () => {
    const { tenantId, ramp } = await shop();
    const tasks: Array<() => Promise<void>> = [];
    const handlers = withPhotoRequestLog(createEstimatorHandlers({ db: t.db, tenantId, now: () => NOW }), { db: t.db, tenantId, now: () => NOW, defer: (task) => void tasks.push(task) });
    await handlers.handle(takeoffRequest(ramp, "d1"));
    expect(await rows(tenantId)).toEqual([]);
    expect(tasks).toHaveLength(1);
    await tasks[0]!();
    expect((await rows(tenantId)).map((row) => row.outcome)).toEqual(["unavailable"]);
  });
});

describe("no network key outlives its day, and no row its 30 days", () => {
  it("the first write of a later day clears earlier days' keys (counts and places stay) and deletes rows past 30 days", async () => {
    const { tenantId } = await shop();
    const day1 = new Date("2027-02-01T12:00:00Z");
    await logged(tenantId, "read", await requesterHashFor(t.db, tenantId, "ip:1", day1), day1);
    await logged(tenantId, "read", await requesterHashFor(t.db, tenantId, "ip:1", new Date("2026-12-01T12:00:00Z")), new Date("2026-12-01T12:00:00Z"));
    const day2 = new Date("2027-02-02T09:00:00Z");
    await logged(tenantId, "limited", await requesterHashFor(t.db, tenantId, "ip:1", day2), day2);
    const log = await rows(tenantId);
    // The December row is past 30 days: gone. February 1st's key is cleared; its place stays.
    expect(log.map((row) => [row.createdAt.toISOString().slice(0, 10), row.networkKey === CLEARED_NETWORK_KEY, row.city])).toEqual([
      ["2027-02-01", true, "Provo"],
      ["2027-02-02", false, "Provo"],
    ]);
  });
});

describe("the photo alerts", () => {
  const notifier = () => {
    const sent: EstimatorAlertDraft[] = [];
    return { sent, notify: async (drafts: EstimatorAlertDraft[]) => void sent.push(...drafts) };
  };

  it("are their own fragment, in the bell by default, to people who may see costs", () => {
    expect(estimatorPhotoAlertKinds.kinds.map((kind) => kind.key)).toEqual(["estimator.photos.near-budget", "estimator.photos.budget-spent", "estimator.photos.unusual"]);
    for (const kind of estimatorPhotoAlertKinds.kinds) {
      expect(kind.audience.permission).toBe("estimator.costs.view");
      expect(kind.defaultChannel).toBe("in_app");
      expect(kind.key).toMatch(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*){1,3}$/);
    }
  });

  it("say nothing below 80%", async () => {
    const { tenantId, ramp } = await shop(10);
    await booked(tenantId, ramp, 70_000);
    const { sent, notify } = notifier();
    expect(await checkPhotoAlerts(t.db, { tenantId, now: NOW, notify, href: "/x", memo: new Set() })).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("fire at 80% of the budget, once a day however often they're checked", async () => {
    const { tenantId, ramp } = await shop(10);
    await booked(tenantId, ramp, 80_500);
    const { sent, notify } = notifier();
    const memo = new Set<string>();
    await checkPhotoAlerts(t.db, { tenantId, now: NOW, notify, href: "/app/estimates/photos", memo });
    await checkPhotoAlerts(t.db, { tenantId, now: new Date(NOW.getTime() + 60_000), notify, href: "/app/estimates/photos", memo });
    expect(sent.map((d) => d.kind)).toEqual(["estimator.photos.near-budget"]);
    expect(sent[0]).toMatchObject({
      tenantId,
      title: "Photo estimates used 80% of today's budget",
      href: "/app/estimates/photos",
      dedupeKey: `estimator.photos.near-budget:${tenantId}:2026-11-28`,
    });
    expect(sent[0]!.body).toContain("8.1 of 10 cents spent on photo reading today.");
  });

  it("fire when the next reading won't fit, and again the next UTC day when the numbers cross again", async () => {
    const { tenantId, ramp } = await shop(1);
    await booked(tenantId, ramp, 9_000);
    const today = await photoDayState(t.db, { tenantId, now: NOW });
    expect(today.tenants[0]!.out).toBe(true);
    const drafts = estimatorPhotoAlertsFor(today, { href: null });
    expect(drafts.map((d) => d.kind)).toEqual(["estimator.photos.near-budget", "estimator.photos.budget-spent"]);
    expect(drafts[1]!.title).toBe("Photo estimates hit today's budget");
    expect(drafts[1]!.body).toContain("Customers now type the count instead, until midnight UTC.");
    const tomorrow = new Date("2026-11-29T15:00:00Z");
    await booked(tenantId, ramp, 9_000, tomorrow);
    const next = estimatorPhotoAlertsFor(await photoDayState(t.db, { tenantId, now: tomorrow }), { href: null });
    expect(next.map((d) => d.dedupeKey)).toEqual([`estimator.photos.near-budget:${tenantId}:2026-11-29`, `estimator.photos.budget-spent:${tenantId}:2026-11-29`]);
  });

  it("call a budget refusal the budget spent, even when the spend alone looks fine", async () => {
    const { tenantId, ramp } = await shop(100);
    await booked(tenantId, ramp, 2_000);
    await logged(tenantId, "paused", "r1:aaaa", NOW);
    const state = await photoDayState(t.db, { tenantId, now: NOW });
    expect(estimatorPhotoAlertsFor(state, { href: null }).map((d) => d.kind)).toEqual(["estimator.photos.budget-spent"]);
  });

  it("flag one network refused by a daily limit 3 times in a day, naming its place and how bot-like it was", async () => {
    const { tenantId } = await shop();
    const key = await requesterHashFor(t.db, tenantId, "ip:9.9.9.9", NOW);
    for (let i = 0; i < 4; i += 1) await logged(tenantId, i === 0 ? "read" : "rate_limited", key, new Date(NOW.getTime() + i * 1000), { botLike: true });
    const drafts = estimatorPhotoAlertsFor(await photoDayState(t.db, { tenantId, now: NOW }), { href: null });
    expect(drafts.map((d) => d.kind)).toEqual(["estimator.photos.unusual"]);
    expect(drafts[0]!.title).toBe("One network keeps hitting the photo limit");
    expect(drafts[0]!.body).toBe(`Network ${key.slice(0, 11)} was refused 3 times by a daily limit (4 requests, Provo, UT, US, all bot-like).\n3 of 4 photo requests were refused today.`);
  });

  it("over several businesses: one at 80% of its own budget is named, and the alert goes to the operator's tenant", async () => {
    const a = await shop(10);
    const b = await shop(10);
    await booked(a.tenantId, a.ramp, 85_000);
    await booked(b.tenantId, b.ramp, 1_000);
    const state = await photoDayState(t.db, { tenantIds: [a.tenantId, b.tenantId], now: NOW });
    expect(state.scope).toBe("tenants");
    expect(state.capMicros).toBe(200_000);
    expect(state.tenants.map((row) => row.tenantId)).toEqual([a.tenantId, b.tenantId]);
    const label = (id: string) => (id === a.tenantId ? "Green Acres" : "Summit");
    const drafts = estimatorPhotoAlertsFor(state, { tenantId: "site-operator", href: "/admin/estimator/photos", label });
    expect(drafts.map((d) => [d.kind, d.tenantId, d.title])).toEqual([
      ["estimator.photos.near-budget", "site-operator", "Green Acres photo estimates used 85% of today's budget"],
    ]);
    expect(drafts[0]!.dedupeKey).toBe("estimator.photos.near-budget:group:2026-11-28");
    expect(drafts[0]!.body).toContain("Green Acres: 8.5 of 10 cents.");
    // Every tenant with the site's own ceiling as the cap.
    const site = await photoDayState(t.db, { now: NOW, aiSiteBudgetCents: 10 });
    expect(site.scope).toBe("all");
    expect(site.capMicros).toBe(100_000);
    expect(site.tenants.map((row) => row.tenantId)).toEqual(expect.arrayContaining([a.tenantId, b.tenantId]));
  });

  it("are written in plain words: no em-dashes", async () => {
    const { tenantId, ramp } = await shop(1);
    await booked(tenantId, ramp, 9_000);
    const key = await requesterHashFor(t.db, tenantId, "ip:7", NOW);
    for (let i = 0; i < 25; i += 1) await logged(tenantId, "limited", key, NOW);
    const drafts = estimatorPhotoAlertsFor(await photoDayState(t.db, { tenantId, now: NOW }), { href: null });
    expect(drafts).toHaveLength(3);
    for (const draft of drafts) expect(`${draft.title} ${draft.body}`).not.toContain("—");
  });
});

describe("the staff screen (GET v1/admin/photo-requests)", () => {
  it("adds up today, the last 7 days, today's networks and the latest requests, for this business only", async () => {
    const { tenantId, ramp } = await shop(10);
    const other = await shop(10);
    const key = await requesterHashFor(t.db, tenantId, "ip:5", NOW);
    await booked(tenantId, ramp, 3_000);
    await booked(tenantId, ramp, 2_000, new Date("2026-11-25T10:00:00Z"));
    await logged(tenantId, "read", key, NOW);
    await logged(tenantId, "rate_limited", key, new Date(NOW.getTime() + 1000));
    await logged(tenantId, "paused", key, new Date(NOW.getTime() + 2000));
    await logged(other.tenantId, "read", "r1:other", NOW);
    const report = await photoEstimatesReport(t.db, { tenantId, now: NOW });
    expect(report.today).toMatchObject({ spentMicros: 3_000, capMicros: 100_000, requests: 3, refused: 1, refusedByRateLimit: 1, refusedByVisitorLimit: 0, refusedByBudget: 1 });
    expect(report.days.map((d) => d.day)).toEqual(["2026-11-28", "2026-11-27", "2026-11-26", "2026-11-25", "2026-11-24", "2026-11-23", "2026-11-22"]);
    expect(report.days[3]).toMatchObject({ spentMicros: 2_000, readings: 1, requests: 0 });
    expect(report.networksToday).toHaveLength(1);
    expect(report.networksToday[0]).toMatchObject({ networkKey: key, requests: 3, refused: 1, place: "Provo, UT, US" });
    expect(report.latest.map((row) => row.outcome)).toEqual(["paused", "rate_limited", "read"]);
    expect(report.latest.every((row) => row.tenantId === tenantId)).toBe(true);
  });

  it("asks estimator.costs.view, and answers the report as JSON", async () => {
    const { tenantId } = await shop();
    await logged(tenantId, "read", "r1:abc", NOW);
    const url = `${ADMIN_BASE}/v1/admin/photo-requests`;
    const asked: string[] = [];
    const refusing = createEstimatorAdminHandlers({ db: t.db, tenantId, now: () => NOW, authorize: (_req, permission) => (asked.push(permission), permission === "estimator.view") });
    expect((await refusing.handle(request("GET", url))).status).toBe(403);
    expect(asked).toEqual(["estimator.costs.view"]);
    const owner = createEstimatorAdminHandlers({ db: t.db, tenantId, now: () => NOW, authorize: () => true });
    const res = await owner.handle(request("GET", url));
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body.report.generatedAt).toBe(NOW.toISOString());
    expect(body.report.latest[0]).toMatchObject({ outcome: "read", tenantId, at: NOW.toISOString() });
  });
});
