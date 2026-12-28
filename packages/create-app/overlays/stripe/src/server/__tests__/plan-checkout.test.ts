import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import type { Principal } from "__SCOPE__/auth";
import { users } from "__SCOPE__/auth/schema";
import { plans as planTable, subscriptions } from "__SCOPE__/billing/schema";
import { lifetimePurchases, liveLifetimePlan } from "__SCOPE__/billing/server";
import { createScaffoldContext } from "__SCOPE__/trpc";
import { db } from "@/db";
import { plans } from "@/plans";
import { seedPermissions } from "@/permissions/seed";
import { appRouter } from "@/server/routers/_app";
import { tenancy } from "@/server/tenancy";
import { createCallerFactory } from "@/server/trpc";
import { POST } from "../../../app/api/webhooks/stripe/route";

/**
 * A PLAN PAID FOR ON OUR OWN PAGE (create-app 0.48, the default): never
 * Stripe's hosted checkout, popup or portal. On this project's own schema,
 * routers and webhook route, with a stateful fake Stripe (no keys, no
 * network). This file swaps in a one-tier record sold monthly, yearly and
 * outright, so every rule is proved whatever src/plans.ts says:
 *
 *   trial       on the free trial: opening the page makes only a SetupIntent
 *               (no subscription, no plan, even with a card on file); once
 *               the card is saved the plan starts on the trial, once, first
 *               charged at its end (create-app 0.48.2)
 *   no trial    an incomplete subscription paid through its invoice's
 *               confirmation_secret; the return page mirrors it at once
 *   lifetime    a real invoice with one item, paid; recorded from
 *               invoice.paid with its PaymentIntent and invoice; the second
 *               event finds it recorded
 *   own price   a company's own price on all three
 *   one attempt a retry reuses; another choice cancels the old; a double
 *               click is one subscription
 *   card        "Update card": a SetupIntent, then the default for the
 *               customer and the live plan, a failed invoice paid with it
 *   refund      ends a plan bought outright ONLY for its own PaymentIntent
 *   Connect     a connected account's event is ignored by this endpoint
 *   opt-in      hosted checkout and the portal refuse unless opted in
 */
vi.mock("@/db", async () => {
  const { createAppPglite } = await import("@/test/pglite");
  return { db: (await createAppPglite()).db };
});

vi.mock("@/plans", async () => {
  const { definePlans } = await import("__SCOPE__/billing");
  return {
    plans: definePlans({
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
    }),
    HEADLINE_FEATURES: [],
    DEFAULT_CURRENCY: "usd",
  };
});

// The free trial a company is on, set per test (null: none). Nothing else of
// the plan check changes.
const standing = vi.hoisted(() => ({ trialUntil: null as Date | null }));
vi.mock("@/server/plan-gate", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/plan-gate")>();
  return {
    ...real,
    CHECKOUT_TRIAL_DAYS: 0,
    // On its trial until a date, or with no trial left (what the plan check
    // says otherwise depends on the project's BILLING_TRIAL_DAYS).
    planStandingOf: async (_tenantId: string) =>
      standing.trialUntil !== null
        ? { state: "trial", open: true, until: standing.trialUntil, tierKey: null }
        : { state: "none", open: false, until: null, tierKey: null },
  };
});

const SECRET = "whsec_test_plan_checkout_fixture";
vi.mock("@/env", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/env")>();
  return {
    ...real,
    env: new Proxy(real.env, {
      get: (target, key, receiver) =>
        key === "STRIPE_WEBHOOK_SECRET" ? SECRET : key === "LOG_LEVEL" ? "silent" : Reflect.get(target, key, receiver),
    }),
  };
});

// ---------------------------------------------------------------------------
// A stateful fake Stripe
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const NOW_S = Math.floor(Date.now() / 1000);
const fake = vi.hoisted(() => ({
  calls: [] as { method: string; args: unknown[] }[],
  client: null as unknown,
}));
// Signing only (generateTestHeaderString / constructEvent): no request is ever made with it.
const signer = new Stripe("sk_test_not_a_real_key_signing_only");

