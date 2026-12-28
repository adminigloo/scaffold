import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createPgliteDb } from "../../../testing/src/pglite.js";
import { definePlans } from "../plans.js";
import * as schema from "../schema.js";
import { planStanding } from "../standing.js";
import {
  cacheCompanyStripePrice,
  clearCompanyPrice,
  companyPriceHistory,
  companyTrialEnd,
  customPriceFor,
  liveLifetimePlan,
  loadCompanyPlan,
  seedPlanRows,
  setCompanyPrice,
  setCompanyTrialEnd,
} from "../server.js";

/**
 * BILLING 0.7: the plan rows a deploy seeds, a price for one company, a trial
 * end staff set, and a plan bought outright (lifetime).
 */

const NOW = new Date("2026-12-23T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const PLANS = definePlans({
  features: { seats: { kind: "quota", label: "team members", labelOne: "team member" } },
  tiers: [
    {
      key: "crew",
      name: "Crew",
      highlight: true,
      prices: { month: { usd: 4900n }, year: { usd: 49000n }, once: { usd: 99900n } },
      features: { seats: null },
    },
  ],
});

let close: (() => Promise<void>) | null = null;
afterEach(async () => {
  await close?.();
  close = null;
});

async function fresh() {
  const t = await createPgliteDb({ schema: { ...schema }, logQueries: false });
  close = () => t.close();
  return t.db;
}

describe("planStanding: a trial end set by staff (billing 0.7)", () => {
  const base = { subscription: null, planRowExpiries: [], trialStartedAt: new Date(NOW.getTime() - 10 * DAY), trialDays: 30, now: NOW };

  it("extends the trial past created + days", () => {
    const until = new Date(NOW.getTime() + 60 * DAY);
    expect(planStanding({ ...base, trialEndsAt: until })).toEqual({ state: "trial", open: true, until, tierKey: null });
  });

  it("ends it early: yesterday closes a company that would still be on its trial", () => {
    expect(planStanding(base).state).toBe("trial");
    expect(planStanding({ ...base, trialEndsAt: new Date(NOW.getTime() - DAY) })).toMatchObject({ state: "none", open: false });
  });

  it("gives a trial to a company with no usual trial (trialDays 0)", () => {
    const until = new Date(NOW.getTime() + 5 * DAY);
    expect(planStanding({ ...base, trialDays: 0, trialEndsAt: until })).toMatchObject({ state: "trial", until });
  });

  it("null and omitted are the usual trial", () => {
    expect(planStanding({ ...base, trialEndsAt: null })).toEqual(planStanding(base));
  });

  it("a plan that ended while the trial end staff set is still ahead falls back to that trial (billing 0.7.1)", () => {
    const sub = { status: "canceled" as const, cancelAtPeriodEnd: false, currentPeriodEnd: new Date(NOW.getTime() - DAY), tierKey: "crew" };
    const until = new Date(NOW.getTime() + 9 * DAY);
    expect(planStanding({ ...base, subscription: sub, trialEndsAt: until })).toMatchObject({ state: "trial", open: true, until });
    // A trial end already past rescues nothing.
    expect(planStanding({ ...base, subscription: sub, trialEndsAt: new Date(NOW.getTime() - DAY) }).state).toBe("ended");
  });

  it("a live plan is never replaced by the trial: the plan decides while it runs", () => {
    const sub = { status: "active" as const, cancelAtPeriodEnd: false, currentPeriodEnd: new Date(NOW.getTime() + 20 * DAY), tierKey: "crew" };
    expect(planStanding({ ...base, subscription: sub, trialEndsAt: new Date(NOW.getTime() + 9 * DAY) }).state).toBe("active");
  });
});

describe("planStanding: bought outright (billing 0.7)", () => {
  it("is active, open, with no end, and says lifetime", () => {
    const standing = planStanding({
      subscription: { status: "active", cancelAtPeriodEnd: false, currentPeriodEnd: null, tierKey: "crew", lifetime: true },
      planRowExpiries: [null],
      trialStartedAt: null,
      trialDays: 0,
      now: NOW,
    });
    expect(standing).toEqual({ state: "active", open: true, until: null, tierKey: "crew", lifetime: true });
  });

  it("a refunded one (canceled, rows removed) has ended", () => {
    const standing = planStanding({
      subscription: { status: "canceled", cancelAtPeriodEnd: false, currentPeriodEnd: NOW, tierKey: "crew", lifetime: true },
      planRowExpiries: [],
      trialStartedAt: null,
      trialDays: 0,
      now: NOW,
    });
    expect(standing).toMatchObject({ state: "ended", open: false });
    expect(standing.lifetime).toBeUndefined();
  });

  it("a subscription is never called lifetime", () => {
    const standing = planStanding({
      subscription: { status: "active", cancelAtPeriodEnd: false, currentPeriodEnd: new Date(NOW.getTime() + DAY), tierKey: "crew" },
      planRowExpiries: [null],
      trialStartedAt: null,
      trialDays: 0,
      now: NOW,
    });
    expect(standing.lifetime).toBeUndefined();
  });
});

describe("seedPlanRows (billing 0.7, create-app's deploy seed)", () => {
  it("writes every row the record projects, upserts on the key, keeps the Stripe ids, never deletes", async () => {
    const db = await fresh();
    const first = await seedPlanRows(db, PLANS);
    expect(first.upsert.map((row) => row.key).sort()).toEqual(["crew:month:usd", "crew:once:usd", "crew:year:usd"]);
    // Somebody published to Stripe, edited a price by hand, and left an old row.
    await db.update(schema.plans).set({ stripePriceId: "price_cached", priceMinor: 1n });
    await db.insert(schema.plans).values({ key: "old:month:usd", name: "Old", interval: "month", priceMinor: 100n });
    const second = await seedPlanRows(db, PLANS);
    const rows = await db.select().from(schema.plans);
    expect(rows).toHaveLength(4);
    const month = rows.find((row) => row.key === "crew:month:usd");
    expect(month?.priceMinor).toBe(4900n); // the record wins
    expect(month?.stripePriceId).toBe("price_cached"); // the cache is left alone
    expect(second.orphaned.map((row) => row.key)).toEqual(["old:month:usd"]);
  });
});

