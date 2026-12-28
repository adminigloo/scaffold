import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import type { StripeClient } from "../client.js";
import {
  advanceTestClock,
  checkoutTrialEnd,
  createTestClockCustomer,
  customerInvoice,
  ensureCompanyPrice,
  isTestModeKey,
  lifetimeFromCheckoutSession,
  listCustomerInvoices,
  repriceSubscriptionItem,
  stripeDashboardUrl,
  testClocksAllowed,
} from "../company-billing.js";
import { prepareCompanyCheckout, resolveStripeCustomer } from "../plan-change.js";

/**
 * STRIPE 0.8: selling a plan to a company. Recording fakes, as the rest of
 * this package's tests: what's proved is the shape of the calls.
 */

type Call = { method: string; args: unknown[] };

function client(stripe: unknown): StripeClient {
  return { stripe: stripe as Stripe, appUrl: "https://app.test", apiVersion: "2026-08-26.dahlia" } as StripeClient;
}

describe("ensureCompanyPrice", () => {
  function fake(existing: unknown[] = []) {
    const calls: Call[] = [];
    const stripe = {
      prices: {
        list: async (...args: unknown[]) => (calls.push({ method: "prices.list", args }), { data: existing }),
        create: async (...args: unknown[]) => (calls.push({ method: "prices.create", args }), { id: "price_custom" }),
      },
    };
    return { c: client(stripe), calls };
  }
  const input = {
    tenantId: "org_1",
    companyName: "Acme Shades",
    tierKey: "crew",
    planKey: "crew:month:usd",
    interval: "month" as const,
    currency: "USD",
    unitAmountMinor: 3900n,
    productId: "prod_crew",
  };

  it("makes the company's own Price on the tier's Product, stamped so the mirror maps it to the plan", async () => {
    const { c, calls } = fake();
    expect(await ensureCompanyPrice(c, input)).toEqual({ priceId: "price_custom", created: true });
    const create = calls.find((call) => call.method === "prices.create")!;
    expect(create.args[0]).toEqual({
      product: "prod_crew",
      unit_amount: 3900,
      currency: "usd",
      recurring: { interval: "month" },
      nickname: "Custom: Acme Shades",
      lookup_key: "company:org_1:crew:month:usd",
      transfer_lookup_key: true,
      metadata: { planKey: "crew:month:usd", tierKey: "crew", tenantId: "org_1" },
    });
    expect(create.args[1]).toEqual({ idempotencyKey: "company_price:org_1:crew:month:usd:3900" });
  });

  it("reuses the Price already made for the same amount (a double click, a lost cache)", async () => {
    const { c, calls } = fake([{ id: "price_old", unit_amount: 3900, currency: "usd", recurring: { interval: "month" }, product: "prod_crew" }]);
    expect(await ensureCompanyPrice(c, input)).toEqual({ priceId: "price_old", created: false });
    expect(calls.some((call) => call.method === "prices.create")).toBe(false);
  });

  it("a new amount is a new Price (Stripe Prices never change)", async () => {
    const { c } = fake([{ id: "price_old", unit_amount: 4900, currency: "usd", recurring: { interval: "month" }, product: "prod_crew" }]);
    expect((await ensureCompanyPrice(c, input)).created).toBe(true);
  });

  it("refuses a negative amount before calling Stripe", async () => {
    const { c, calls } = fake();
    await expect(ensureCompanyPrice(c, { ...input, unitAmountMinor: -1n })).rejects.toThrow(RangeError);
    expect(calls).toEqual([]);
  });
});

describe("repriceSubscriptionItem", () => {
  function fake(items: { id: string; price: string }[]) {
    const calls: Call[] = [];
    const sub = { id: "sub_1", items: { data: items.map((item) => ({ id: item.id, price: { id: item.price } })) } };
    const stripe = {
      subscriptions: {
        retrieve: async (...args: unknown[]) => (calls.push({ method: "retrieve", args }), sub),
        update: async (...args: unknown[]) => (calls.push({ method: "update", args }), { ...sub, updated: true }),
      },
    };
    return { c: client(stripe), calls };
  }

  it("swaps the item's Price from the next renewal: nothing charged or credited today", async () => {
    const { c, calls } = fake([{ id: "si_1", price: "price_list" }]);
    await repriceSubscriptionItem(c, { subscriptionId: "sub_1", newPriceId: "price_custom", idempotencyKey: "k" });
    expect(calls.find((call) => call.method === "update")!.args).toEqual([
      "sub_1",
      { items: [{ id: "si_1", price: "price_custom" }], proration_behavior: "none" },
      { idempotencyKey: "k" },
    ]);
  });

  it("already on it: no update", async () => {
    const { c, calls } = fake([{ id: "si_1", price: "price_custom" }]);
    await repriceSubscriptionItem(c, { subscriptionId: "sub_1", newPriceId: "price_custom", idempotencyKey: "k" });
    expect(calls.map((call) => call.method)).toEqual(["retrieve"]);
  });

  it("several items need the line's own", async () => {
    const { c } = fake([{ id: "si_1", price: "a" }, { id: "si_2", price: "b" }]);
    await expect(repriceSubscriptionItem(c, { subscriptionId: "sub_1", newPriceId: "x", idempotencyKey: "k" })).rejects.toThrow(/2 items/);
    await expect(repriceSubscriptionItem(c, { subscriptionId: "sub_1", itemId: "si_9", newPriceId: "x", idempotencyKey: "k" })).rejects.toThrow(/si_9/);
  });
});