function fakeStripe() {
  const subs = new Map<string, Obj>();
  const prices = new Map<string, Obj>();
  const invoices = new Map<string, Obj>();
  const setupIntents = new Map<string, Obj>();
  const paymentIntents = new Map<string, Obj>();
  const customers = new Map<string, Obj>();
  const byKey = new Map<string, string>();
  let n = 0;
  // Shaped like Stripe's own ids (a prefix and a long tail).
  const id = (prefix: string) => `${prefix}_fixture${String(++n).padStart(6, "0")}`;
  const rec = (method: string, args: unknown[]) => fake.calls.push({ method, args });
  const keyOf = (options: unknown) => (options as { idempotencyKey?: string } | undefined)?.idempotencyKey ?? null;

  function intent(kind: "seti" | "pi", extra: Obj = {}): Obj {
    const intentId = id(kind);
    const made = { id: intentId, client_secret: `${intentId}_secret_fixture`, status: "requires_payment_method", metadata: {}, ...extra };
    (kind === "seti" ? setupIntents : paymentIntents).set(intentId, made);
    return made;
  }
  function view(sub: Obj): Obj {
    const copy = structuredClone(sub);
    if (sub["pending_setup_intent"]) copy["pending_setup_intent"] = structuredClone(setupIntents.get(sub["pending_setup_intent"] as string));
    if (sub["latest_invoice"]) copy["latest_invoice"] = structuredClone(invoices.get(sub["latest_invoice"] as string));
    return copy;
  }

  const api = {
    products: {
      update: async (...args: unknown[]) => ({ id: args[0] as string }),
      create: async (...args: unknown[]) => ({ id: `prod_${(args[0] as { metadata: { tierKey: string } }).metadata.tierKey}` }),
    },
    prices: {
      retrieve: async (...args: unknown[]) => structuredClone(prices.get(args[0] as string)),
      list: async (...args: unknown[]) => {
        const key = (args[0] as { lookup_keys: string[] }).lookup_keys[0]!;
        return { data: [...prices.values()].filter((p) => p["lookup_key"] === key) };
      },
      create: async (...args: unknown[]) => {
        rec("prices.create", args);
        const params = args[0] as Obj & { lookup_key: string; unit_amount: number; recurring?: { interval: string } };
        const price = { id: `price_${params.lookup_key}`, active: true, currency: "usd", ...params, recurring: params.recurring ?? null };
        prices.set(price.id, price);
        return price;
      },
    },
    customers: {
      search: async () => ({ data: [] }),
      create: async (...args: unknown[]) => {
        rec("customers.create", args);
        const tenantId = (args[0] as { metadata: { tenantId: string } }).metadata.tenantId;
        const customer = { id: `cus_${tenantId}`, metadata: { tenantId }, invoice_settings: { default_payment_method: null } };
        customers.set(customer.id, customer);
        return structuredClone(customer);
      },
      update: async (...args: unknown[]) => {
        rec("customers.update", args);
        const customer = customers.get(args[0] as string) ?? { id: args[0], invoice_settings: {} };
        const params = args[1] as { invoice_settings?: { default_payment_method?: string } };
        if (params.invoice_settings?.default_payment_method) {
          customer["invoice_settings"] = { default_payment_method: params.invoice_settings.default_payment_method };
        }
        customers.set(customer["id"] as string, customer);
        return structuredClone(customer);
      },
      retrieve: async (...args: unknown[]) => {
        const customer = structuredClone(customers.get(args[0] as string) ?? { id: args[0], invoice_settings: { default_payment_method: null } });
        const pm = (customer["invoice_settings"] as { default_payment_method: string | null }).default_payment_method;
        if (pm) {
          (customer["invoice_settings"] as Obj)["default_payment_method"] = { id: pm, type: "card", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 } };
        }
        return customer;
      },
    },
    subscriptions: {
      list: async (...args: unknown[]) => {
        const customer = (args[0] as { customer: string }).customer;
        return { data: [...subs.values()].filter((s) => s["customer"] === customer).map(view) };
      },
      retrieve: async (...args: unknown[]) => view(subs.get(args[0] as string)!),
      create: async (...args: unknown[]) => {
        rec("subscriptions.create", args);
        const key = keyOf(args[1]);
        if (key && byKey.has(key)) return view(subs.get(byKey.get(key)!)!);
        const params = args[0] as { customer: string; items: { price: string }[]; trial_end?: number; default_payment_method?: string; metadata: Record<string, string> };
        const price = prices.get(params.items[0]!.price)!;
        const subId = id("sub");
        const sub: Obj = {
          id: subId,
          object: "subscription",
          customer: params.customer,
          status: params.trial_end ? "trialing" : "incomplete",
          trial_end: params.trial_end ?? null,
          cancel_at_period_end: false,
          canceled_at: null,
          currency: "usd",
          default_payment_method: params.default_payment_method ?? null,
          metadata: params.metadata,
          pending_update: null,
          pending_setup_intent: null,
          latest_invoice: null,
          items: {
            data: [{ id: `si_${subId}`, price, quantity: 1, current_period_start: NOW_S, current_period_end: NOW_S + 30 * 86400, metadata: {} }],
            has_more: false,
          },
        };
        if (params.trial_end) {
          // Stripe makes a pending SetupIntent only when there's no card to use.
          if (!params.default_payment_method) sub["pending_setup_intent"] = intent("seti", { customer: params.customer })["id"];
        } else {
          const pi = intent("pi", { amount: price["unit_amount"], currency: "usd", customer: params.customer });
          const invoiceId = id("in");
          invoices.set(invoiceId, {
            id: invoiceId,
            status: "open",
            customer: params.customer,
            amount_due: price["unit_amount"],
            currency: "usd",
            metadata: {},
            parent: { subscription_details: { subscription: subId } },
            confirmation_secret: { client_secret: pi["client_secret"] },
            payments: { data: [{ payment: { payment_intent: pi["id"] } }] },
          });
          sub["latest_invoice"] = invoiceId;
        }
        subs.set(subId, sub);
        if (key) byKey.set(key, subId);
        return view(sub);
      },
      update: async (...args: unknown[]) => {
        rec("subscriptions.update", args);
        const sub = subs.get(args[0] as string)!;
        const params = args[1] as Obj & { metadata?: Obj };
        if (params.metadata) sub["metadata"] = { ...(sub["metadata"] as Obj), ...params.metadata };
        if (params["default_payment_method"]) sub["default_payment_method"] = params["default_payment_method"];
        return view(sub);
      },
      cancel: async (...args: unknown[]) => {
        rec("subscriptions.cancel", args);
        const sub = subs.get(args[0] as string)!;
        sub["status"] = "canceled";
        sub["canceled_at"] = NOW_S;
        return view(sub);
      },
    },
    setupIntents: {
      retrieve: async (...args: unknown[]) => structuredClone(setupIntents.get(args[0] as string)),
      update: async (...args: unknown[]) => {
        const si = setupIntents.get(args[0] as string)!;
        si["metadata"] = { ...(si["metadata"] as Obj), ...((args[1] as { metadata: Obj }).metadata ?? {}) };
        return structuredClone(si);
      },
      list: async (...args: unknown[]) => ({
        data: [...setupIntents.values()].filter((si) => si["customer"] === (args[0] as { customer: string }).customer).map((si) => structuredClone(si)),
      }),
      create: async (...args: unknown[]) => {
        rec("setupIntents.create", args);
        const key = keyOf(args[1]);
        if (key && byKey.has(key)) return structuredClone(setupIntents.get(byKey.get(key)!));
        const params = args[0] as { customer: string; metadata: Obj; payment_method_types?: string[] };
        const made = intent("seti", { customer: params.customer, metadata: params.metadata, payment_method_types: params.payment_method_types });
        if (key) byKey.set(key, made["id"] as string);
        return structuredClone(made);
      },
      cancel: async (...args: unknown[]) => {
        rec("setupIntents.cancel", args);
        const si = setupIntents.get(args[0] as string)!;
        si["status"] = "canceled";
        return structuredClone(si);
      },
    },
    paymentIntents: {
      retrieve: async (...args: unknown[]) => structuredClone(paymentIntents.get(args[0] as string)),
      update: async (...args: unknown[]) => {
        const pi = paymentIntents.get(args[0] as string)!;
        pi["metadata"] = { ...(pi["metadata"] as Obj), ...((args[1] as { metadata: Obj }).metadata ?? {}) };
        return structuredClone(pi);
      },
    },
    invoices: {
      list: async (...args: unknown[]) => {
        const params = args[0] as { customer?: string; subscription?: string; status?: string };
        return {
          data: [...invoices.values()]
            .filter((inv) => (params.customer ? inv["customer"] === params.customer : true))
            .filter((inv) => (params.subscription ? (inv["parent"] as { subscription_details?: { subscription?: string } } | undefined)?.subscription_details?.subscription === params.subscription : true))
            .filter((inv) => (params.status ? inv["status"] === params.status : true))
            .map((inv) => structuredClone(inv)),
        };
      },
      retrieve: async (...args: unknown[]) => structuredClone(invoices.get(args[0] as string)),
      create: async (...args: unknown[]) => {
        rec("invoices.create", args);
        const key = keyOf(args[1]);
        if (key && byKey.has(key)) return structuredClone(invoices.get(byKey.get(key)!));
        const params = args[0] as Obj & { customer: string };
        const invoiceId = id("in");
        invoices.set(invoiceId, { id: invoiceId, status: "draft", customer: params.customer, currency: params["currency"], metadata: params["metadata"], amount_due: 0, lines: { data: [] }, parent: null });
        if (key) byKey.set(key, invoiceId);
        return structuredClone(invoices.get(invoiceId));
      },
      finalizeInvoice: async (...args: unknown[]) => {
        rec("invoices.finalizeInvoice", args);
        const invoice = invoices.get(args[0] as string)!;
        if (invoice["status"] !== "draft") return structuredClone(invoice);
        const amount = (invoice["lines"] as { data: { amount: number }[] }).data.reduce((sum, line) => sum + line.amount, 0);
        const pi = intent("pi", { amount, currency: "usd", customer: invoice["customer"] });
        Object.assign(invoice, {
          status: "open",
          amount_due: amount,
          confirmation_secret: { client_secret: pi["client_secret"] },
          payments: { data: [{ payment: { payment_intent: pi["id"] } }] },
        });
        return structuredClone(invoice);
      },
      voidInvoice: async (...args: unknown[]) => (rec("invoices.voidInvoice", args), Object.assign(invoices.get(args[0] as string)!, { status: "void" })),
      del: async (...args: unknown[]) => (rec("invoices.del", args), invoices.delete(args[0] as string), { deleted: true }),
      pay: async (...args: unknown[]) => (rec("invoices.pay", args), Object.assign(invoices.get(args[0] as string)!, { status: "paid" })),
    },
    // Which invoice a PaymentIntent paid (stripe 0.8.1 asks, for a PaymentIntent
    // that carries none of our stamp: Stripe makes an invoice's own).
    invoicePayments: {
      list: async (...args: unknown[]) => {
        const intentId = (args[0] as { payment: { payment_intent: string } }).payment.payment_intent;
        const paid = [...invoices.values()].find(
          (inv) => (inv["payments"] as { data: { payment: { payment_intent: string } }[] } | undefined)?.data[0]?.payment.payment_intent === intentId,
        );
        return { data: paid ? [{ id: `inpay_${paid["id"] as string}`, invoice: paid["id"], payment: { type: "payment_intent", payment_intent: intentId } }] : [] };
      },
    },
    invoiceItems: {
      create: async (...args: unknown[]) => {
        rec("invoiceItems.create", args);
        const key = keyOf(args[1]);
        if (key && byKey.has(key)) return { id: byKey.get(key) };
        const params = args[0] as { invoice: string; pricing: { price: string } };
        const price = prices.get(params.pricing.price)!;
        (invoices.get(params.invoice)!["lines"] as { data: Obj[] }).data.push({ amount: price["unit_amount"], price });
        if (key) byKey.set(key, "ii");
        return { id: id("ii") };
      },
    },
    webhooks: signer.webhooks,
  };
  return {
    client: { appUrl: "https://app.test", apiVersion: "2026-08-26.dahlia", stripe: api },
    subs,
    prices,
    invoices,
    setupIntents,
    paymentIntents,
    customers,
  };
}

