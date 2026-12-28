import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { createPgliteDb } from "../../../testing/src/pglite.js";
import { definePlans } from "../plans.js";
import * as schema from "../schema.js";
import { customPriceFor, lifetimePurchases, liveLifetimePlan, seedPlanRows, setCompanyPrice } from "../server.js";

/**
 * BILLING 0.7, IN-APP CHECKOUT: a plan bought outright remembers the
 * PaymentIntent and invoice that paid it (a refund of a DIFFERENT payment
 * must never end it), every outright purchase can be read back live or
 * ended, and a company can have its own price to buy outright.
 */

const NOW = new Date("2026-12-23T12:00:00Z");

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

describe("the payment behind a plan bought outright", () => {
  it("subscriptions has nullable stripe_payment_intent_id and stripe_invoice_id columns", () => {
    const columns = new Map(getTableConfig(schema.subscriptions).columns.map((c) => [c.name, c]));
    expect(columns.get("stripe_payment_intent_id")?.notNull).toBe(false);
    expect(columns.get("stripe_invoice_id")?.notNull).toBe(false);
  });

  it("liveLifetimePlan returns them; lifetimePurchases lists live and ended purchases, newest first", async () => {
    const db = await fresh();
    await seedPlanRows(db, PLANS);
    const [once] = await db.select({ id: schema.plans.id }).from(schema.plans).where(eq(schema.plans.key, "crew:once:usd"));
    const [month] = await db.select({ id: schema.plans.id }).from(schema.plans).where(eq(schema.plans.key, "crew:month:usd"));
    await db.insert(schema.subscriptions).values({
      tenantId: "t1",
      planId: once!.id,
      status: "canceled",
      currentPeriodStart: new Date(NOW.getTime() - 86_400_000),
      stripePaymentIntentId: "pi_old",
      stripeInvoiceId: "in_old",
      createdAt: new Date(NOW.getTime() - 86_400_000),
    });
    const [live] = await db
      .insert(schema.subscriptions)
      .values({ tenantId: "t1", planId: once!.id, status: "active", currentPeriodStart: NOW, stripePaymentIntentId: "pi_new", stripeInvoiceId: "in_new", createdAt: NOW })
      .returning({ id: schema.subscriptions.id });
    // A card subscription is not a purchase outright.
    await db.insert(schema.subscriptions).values({ tenantId: "t1", planId: month!.id, status: "canceled", stripeSubscriptionId: "sub_1" });

    expect(await liveLifetimePlan(db, "t1")).toMatchObject({ subscriptionId: live!.id, stripePaymentIntentId: "pi_new", stripeInvoiceId: "in_new" });
    const all = await lifetimePurchases(db, "t1");
    expect(all.map((row) => [row.status, row.stripePaymentIntentId, row.stripeInvoiceId])).toEqual([
      ["active", "pi_new", "in_new"],
      ["canceled", "pi_old", "in_old"],
    ]);
    expect(await lifetimePurchases(db, "t2")).toEqual([]);
  });
});

describe("a company's own price to buy outright", () => {
  it("is set and read like a monthly or yearly one", async () => {
    const db = await fresh();
    const key = { tenantId: "t1", tierKey: "crew", interval: "once" as const, currency: "usd" };
    expect(await customPriceFor(db, key)).toBeNull();
    await setCompanyPrice(db, { ...key, priceMinor: 59900n, note: "first dealer" });
    expect(await customPriceFor(db, key)).toMatchObject({ interval: "once", priceMinor: 59900n });
    // The monthly price is a different one.
    expect(await customPriceFor(db, { ...key, interval: "month" })).toBeNull();
  });
});