describe("checkoutTrialEnd (K3: the free days carried to checkout)", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  const HOUR = 60 * 60 * 1000;

  it("the trial's end in unix seconds when it is more than 48 hours away", () => {
    const end = new Date(now.getTime() + 27 * 24 * HOUR);
    expect(checkoutTrialEnd(end, now)).toBe(Math.floor(end.getTime() / 1000));
  });

  it("null within 48 hours (Stripe's floor), when over, or with no trial", () => {
    expect(checkoutTrialEnd(new Date(now.getTime() + 48 * HOUR), now)).toBeNull();
    expect(checkoutTrialEnd(new Date(now.getTime() - HOUR), now)).toBeNull();
    expect(checkoutTrialEnd(null, now)).toBeNull();
  });
});

describe("lifetimeFromCheckoutSession (4e)", () => {
  const paid = {
    mode: "payment",
    payment_status: "paid",
    metadata: { purchase: "lifetime", tenantId: "org_1", planKey: "crew:once:usd", tierKey: "crew" },
    payment_intent: "pi_1",
    customer: { id: "cus_1" },
    amount_total: 99900,
    currency: "usd",
  } as unknown as Stripe.Checkout.Session;

  it("reads a paid lifetime checkout", () => {
    expect(lifetimeFromCheckoutSession(paid)).toEqual({
      tenantId: "org_1",
      planKey: "crew:once:usd",
      tierKey: "crew",
      paymentIntentId: "pi_1",
      // stripe 0.8 in-app checkout: the session's invoice, when it made one (none here).
      invoiceId: null,
      customerId: "cus_1",
      amountMinor: 99900n,
      currency: "usd",
    });
  });

  it("is null for anything else: unpaid, a subscription, a shop order, a missing tenant", () => {
    expect(lifetimeFromCheckoutSession({ ...paid, payment_status: "unpaid" } as Stripe.Checkout.Session)).toBeNull();
    expect(lifetimeFromCheckoutSession({ ...paid, mode: "subscription" } as Stripe.Checkout.Session)).toBeNull();
    expect(lifetimeFromCheckoutSession({ ...paid, metadata: { tenantId: "org_1", variantId: "v" } } as unknown as Stripe.Checkout.Session)).toBeNull();
    expect(lifetimeFromCheckoutSession({ ...paid, metadata: { purchase: "lifetime", planKey: "p", tierKey: "t" } } as unknown as Stripe.Checkout.Session)).toBeNull();
  });
});

describe("invoices as people read them (K6)", () => {
  const invoice = {
    id: "in_1",
    number: "SC-0001",
    status: "open",
    amount_paid: 0,
    amount_due: 4900,
    amount_remaining: 4900,
    total: 4900,
    currency: "usd",
    created: 1_766_000_000,
    hosted_invoice_url: "https://invoice.stripe.com/i/1",
    invoice_pdf: "https://pay.stripe.com/i/1/pdf",
  } as unknown as Stripe.Invoice;

  it("says the status in words, with what's paid, what's due, the page and the PDF", () => {
    expect(customerInvoice(invoice)).toEqual({
      id: "in_1",
      number: "SC-0001",
      status: "open",
      statusWords: "Due",
      amountPaidMinor: 0n,
      amountDueMinor: 4900n,
      totalMinor: 4900n,
      currency: "usd",
      createdAt: new Date(1_766_000_000 * 1000),
      hostedUrl: "https://invoice.stripe.com/i/1",
      pdfUrl: "https://pay.stripe.com/i/1/pdf",
    });
    expect(customerInvoice({ ...invoice, status: "paid" } as Stripe.Invoice).statusWords).toBe("Paid");
  });

  it("lists live from Stripe, drafts left out", async () => {
    const calls: Call[] = [];
    const c = client({
      invoices: {
        list: async (...args: unknown[]) => (calls.push({ method: "list", args }), { data: [invoice, { ...invoice, id: "in_d", status: "draft" }] }),
      },
    });
    const list = await listCustomerInvoices(c, { customerId: "cus_1", limit: 6 });
    expect(list.map((each) => each.id)).toEqual(["in_1"]);
    expect(calls[0]!.args[0]).toEqual({ customer: "cus_1", limit: 6 });
  });
});