let world = fakeStripe();
vi.mock("@/server/stripe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/stripe")>()),
  get stripe() {
    return fake.client;
  },
}));

const createCaller = createCallerFactory(appRouter);

interface Owner {
  readonly principal: Principal;
  readonly tenantId: string;
}

async function owner(externalId: string): Promise<Owner> {
  const email = `${externalId}@pay.test`;
  const [row] = await db.insert(users).values({ externalId, email, displayName: email }).returning();
  if (!row) throw new Error("could not create the test person");
  await tenancy.provisionUser({ userId: row.id, email });
  let session = await tenancy.resolveSession({ userId: row.id });
  if (session.state !== "ready") {
    await tenancy.createCompany({ userId: row.id, name: `Acme ${externalId}`, requestKey: `pay-${row.id}`.slice(0, 64), purpose: "onboarding" });
    session = await tenancy.resolveSession({ userId: row.id });
  }
  if (session.state !== "ready") throw new Error(`no tenant for ${email}`);
  return { principal: { userId: row.id, externalId: `ext_${row.id}`, email }, tenantId: session.company.id };
}

async function staffAdmin(externalId: string) {
  const person = await owner(externalId);
  const { sql } = await import("drizzle-orm");
  await db.execute(sql`insert into principal_role (principal_id, scope, tenant_id, template_id)
    select ${person.principal.userId}, 'staff', '*', id from role_template where scope = 'staff' and key = 'admin' and tenant_id = '*'
    on conflict do nothing`);
  return createCaller(createScaffoldContext({ principal: person.principal }));
}

