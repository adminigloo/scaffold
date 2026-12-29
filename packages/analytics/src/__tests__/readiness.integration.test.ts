import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAnalytics, type Analytics } from "../instance.js";
import { lastDays } from "../periods.js";
import type { ReadinessCheck } from "../readiness.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * The readiness checklist (0.7) against real Postgres: each line from the
 * numbers it reads, the way two earlier apps' reviews found them by
 * hand — a slow page, sales with no visit, no campaigns, Search Console
 * stopped — and an empty install that has counted nothing.
 */

const NOW = new Date("2026-12-20T18:00:00Z");
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const IP = "203.0.113.7";

let tdb: TestDb;
let analytics: Analytics;
beforeAll(async () => {
  tdb = await createTestDb();
  analytics = createAnalytics({ db: tdb.db });
});
afterAll(async () => {
  await tdb?.close();
});

/** A tenant with visits: "/" fast, "/pricing" slow, a tagged campaign and one purchase that came with a visit. */
async function seededTenant(): Promise<string> {
  const tenantId = tenant("ready");
  let clock = new Date(NOW.getTime() - 2 * 60 * 60 * 1000);
  const handler = analytics.createHandler({ tenantId, allowedHosts: ["example.com"], clientIp: () => IP, now: () => clock });
  const send = (body: Record<string, unknown>) =>
    handler.handle(
      new Request("https://example.com/api/analytics", {
        method: "POST",
        headers: { origin: "https://example.com", "user-agent": CHROME },
        body: JSON.stringify(body),
      }),
    );
  const loads: Array<[string, number]> = [
    ["/", 1800],
    ["/", 2000],
    ["/", 2200],
    // The 75th percentile of these three is 6.6 s, a consumer app's home page in December 2026.
    ["/pricing", 6600],
    ["/pricing", 6400],
    ["/pricing", 6600],
  ];
  for (const [index, [path, lcp]] of loads.entries()) {
    const doc = `doc_ready_${String(index).padStart(6, "0")}`;
    await send({ t: "pageview", d: doc, p: path, ...(index === 0 ? { r: "https://instagram.com/", q: "?utm_source=instagram&utm_medium=social&utm_campaign=launch" } : {}) });
    await send({ t: "event", d: doc, p: path, n: "web_vital", l: "LCP", v: lcp, i: `v5-ready-${index}` });
    clock = new Date(clock.getTime() + 60_000);
  }
  const recorded = await analytics.recordConversion({ tenantId, ip: IP, userAgent: CHROME, name: "purchase", at: clock });
  expect(recorded).not.toBeNull();
  return tenantId;
}

function line(checks: readonly ReadinessCheck[], step: string, title = ""): ReadinessCheck {
  const found = checks.find((check) => check.step === step && check.title.includes(title));
  if (!found) throw new Error(`no ${step} "${title}" in ${checks.map((check) => `${check.step} ${check.title}`).join(" | ")}`);
  return found;
}