describe("a price for one company (billing 0.7)", () => {
  const key = { tenantId: "t1", tierKey: "crew", interval: "month" as const, currency: "USD" };

  it("set, read, replaced, cleared: one live row at a time, history kept", async () => {
    const db = await fresh();
    expect(await customPriceFor(db, key)).toBeNull();
    const first = await setCompanyPrice(db, { ...key, priceMinor: 3900n, note: "first dealer", createdBy: "u_staff", now: new Date(NOW.getTime() - DAY) });
    expect(first).toMatchObject({ tenantId: "t1", currency: "usd", priceMinor: 3900n, endedAt: null, note: "first dealer" });
    await cacheCompanyStripePrice(db, first.id, "price_custom_1");
    expect(await customPriceFor(db, key)).toMatchObject({ priceMinor: 3900n, stripePriceId: "price_custom_1" });

    await setCompanyPrice(db, { ...key, priceMinor: 2900n, now: NOW });
    expect((await customPriceFor(db, key))?.priceMinor).toBe(2900n);
    const history = await companyPriceHistory(db, "t1");
    expect(history.map((row) => [row.priceMinor, row.endedAt === null])).toEqual([
      [2900n, true],
      [3900n, false],
    ]);

    // Another company, and another cadence, are untouched.
    expect(await customPriceFor(db, { ...key, tenantId: "t2" })).toBeNull();
    expect(await customPriceFor(db, { ...key, interval: "year" })).toBeNull();

    expect(await clearCompanyPrice(db, key)).toBe(1);
    expect(await customPriceFor(db, key)).toBeNull();
    expect(await clearCompanyPrice(db, key)).toBe(0);
  });

  it("refuses a negative price", async () => {
    const db = await fresh();
    await expect(setCompanyPrice(db, { ...key, priceMinor: -1n })).rejects.toThrow(/negative/);
  });
});

describe("a trial end staff set, read by loadCompanyPlan (billing 0.7)", () => {
  it("is stored per company and wins over the usual trial", async () => {
    const db = await fresh();
    expect(await companyTrialEnd(db, "t1")).toBeNull();
    const yesterday = new Date(NOW.getTime() - DAY);
    await setCompanyTrialEnd(db, { tenantId: "t1", trialEndsAt: yesterday, note: "test the closed screens", updatedBy: "u_staff" });
    expect(await companyTrialEnd(db, "t1")).toEqual(yesterday);
    const trialStartedAt = new Date(NOW.getTime() - 2 * DAY);
    const usual = await loadCompanyPlan(db, { tenantId: "t1", now: NOW, trialStartedAt, trialDays: 30, plans: PLANS });
    expect(usual.standing.state).toBe("trial");
    const closed = await loadCompanyPlan(db, { tenantId: "t1", now: NOW, trialStartedAt, trialDays: 30, trialEndsAt: await companyTrialEnd(db, "t1"), plans: PLANS });
    expect(closed.standing).toMatchObject({ state: "none", open: false });
    // Cleared: back to the usual trial.
    await setCompanyTrialEnd(db, { tenantId: "t1", trialEndsAt: null });
    expect(await companyTrialEnd(db, "t1")).toBeNull();
  });
});

describe("a plan bought outright, read back (billing 0.7)", () => {
  it("liveLifetimePlan finds it and loadCompanyPlan stands it active for good; a refund ends both", async () => {
    const db = await fresh();
    await seedPlanRows(db, PLANS);
    const [once] = await db.select({ id: schema.plans.id }).from(schema.plans).where(eq(schema.plans.key, "crew:once:usd"));
    const [row] = await db
      .insert(schema.subscriptions)
      .values({ tenantId: "t1", planId: once!.id, status: "active", stripeCustomerId: "cus_1", currentPeriodStart: NOW, lastEventId: "lifetime:pi_1" })
      .returning({ id: schema.subscriptions.id });
    await db.insert(schema.entitlements).values({ tenantId: "t1", feature: "seats", limitValue: null, source: "plan", sourceRef: "crew" });

    expect(await liveLifetimePlan(db, "t1")).toMatchObject({ subscriptionId: row!.id, planKey: "crew:once:usd", stripeCustomerId: "cus_1" });
    expect(await liveLifetimePlan(db, "t2")).toBeNull();
    const plan = await loadCompanyPlan(db, { tenantId: "t1", now: NOW, trialStartedAt: null, trialDays: 0, plans: PLANS });
    expect(plan.standing).toEqual({ state: "active", open: true, until: null, tierKey: "crew", lifetime: true });
    expect([...plan.lines.values()][0]?.subscription?.interval).toBe("once");

    // Refunded: the mirror cancels the row and removes the plan's rows.
    await db.update(schema.subscriptions).set({ status: "canceled", currentPeriodEnd: NOW, canceledAt: NOW });
    await db.delete(schema.entitlements);
    expect(await liveLifetimePlan(db, "t1")).toBeNull();
    const after = await loadCompanyPlan(db, { tenantId: "t1", now: new Date(NOW.getTime() + 1000), trialStartedAt: null, trialDays: 0, plans: PLANS });
    expect(after.standing).toMatchObject({ state: "ended", open: false });
  });
});