const callerFor = (o: Owner) => createCaller(createScaffoldContext({ principal: o.principal }));

async function rowOf(tenantId: string) {
  const rows = await db
    .select({ key: planTable.key, status: subscriptions.status, priceMinor: subscriptions.priceMinor, pi: subscriptions.stripePaymentIntentId, invoice: subscriptions.stripeInvoiceId })
    .from(subscriptions)
    .innerJoin(planTable, eq(planTable.id, subscriptions.planId))
    .where(eq(subscriptions.tenantId, tenantId));
  return rows;
}

/** Deliver one signed event to the webhook route, as Stripe would. */
async function deliver(type: string, object: Obj, extra: Obj = {}): Promise<Response> {
  const event = { id: `evt_${Math.random().toString(36).slice(2)}`, object: "event", type, created: Math.floor(Date.now() / 1000) + 1, livemode: false, api_version: "2026-08-26.dahlia", data: { object }, ...extra };
  const payload = JSON.stringify(event);
  const signature = signer.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return POST(new Request("https://app.test/api/webhooks/stripe", { method: "POST", body: payload, headers: { "stripe-signature": signature } }));
}

/** The person confirms in the Payment Element: Stripe marks the intent (and what hangs off it) done. */
function confirmPayment(intentId: string): void {
  const pi = world.paymentIntents.get(intentId)!;
  pi["status"] = "succeeded";
  pi["amount_received"] = pi["amount"];
  for (const invoice of world.invoices.values()) {
    const paidBy = (invoice["payments"] as { data: { payment: { payment_intent: string } }[] } | undefined)?.data[0]?.payment.payment_intent;
    if (paidBy !== intentId) continue;
    invoice["status"] = "paid";
    invoice["amount_paid"] = invoice["amount_due"];
    const subId = (invoice["parent"] as { subscription_details?: { subscription?: string } } | null)?.subscription_details?.subscription;
    if (subId) world.subs.get(subId)!["status"] = "active";
  }
}

function confirmSetup(intentId: string, paymentMethod = "pm_card_visa"): void {
  const si = world.setupIntents.get(intentId)!;
  si["status"] = "succeeded";
  si["payment_method"] = paymentMethod;
}

function secretOf(step: { readonly kind: string }): string {
  return (step as unknown as { clientSecret: string }).clientSecret;
}
function intentIdOf(secret: string): string {
  return secret.replace(/_secret_fixture$/, "");
}

beforeAll(async () => {
  await seedPermissions(db, { log: () => {} });
  world = fakeStripe();
  fake.client = world.client;
  for (const row of plans.rows) {
    const priceId = `price_${row.key}`;
    world.prices.set(priceId, {
      id: priceId,
      active: true,
      currency: row.currency,
      unit_amount: Number(row.priceMinor),
      recurring: row.interval === "once" ? null : { interval: row.interval },
      product: `prod_${row.tierKey}`,
      lookup_key: row.key,
      metadata: { planKey: row.key, tierKey: row.tierKey },
    });
    await db.insert(planTable).values({
      key: row.key,
      name: row.name,
      description: row.description,
      interval: row.interval,
      priceMinor: row.priceMinor,
      currency: row.currency,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      stripeProductId: `prod_${row.tierKey}`,
      stripePriceId: priceId,
    });
  }
});

beforeEach(() => {
  fake.calls.length = 0;
  standing.trialUntil = null;
});

const calls = (method: string) => fake.calls.filter((call) => call.method === method);

/** This company's subscriptions at Stripe. */
const subsOf = (o: Owner) => [...world.subs.values()].filter((s) => (s["metadata"] as Obj)["tenantId"] === o.tenantId);