describe("getMarketReadiness", () => {
  it("reads speed per landing page, counting, sources against the app's counts, and campaigns", async () => {
    const tenantId = await seededTenant();
    const report = await analytics.getMarketReadiness({
      tenantId,
      ...lastDays(30, NOW),
      landingPages: ["/", "/pricing/", "/blog"],
      expected: { purchase: 2, sign_up: 0 },
      minSamples: 3,
      now: NOW,
    });
    const { checks } = report;

    expect(line(checks, "10.1", "/ loads").status).toBe("pass");
    const slow = line(checks, "10.1", "/pricing loads");
    expect(slow.status).toBe("fail");
    expect(slow.detail).toContain("6.6 s");
    expect(slow.next).toContain("no ads");
    const unmeasured = line(checks, "10.1", "/blog loads");
    expect(unmeasured.status).toBe("waiting");
    expect(unmeasured.detail).toContain("0 of the 3 page loads");

    const counting = line(checks, "10.2");
    expect(counting.status).toBe("pass");
    expect(counting.detail).toContain("today");

    const purchases = line(checks, "10.3", "purchase");
    expect(purchases.status).toBe("fail");
    expect(purchases.detail).toContain("1 of 2 came with a visit (50%)");
    expect(line(checks, "10.3", "sign_up").status).toBe("waiting");

    const campaigns = line(checks, "10.8");
    expect(campaigns.status).toBe("pass");
    expect(campaigns.detail).toContain("launch (1 visit)");

    // Ad IDs and Search Console only when the app passes them.
    expect(checks.some((check) => check.step === "10.4" || check.step === "10.7")).toBe(false);
    expect(report.fails).toBe(2);
    expect(report.ready).toBe(false);
    expect(report.checkedAt).toBe(NOW.toISOString());
  });

  it("passes once every sale comes with a visit, and takes the busiest entry pages when none are named", async () => {
    const tenantId = await seededTenant();
    const report = await analytics.getMarketReadiness({ tenantId, ...lastDays(30, NOW), expected: { purchase: 1 }, minSamples: 3, now: NOW });
    expect(line(report.checks, "10.3", "purchase").status).toBe("pass");
    const speed = report.checks.filter((check) => check.step === "10.1").map((check) => check.title);
    expect(speed.sort()).toEqual(["/ loads fast enough for real visitors", "/pricing loads fast enough for real visitors"]);
  });

  it("adds the ad IDs, Search Console and the app's own lines, in playbook order", async () => {
    const tenantId = await seededTenant();
    const extra: ReadinessCheck = { step: "10.12", title: "AI answers can tell you apart", status: "manual", who: "owner", detail: "Confirm the competitor list." };
    const base = { tenantId, ...lastDays(30, NOW), minSamples: 3, now: NOW };

    const none = await analytics.getMarketReadiness({ ...base, adTags: { meta: "", google: null }, searchConsole: null, extra: [extra] });
    const ids = line(none.checks, "10.4");
    expect([ids.status, ids.who]).toEqual(["manual", "owner"]);
    const gsc = line(none.checks, "10.7");
    expect([gsc.status, gsc.who]).toEqual(["fail", "owner"]);
    expect(line(none.checks, "10.12").detail).toBe("Confirm the competitor list.");
    const steps = none.checks.map((check) => check.step);
    expect(steps.indexOf("10.12")).toBeGreaterThan(steps.indexOf("10.8"));
    expect(steps.indexOf("10.4")).toBeLessThan(steps.indexOf("10.7"));

    const set = await analytics.getMarketReadiness({
      ...base,
      adTags: { meta: "123456789012345", google: "G-ABC123" },
      searchConsole: { connected: true, lastPull: new Date(NOW.getTime() - 26 * 60 * 60 * 1000) },
    });
    expect(line(set.checks, "10.4").detail).toBe("Meta and Google are set. The tags load for visitors who haven't said no.");
    expect(line(set.checks, "10.7").status).toBe("pass");

    const stopped = await analytics.getMarketReadiness({ ...base, searchConsole: { connected: true, lastPull: "2026-12-10T05:00:00Z" } });
    expect(line(stopped.checks, "10.7").detail).toContain("10 days ago");
    expect(line(stopped.checks, "10.7").status).toBe("fail");
  });

  it("says plainly when nothing has been counted", async () => {
    const report = await analytics.getMarketReadiness({ tenantId: tenant("empty"), ...lastDays(30, NOW), now: NOW });
    expect(line(report.checks, "10.1").status).toBe("waiting");
    expect(line(report.checks, "10.1").detail).toContain("No page-speed readings yet");
    expect(line(report.checks, "10.2").status).toBe("fail");
    expect(line(report.checks, "10.2").detail).toBe("Nothing has been counted yet.");
    expect(line(report.checks, "10.3").status).toBe("manual");
    expect(line(report.checks, "10.8").status).toBe("manual");
    expect(report.ready).toBe(false);
  });
});

describe("getConversionCounts", () => {
  it("counts every conversion by name in the range, zero for the rest", async () => {
    const tenantId = await seededTenant();
    expect(await analytics.getConversionCounts({ tenantId, ...lastDays(30, NOW) }, ["purchase", "sign_up"])).toEqual({ purchase: 1, sign_up: 0 });
    expect(await analytics.getConversionCounts({ tenantId, ...lastDays(30, NOW) }, [])).toEqual({});
  });
});