describe("the dashboard link and test clocks (K7)", () => {
  it("links to test pages for a test key, live pages otherwise", () => {
    expect(stripeDashboardUrl("sk_test_abc", "customers/cus_1")).toBe("https://dashboard.stripe.com/test/customers/cus_1");
    expect(stripeDashboardUrl("rk_test_abc", "/customers/cus_1")).toBe("https://dashboard.stripe.com/test/customers/cus_1");
    expect(stripeDashboardUrl("sk_live_abc", "customers/cus_1")).toBe("https://dashboard.stripe.com/customers/cus_1");
    expect(isTestModeKey(undefined)).toBe(false);
  });

  it("test clocks need a test key AND a deployment that isn't production", () => {
    expect(testClocksAllowed({ secretKey: "sk_test_x", appEnv: "staging" })).toBe(true);
    expect(testClocksAllowed({ secretKey: "sk_test_x", appEnv: "production" })).toBe(false);
    expect(testClocksAllowed({ secretKey: "sk_live_x", appEnv: "staging" })).toBe(false);
    expect(testClocksAllowed({ secretKey: undefined, appEnv: "development" })).toBe(false);
  });

  it("makes a clock and a customer on it, stamped with the tenant; advances only forward", async () => {
    const calls: Call[] = [];
    let frozen = 1_766_000_000;
    const c = client({
      testHelpers: {
        testClocks: {
          create: async (...args: unknown[]) => (calls.push({ method: "clocks.create", args }), { id: "clock_1", frozen_time: frozen }),
          retrieve: async () => ({ id: "clock_1", frozen_time: frozen }),
          advance: async (...args: unknown[]) => {
            calls.push({ method: "clocks.advance", args });
            frozen = (args[1] as { frozen_time: number }).frozen_time;
            return { id: "clock_1", status: "advancing", frozen_time: frozen };
          },
        },
      },
      customers: { create: async (...args: unknown[]) => (calls.push({ method: "customers.create", args }), { id: "cus_clock" }) },
    });
    const made = await createTestClockCustomer(c, { tenantId: "org_1", name: "Acme", email: "o@acme.test", frozenTime: new Date(frozen * 1000) });
    expect(made).toEqual({ clockId: "clock_1", customerId: "cus_clock", frozenTime: new Date(frozen * 1000) });
    expect(calls.find((call) => call.method === "customers.create")!.args[0]).toEqual({
      test_clock: "clock_1",
      metadata: { tenantId: "org_1", testClock: "clock_1" },
      name: "Acme",
      email: "o@acme.test",
    });
    const later = new Date((frozen + 31 * 86400) * 1000);
    expect((await advanceTestClock(c, { clockId: "clock_1", to: later })).frozenTime).toEqual(later);
    await expect(advanceTestClock(c, { clockId: "clock_1", to: new Date(0) })).rejects.toThrow(/forward/);
  });
});

describe("the company's name on its Stripe customer (K4)", () => {
  function customers(found: { id: string; name: string | null } | null) {
    const calls: Call[] = [];
    const stripe = {
      customers: {
        search: async () => ({ data: found ? [{ ...found, metadata: { tenantId: "org_1" } }] : [] }),
        update: async (...args: unknown[]) => (calls.push({ method: "customers.update", args }), {}),
        create: async (...args: unknown[]) => (calls.push({ method: "customers.create", args }), { id: "cus_new" }),
      },
      subscriptions: { list: async () => ({ data: [] }) },
      checkout: { sessions: { list: async () => ({ data: [] }), expire: async () => ({}) } },
    };
    return { c: client(stripe), calls };
  }

  it("a new customer is made in the company's name, so invoices are billed to it", async () => {
    const { c, calls } = customers(null);
    await prepareCompanyCheckout(c, { tenantId: "org_1", knownCustomerId: null, email: "o@acme.test", name: " Acme Shades " });
    expect(calls.find((call) => call.method === "customers.create")!.args[0]).toEqual({
      metadata: { tenantId: "org_1" },
      email: "o@acme.test",
      name: "Acme Shades",
    });
  });

  it("a found customer with no name is given the company's; one with a name keeps it", async () => {
    const unnamed = customers({ id: "cus_1", name: null });
    expect(await resolveStripeCustomer(unnamed.c, { tenantId: "org_1", knownCustomerId: null, email: null, name: "Acme" })).toBe("cus_1");
    expect(unnamed.calls).toEqual([{ method: "customers.update", args: ["cus_1", { name: "Acme" }] }]);
    const named = customers({ id: "cus_1", name: "Acme Shades LLC" });
    await resolveStripeCustomer(named.c, { tenantId: "org_1", knownCustomerId: null, email: null, name: "Acme" });
    expect(named.calls).toEqual([]);
    // A read (create: false) never writes.
    const read = customers({ id: "cus_1", name: null });
    await resolveStripeCustomer(read.c, { tenantId: "org_1", knownCustomerId: null, email: null, name: "Acme", create: false });
    expect(read.calls).toEqual([]);
  });
});