describe("month or year, on our own page", () => {
  it("on the free trial: opening the checkout only saves a card (no subscription, no plan); the plan starts on the trial once the card is saved", async () => {
    const o = await owner("pay_trial");
    const until = new Date(Date.now() + 20 * 86_400_000);
    const trialEnd = Math.floor(until.getTime() / 1000);
    standing.trialUntil = until;
    const step = await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    expect(step).toMatchObject({ kind: "setup", amount: "$49.00", reused: false });
    if (step.kind !== "setup") return;
    expect(step.firstChargeOn).toBe(new Date(trialEnd * 1000).toISOString());
    // THE STAGING BUG (create-app 0.48.2): opening the page made a trialing
    // subscription the webhook mirrored as a real plan. Now nothing is made
    // but the SetupIntent, and nothing is mirrored.
    expect(calls("subscriptions.create")).toHaveLength(0);
    expect(subsOf(o)).toHaveLength(0);
    expect(await rowOf(o.tenantId)).toEqual([]);
    const setupId = intentIdOf(step.clientSecret);
    expect(world.setupIntents.get(setupId)).toMatchObject({
      customer: `cus_${o.tenantId}`,
      // Card only (create-app 0.48.1): the Payment Element offers no Cash App, Klarna or bank by default.
      payment_method_types: ["card"],
      metadata: { purpose: "plan_trial_card", tenantId: o.tenantId, trialPriceId: "price_crew:month:usd", trialEnd: String(trialEnd) },
    });
    expect(calls("checkout.sessions.create")).toHaveLength(0);
    expect(calls("invoices.pay")).toHaveLength(0);

    // The card is confirmed; the return page starts the plan at once, on that card.
    confirmSetup(setupId);
    const done = await callerFor(o).billing.finishCheckout({ tenantId: o.tenantId, intentId: setupId, clientSecret: step.clientSecret });
    expect(done).toMatchObject({ for: "plan", state: "done", title: "You're on Crew" });
    expect(done.body).toContain("nothing was charged today");
    expect(calls("subscriptions.create")).toHaveLength(1);
    expect(calls("subscriptions.create")[0]!.args[0]).toMatchObject({
      customer: `cus_${o.tenantId}`,
      items: [{ price: "price_crew:month:usd", quantity: 1 }],
      default_payment_method: "pm_card_visa",
      payment_settings: { save_default_payment_method: "on_subscription", payment_method_types: ["card"] },
      trial_end: trialEnd,
      metadata: { planKey: "crew", planRowKey: "crew:month:usd", tenantId: o.tenantId, trialSetupIntentId: setupId },
    });
    expect(world.customers.get(`cus_${o.tenantId}`)!["invoice_settings"]).toEqual({ default_payment_method: "pm_card_visa" });
    expect(await rowOf(o.tenantId)).toEqual([expect.objectContaining({ key: "crew:month:usd", status: "trialing" })]);

    // setup_intent.succeeded says the same thing again: still one plan.
    expect((await deliver("setup_intent.succeeded", world.setupIntents.get(setupId)!)).status).toBe(200);
    expect(calls("subscriptions.create")).toHaveLength(1);
    expect(subsOf(o)).toHaveLength(1);
    expect(await rowOf(o.tenantId)).toHaveLength(1);
  });

  it("a company with a card already on file that only opens the trial checkout is signed up to nothing, and can still buy outright", async () => {
    const o = await owner("pay_trial_card_on_file");
    standing.trialUntil = new Date(Date.now() + 20 * 86_400_000);
    const own = callerFor(o);
    const first = await own.billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    // A card the customer already has as its default (saved before): it used to be charged at the trial's end.
    world.customers.get(`cus_${o.tenantId}`)!["invoice_settings"] = { default_payment_method: "pm_saved_before" };
    await own.billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "year", currency: "usd" });
    expect(calls("subscriptions.create")).toHaveLength(0);
    expect(subsOf(o)).toHaveLength(0);
    expect(await rowOf(o.tenantId)).toEqual([]);
    expect(world.setupIntents.get(intentIdOf(secretOf(first)))!["status"]).toBe("canceled");

    // No plan, so buying outright isn't refused ("pays monthly or yearly now"); it cancels the trial card still waiting.
    standing.trialUntil = null;
    const once = await own.billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "once", currency: "usd" });
    expect(once).toMatchObject({ kind: "payment", amount: "$999.00" });
    const waiting = [...world.setupIntents.values()].filter(
      (si) => (si["metadata"] as Obj)["tenantId"] === o.tenantId && (si["metadata"] as Obj)["purpose"] === "plan_trial_card" && si["status"] === "requires_payment_method",
    );
    expect(waiting).toHaveLength(0);
  });

  it("a trial card saved when the company already has a plan starts no second one, and says so", async () => {
    const o = await owner("pay_trial_already");
    standing.trialUntil = new Date(Date.now() + 20 * 86_400_000);
    const step = await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    const setupId = intentIdOf(secretOf(step));
    // Meanwhile a plan went live at Stripe (staff, or another tab at the same moment).
    const live = await (world.client.stripe.subscriptions.create as (...args: unknown[]) => Promise<Obj>)(
      { customer: `cus_${o.tenantId}`, items: [{ price: "price_crew:year:usd" }], default_payment_method: "pm_other", metadata: { planKey: "crew", planRowKey: "crew:year:usd", tenantId: o.tenantId } },
      {},
    );
    world.subs.get(live["id"] as string)!["status"] = "active";
    const made = calls("subscriptions.create").length;

    confirmSetup(setupId, "pm_trial_card");
    const done = await callerFor(o).billing.finishCheckout({ tenantId: o.tenantId, intentId: setupId, clientSecret: secretOf(step) });
    expect(done).toMatchObject({ for: "plan", state: "done", title: "Your card is saved" });
    expect(done.body).toContain("already has a plan, so no second one was started");
    expect(calls("subscriptions.create")).toHaveLength(made);
    expect(subsOf(o).map((s) => s["id"])).toEqual([live["id"]]);
    // The card is the one that plan is charged on now.
    expect(world.subs.get(live["id"] as string)!["default_payment_method"]).toBe("pm_trial_card");
  });

  it("with no trial left: paid now through the invoice's confirmation_secret; the return page mirrors it before the webhook", async () => {
    const o = await owner("pay_now");
    const step = await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "year", currency: "usd" });
    expect(step).toMatchObject({ kind: "payment", amount: "$490.00" });
    expect((calls("subscriptions.create")[0]!.args[0] as Obj)["trial_end"]).toBeUndefined();
    const intentId = intentIdOf(secretOf(step));
    expect(world.paymentIntents.get(intentId)!["metadata"]).toMatchObject({ tenantId: o.tenantId, purpose: "plan_subscription" });

    confirmPayment(intentId);
    const done = await callerFor(o).billing.finishCheckout({ tenantId: o.tenantId, intentId, clientSecret: secretOf(step) });
    expect(done).toMatchObject({ for: "plan", state: "done", title: "You're on Crew" });
    expect(await rowOf(o.tenantId)).toEqual([expect.objectContaining({ key: "crew:year:usd", status: "active", priceMinor: 49000n })]);

    // The webhook's copy of the same payment books nothing (the mirror owns it).
    const response = await deliver("payment_intent.succeeded", world.paymentIntents.get(intentId)!);
    expect(response.status).toBe(200);
    expect(await rowOf(o.tenantId)).toHaveLength(1);

    // And now it pays: a second checkout is refused in words.
    await expect(callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" })).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("already pays for a plan"),
    });
  });

  it("a retry reuses the waiting attempt; another choice cancels it first; a double click is one subscription", async () => {
    const o = await owner("pay_retry");
    const own = callerFor(o);
    const input = { tenantId: o.tenantId, tierKey: "crew", interval: "month" as const, currency: "usd" };
    const [a, b] = await Promise.all([own.billing.startPlanCheckout(input), own.billing.startPlanCheckout(input)]);
    expect(secretOf(a)).toBe(secretOf(b));
    const again = await own.billing.startPlanCheckout(input);
    expect(again).toMatchObject({ reused: true });
    expect(secretOf(again)).toBe(secretOf(a));
    const mine = () => [...world.subs.values()].filter((s) => (s["metadata"] as Obj)["tenantId"] === o.tenantId);
    expect(mine()).toHaveLength(1);

    await own.billing.startPlanCheckout({ ...input, interval: "year" });
    expect(mine().map((s) => s["status"]).sort()).toEqual(["canceled", "incomplete"]);
    // The abandoned month's payment can no longer be confirmed against a live attempt.
    expect(mine().filter((s) => s["status"] === "incomplete")).toHaveLength(1);
  });

  it("finishCheckout reads the intent only with its own secret, and only for its own company", async () => {
    const o = await owner("pay_secret");
    const other = await owner("pay_secret_other");
    const step = await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    const intentId = intentIdOf(secretOf(step));
    await expect(callerFor(o).billing.finishCheckout({ tenantId: o.tenantId, intentId, clientSecret: `${secretOf(step)}x` })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(other).billing.finishCheckout({ tenantId: other.tenantId, intentId, clientSecret: secretOf(step) })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("a company's own price, on all three", () => {
  it("monthly, and outright: its own Stripe Price is what is charged", async () => {
    const admin = await staffAdmin("pay_admin_price");
    const o = await owner("pay_custom");
    await admin.billing.setCompanyPrice({ tenantId: o.tenantId, tierKey: "crew", interval: "month", amountMinor: 3900 });
    const month = await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    expect(month).toMatchObject({ kind: "payment", amount: "$39.00" });
    expect((calls("subscriptions.create")[0]!.args[0] as { items: { price: string }[] }).items[0]!.price).toBe(`price_company:${o.tenantId}:crew:month:usd`);

    const o2 = await owner("pay_custom_once");
    await admin.billing.setCompanyPrice({ tenantId: o2.tenantId, tierKey: "crew", interval: "once", amountMinor: 59900 });
    const made = calls("prices.create").at(-1)!.args[0] as Obj;
    expect(made["recurring"]).toBeUndefined();
    const once = await callerFor(o2).billing.startPlanCheckout({ tenantId: o2.tenantId, tierKey: "crew", interval: "once", currency: "usd" });
    expect(once).toMatchObject({ kind: "payment", amount: "$599.00" });
    expect((calls("invoiceItems.create").at(-1)!.args[0] as { pricing: { price: string } }).pricing.price).toBe(`price_company:${o2.tenantId}:crew:once:usd`);
  });

  it("on the trial: the first charge is its own price", async () => {
    const admin = await staffAdmin("pay_admin_trial");
    const o = await owner("pay_custom_trial");
    await admin.billing.setCompanyPrice({ tenantId: o.tenantId, tierKey: "crew", interval: "year", amountMinor: 39000 });
    standing.trialUntil = new Date(Date.now() + 10 * 86_400_000);
    expect(await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "year", currency: "usd" })).toMatchObject({ kind: "setup", amount: "$390.00" });
  });
});

describe("bought outright, on a real invoice", () => {
  it("an invoice with one item, paid; recorded from invoice.paid with its PaymentIntent and invoice; the other event finds it recorded", async () => {
    const o = await owner("pay_life");
    const step = await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "once", currency: "usd" });
    expect(step).toMatchObject({ kind: "payment", amount: "$999.00" });
    expect(calls("invoices.create")[0]!.args[0]).toMatchObject({ customer: `cus_${o.tenantId}`, auto_advance: false, collection_method: "charge_automatically", metadata: { purchase: "lifetime", tenantId: o.tenantId, planKey: "crew:once:usd" } });
    expect(calls("invoiceItems.create")).toHaveLength(1);
    expect(calls("checkout.sessions.create")).toHaveLength(0);
    const intentId = intentIdOf(secretOf(step));
    const invoiceId = [...world.invoices.values()].find((inv) => (inv["metadata"] as Obj)["tenantId"] === o.tenantId)!["id"] as string;

    // A retry before paying picks up the same invoice.
    expect(await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "once", currency: "usd" })).toMatchObject({ reused: true });
    expect(calls("invoices.create")).toHaveLength(1);

    confirmPayment(intentId);
    expect((await deliver("invoice.paid", world.invoices.get(invoiceId)!)).status).toBe(200);
    expect(await liveLifetimePlan(db, o.tenantId)).toMatchObject({ planKey: "crew:once:usd", stripePaymentIntentId: intentId, stripeInvoiceId: invoiceId });
    expect(await rowOf(o.tenantId)).toEqual([expect.objectContaining({ status: "active", priceMinor: 99900n, pi: intentId, invoice: invoiceId })]);

    // payment_intent.succeeded, and the return page: the same purchase, already recorded.
    expect((await deliver("payment_intent.succeeded", world.paymentIntents.get(intentId)!)).status).toBe(200);
    const done = await callerFor(o).billing.finishCheckout({ tenantId: o.tenantId, intentId, clientSecret: secretOf(step) });
    expect(done).toMatchObject({ for: "lifetime", state: "done", title: "It's yours for good" });
    expect(await lifetimePurchases(db, o.tenantId)).toHaveLength(1);
  });

  it("THE STAGING SHAPE (0.48.1): Stripe's own invoice PaymentIntent, none of our stamp, paid; the return page confirms it and records it", async () => {
    const o = await owner("pay_life_unstamped");
    const step = await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "once", currency: "usd" });
    expect(calls("invoices.create")[0]!.args[0]).toMatchObject({ payment_settings: { payment_method_types: ["card"] } });
    const intentId = intentIdOf(secretOf(step));
    const invoiceId = [...world.invoices.values()].find((inv) => (inv["metadata"] as Obj)["tenantId"] === o.tenantId)!["id"] as string;
    // As Stripe answered on staging: the PaymentIntent the invoice made carries no metadata of ours.
    world.paymentIntents.get(intentId)!["metadata"] = {};
    confirmPayment(intentId);

    const done = await callerFor(o).billing.finishCheckout({ tenantId: o.tenantId, intentId, clientSecret: secretOf(step) });
    expect(done).toMatchObject({ for: "lifetime", state: "done", title: "It's yours for good" });
    expect(done.body).toContain("$999.00");
    // Recorded at once, with both ids (as invoice.paid would), before any webhook.
    expect(await liveLifetimePlan(db, o.tenantId)).toMatchObject({ planKey: "crew:once:usd", stripePaymentIntentId: intentId, stripeInvoiceId: invoiceId });

    // Another company coming back with the same payment is still refused.
    const other = await owner("pay_life_unstamped_other");
    await expect(callerFor(other).billing.finishCheckout({ tenantId: other.tenantId, intentId, clientSecret: secretOf(step) })).rejects.toMatchObject({ code: "NOT_FOUND" });

    // And its refund ends it, found by the invoice the same way.
    await deliver("charge.refunded", { id: "ch_unstamped", object: "charge", refunded: true, payment_intent: intentId, metadata: {} });
    expect(await liveLifetimePlan(db, o.tenantId)).toBeNull();
  });

  it("when writing it here fails, the return page says the payment went through, never that it couldn't be found", async () => {
    const o = await owner("pay_life_writefail");
    const step = await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "once", currency: "usd" });
    const intentId = intentIdOf(secretOf(step));
    const invoice = [...world.invoices.values()].find((inv) => (inv["metadata"] as Obj)["tenantId"] === o.tenantId)!;
    confirmPayment(intentId);
    // Make recording it here throw (a plan row this project doesn't project), as a
    // database error or the webhook writing the same row at the same moment would.
    invoice["metadata"] = { ...(invoice["metadata"] as Obj), planKey: "crew:once:xyz" };
    const pi = world.paymentIntents.get(intentId)!;
    pi["metadata"] = { ...(pi["metadata"] as Obj), planKey: "crew:once:xyz" };
    const done = await callerFor(o).billing.finishCheckout({ tenantId: o.tenantId, intentId, clientSecret: secretOf(step) });
    expect(done).toMatchObject({ for: "lifetime", state: "done", title: "Your payment went through" });
    expect(done.body).toContain("within a minute");
  });

  it("a refund ends it ONLY when the refunded PaymentIntent is the one on its plan row", async () => {
    const o = await owner("pay_refund");
    const step = await callerFor(o).billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "once", currency: "usd" });
    const intentId = intentIdOf(secretOf(step));
    confirmPayment(intentId);
    await callerFor(o).billing.finishCheckout({ tenantId: o.tenantId, intentId, clientSecret: secretOf(step) });
    expect(await liveLifetimePlan(db, o.tenantId)).not.toBeNull();

    // A refund of some OTHER lifetime-stamped payment for this company: the plan stays.
    world.paymentIntents.set("pi_other_purchase", { id: "pi_other_purchase", status: "succeeded", metadata: { purchase: "lifetime", tenantId: o.tenantId, planKey: "crew:once:usd", tierKey: "crew" } });
    await deliver("charge.refunded", { id: "ch_other", object: "charge", refunded: true, payment_intent: "pi_other_purchase", metadata: {} });
    expect(await liveLifetimePlan(db, o.tenantId)).not.toBeNull();

    // A partial refund of its own payment: the plan stays.
    await deliver("charge.refunded", { id: "ch_part", object: "charge", refunded: false, payment_intent: intentId, metadata: {} });
    expect(await liveLifetimePlan(db, o.tenantId)).not.toBeNull();

    // The full refund of ITS payment: ended. A late redelivery of invoice.paid can't bring it back.
    await deliver("charge.refunded", { id: "ch_full", object: "charge", refunded: true, payment_intent: intentId, metadata: {} });
    expect(await liveLifetimePlan(db, o.tenantId)).toBeNull();
    const invoice = [...world.invoices.values()].find((inv) => (inv["metadata"] as Obj)["tenantId"] === o.tenantId)!;
    await deliver("invoice.paid", invoice);
    expect(await liveLifetimePlan(db, o.tenantId)).toBeNull();
    expect((await rowOf(o.tenantId)).map((row) => row.status)).toEqual(["canceled"]);
  });
});

describe("Update card, on our own page", () => {
  it("a SetupIntent; once saved it is the default for the customer and the plan, and a failed invoice is paid with it", async () => {
    const o = await owner("pay_card");
    const own = callerFor(o);
    // A plan, paid, whose next payment failed.
    const step = await own.billing.startPlanCheckout({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    const first = intentIdOf(secretOf(step));
    confirmPayment(first);
    await own.billing.finishCheckout({ tenantId: o.tenantId, intentId: first, clientSecret: secretOf(step) });
    const sub = [...world.subs.values()].find((s) => (s["metadata"] as Obj)["tenantId"] === o.tenantId)!;
    sub["status"] = "past_due";
    world.invoices.set("in_due", { id: "in_due", status: "open", customer: `cus_${o.tenantId}`, amount_due: 4900, currency: "usd", metadata: {}, parent: { subscription_details: { subscription: sub["id"] } } });

    expect(await own.billing.cardOnFile({ tenantId: o.tenantId })).toMatchObject({ status: "ok" });
    const start = await own.billing.startCardUpdate({ tenantId: o.tenantId });
    const setupId = intentIdOf(start.clientSecret);
    expect(world.setupIntents.get(setupId)).toMatchObject({ customer: `cus_${o.tenantId}`, metadata: { purpose: "card_update", tenantId: o.tenantId } });
    expect((calls("setupIntents.create").at(-1)!.args[0] as Obj)["usage"]).toBe("off_session");

    confirmSetup(setupId, "pm_new_card");
    const done = await own.billing.finishCheckout({ tenantId: o.tenantId, intentId: setupId, clientSecret: start.clientSecret });
    expect(done).toMatchObject({ for: "card", state: "done", title: "Your card is saved" });
    expect(done.body).toContain("has now been paid");
    expect(world.customers.get(`cus_${o.tenantId}`)!["invoice_settings"]).toEqual({ default_payment_method: "pm_new_card" });
    expect(sub["default_payment_method"]).toBe("pm_new_card");
    expect(calls("invoices.pay").map((call) => call.args)).toEqual([["in_due", { payment_method: "pm_new_card" }]]);
    expect(await own.billing.cardOnFile({ tenantId: o.tenantId })).toEqual({ status: "ok", card: { words: "Visa ending 4242, expires 12/2030" } });

    // setup_intent.succeeded says the same thing again: nothing new is paid.
    world.invoices.get("in_due")!["status"] = "paid";
    expect((await deliver("setup_intent.succeeded", world.setupIntents.get(setupId)!)).status).toBe(200);
    expect(calls("invoices.pay")).toHaveLength(1);
  });

  it("with no Stripe customer yet there's no card to change, in words", async () => {
    const o = await owner("pay_card_none");
    await expect(callerFor(o).billing.startCardUpdate({ tenantId: o.tenantId })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("Choose a plan first") });
  });
});

describe("the platform endpoint", () => {
  it("ignores a connected account's event: nothing is written", async () => {
    const o = await owner("pay_connect");
    const response = await deliver(
      "invoice.paid",
      { id: "in_connect", status: "paid", metadata: { purchase: "lifetime", tenantId: o.tenantId, planKey: "crew:once:usd", tierKey: "crew" }, customer: "cus_x", amount_paid: 99900, currency: "usd", parent: null },
      { account: "acct_dealer" },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ignored: true });
    expect(await liveLifetimePlan(db, o.tenantId)).toBeNull();
  });
});

describe("Stripe's hosted pages are opt-in only", () => {
  it("hosted checkout and the customer portal refuse by default, in words", async () => {
    const o = await owner("pay_hosted");
    const own = callerFor(o);
    await expect(own.billing.subscribeToPlan({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringContaining("own checkout page"),
    });
    await expect(own.billing.buyLifetime({ tenantId: o.tenantId, tierKey: "crew", currency: "usd" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(own.account.billingPortal({ tenantId: o.tenantId })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(calls("checkout.sessions.create")).toHaveLength(0);
  });
});
