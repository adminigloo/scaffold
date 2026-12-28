import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import type { StripeClient } from "../client.js";
import { ensureCompanyPrice, lifetimeFromCheckoutSession } from "../company-billing.js";
import {
  applyDefaultPaymentMethod,
  cardOnFile,
  hadPlanAtStripe,
  isPendingPlanSubscription,
  lifetimeFromInvoice,
  lifetimeFromPaymentIntent,
  PlanCheckoutError,
  PLATFORM_WEBHOOK_EVENT_TYPES,
  purposeOf,
  readReturnedIntent,
  startCardUpdate,
  startLifetimeInvoice,
  startPlanSubscription,
  subscribeFromTrialCard,
} from "../plan-checkout.js";
import { SUBSCRIPTION_EVENT_TYPES } from "../subscription.js";

/**
 * STRIPE 0.8, IN-APP CHECKOUT: a plan bought on the app's own page. A
 * stateful fake Stripe (subscriptions, invoices, intents kept in maps, every
 * call recorded) proves the calls, the one-attempt-at-a-time rule and the
 * idempotency keys. No network, no keys.
 */

type Call = { method: string; args: unknown[] };
type Obj = Record<string, unknown>;

const TRIAL_END = 1_900_000_000;

/**
 * `listPayments: false` is the shape Stripe answered on staging (2026-12-24):
 * a finalized invoice whose `payments` list doesn't name its PaymentIntent.
 */
function fakeStripe(opts: { readonly listPayments?: boolean } = {}) {
  const listPayments = opts.listPayments ?? true;
  const calls: Call[] = [];
  const subs = new Map<string, Obj>();
  const invoices = new Map<string, Obj>();
  const setupIntents = new Map<string, Obj>();
  const paymentIntents = new Map<string, Obj>();
  const byKey = new Map<string, Obj>();
  /** A SetupIntent's idempotency key: the parameters it was first sent with, and Stripe's first answer. */
  const setupKeys = new Map<string, { params: string; response: Obj }>();
  /** Which invoice each PaymentIntent pays (what Stripe's invoicePayments.list answers). */
  const paidBy = new Map<string, string>();
  let n = 0;
  const id = (prefix: string) => `${prefix}_${++n}`;
  const rec = (method: string, args: unknown[]) => calls.push({ method, args });

  function newIntent(kind: "seti" | "pi", extra: Obj = {}): Obj {
    const intentId = id(kind);
    const intent = { id: intentId, client_secret: `${intentId}_secret_x`, status: kind === "seti" ? "requires_payment_method" : "requires_payment_method", metadata: {}, ...extra };
    (kind === "seti" ? setupIntents : paymentIntents).set(intentId, intent);
    return intent;
  }

  function subscriptionView(sub: Obj): Obj {
    const copy = structuredClone(sub);
    const pending = sub["pending_setup_intent"] as string | null;
    if (pending) copy["pending_setup_intent"] = structuredClone(setupIntents.get(pending));
    const invoiceId = sub["latest_invoice"] as string | null;
    if (invoiceId) copy["latest_invoice"] = structuredClone(invoices.get(invoiceId));
    return copy;
  }

  const stripe = {
    subscriptions: {
      list: async (...args: unknown[]) => (rec("subscriptions.list", args), { data: [...subs.values()].map(subscriptionView) }),
      retrieve: async (...args: unknown[]) => (rec("subscriptions.retrieve", args), subscriptionView(subs.get(args[0] as string)!)),
      create: async (...args: unknown[]) => {
        rec("subscriptions.create", args);
        const params = args[0] as Obj & { items: { price: string }[]; trial_end?: number; metadata: Record<string, string> };
        const key = (args[1] as { idempotencyKey: string }).idempotencyKey;
        const replay = byKey.get(key);
        if (replay) return subscriptionView(subs.get(replay["id"] as string) ?? replay);
        const subId = id("sub");
        const card = (params["default_payment_method"] as string | undefined) ?? null;
        const sub: Obj = {
          id: subId,
          customer: params["customer"],
          status: params.trial_end ? "trialing" : "incomplete",
          trial_end: params.trial_end ?? null,
          default_payment_method: card,
          metadata: params.metadata,
          items: { data: [{ id: id("si"), price: { id: params.items[0]!.price } }] },
          pending_setup_intent: null,
          latest_invoice: null,
        };
        if (params.trial_end) {
          // Stripe makes a pending SetupIntent only when there's no card to use.
          if (card === null) sub["pending_setup_intent"] = newIntent("seti")["id"];
        } else if (card !== null && params["payment_behavior"] === "allow_incomplete") {
          // Charged to the card it was given, at once.
          sub["status"] = "active";
        } else {
          const intent = newIntent("pi");
          const invoiceId = id("in");
          invoices.set(invoiceId, {
            id: invoiceId,
            status: "open",
            amount_due: 4900,
            currency: "usd",
            metadata: {},
            confirmation_secret: { client_secret: intent["client_secret"] },
            payments: { data: [{ payment: { payment_intent: intent["id"] } }] },
          });
          sub["latest_invoice"] = invoiceId;
        }
        subs.set(subId, sub);
        byKey.set(key, sub);
        return subscriptionView(sub);
      },
      cancel: async (...args: unknown[]) => {
        rec("subscriptions.cancel", args);
        const sub = subs.get(args[0] as string)!;
        sub["status"] = "canceled";
        return subscriptionView(sub);
      },
      update: async (...args: unknown[]) => {
        rec("subscriptions.update", args);
        const sub = subs.get(args[0] as string)!;
        Object.assign(sub, args[1] as Obj);
        return subscriptionView(sub);
      },
    },
    setupIntents: {
      retrieve: async (...args: unknown[]) => structuredClone(setupIntents.get(args[0] as string)),
      update: async (...args: unknown[]) => {
        rec("setupIntents.update", args);
        Object.assign(setupIntents.get(args[0] as string)!, args[1] as Obj);
        return structuredClone(setupIntents.get(args[0] as string));
      },
      list: async (...args: unknown[]) => (rec("setupIntents.list", args), { data: [...setupIntents.values()].map((v) => structuredClone(v)) }),
      create: async (...args: unknown[]) => {
        rec("setupIntents.create", args);
        const params = args[0] as Obj;
        const key = (args[1] as { idempotencyKey?: string } | undefined)?.idempotencyKey;
        // Stripe replays the FIRST response for a key (not the intent as it is
        // now), and refuses the same key with other parameters.
        const replay = key ? setupKeys.get(key) : undefined;
        if (replay) {
          if (replay.params !== JSON.stringify(params)) throw Object.assign(new Error("Keys for idempotent requests can only be used with the same parameters"), { type: "idempotency_error" });
          return structuredClone(replay.response);
        }
        const made = newIntent("seti", { customer: params["customer"], metadata: params["metadata"], payment_method_types: params["payment_method_types"] });
        if (key) setupKeys.set(key, { params: JSON.stringify(params), response: structuredClone(made) });
        return structuredClone(made);
      },
      cancel: async (...args: unknown[]) => {
        rec("setupIntents.cancel", args);
        const intent = setupIntents.get(args[0] as string)!;
        intent["status"] = "canceled";
        return structuredClone(intent);
      },
    },
    paymentIntents: {
      retrieve: async (...args: unknown[]) => structuredClone(paymentIntents.get(args[0] as string)),
      update: async (...args: unknown[]) => {
        rec("paymentIntents.update", args);
        Object.assign(paymentIntents.get(args[0] as string)!, args[1] as Obj);
        return structuredClone(paymentIntents.get(args[0] as string));
      },
    },
    invoices: {
      list: async (...args: unknown[]) => {
        rec("invoices.list", args);
        const params = args[0] as { subscription?: string; status?: string };
        const all = [...invoices.values()].filter((inv) => (params.status ? inv["status"] === params.status : true));
        return { data: all.map((v) => structuredClone(v)) };
      },
      retrieve: async (...args: unknown[]) => structuredClone(invoices.get(args[0] as string)),
      create: async (...args: unknown[]) => {
        rec("invoices.create", args);
        const key = (args[1] as { idempotencyKey: string }).idempotencyKey;
        const replay = byKey.get(key);
        if (replay) return structuredClone(invoices.get(replay["id"] as string) ?? replay);
        const invoiceId = id("in");
        const params = args[0] as Obj;
        const invoice = { id: invoiceId, status: "draft", currency: params["currency"], metadata: params["metadata"], amount_due: 0, lines: { data: [] as Obj[] } };
        invoices.set(invoiceId, invoice);
        byKey.set(key, invoice);
        return structuredClone(invoice);
      },
      finalizeInvoice: async (...args: unknown[]) => {
        rec("invoices.finalizeInvoice", args);
        const key = (args[2] as { idempotencyKey: string }).idempotencyKey;
        if (byKey.has(key)) return structuredClone(invoices.get(args[0] as string));
        byKey.set(key, {});
        const invoice = invoices.get(args[0] as string)!;
        const intent = newIntent("pi");
        Object.assign(invoice, {
          status: "open",
          amount_due: (invoice["lines"] as { data: Obj[] }).data.length * 99900,
          confirmation_secret: { client_secret: intent["client_secret"] },
          payments: { data: listPayments ? [{ payment: { type: "payment_intent", payment_intent: intent["id"] } }] : [] },
        });
        paidBy.set(intent["id"] as string, invoice["id"] as string);
        return structuredClone(invoice);
      },
      voidInvoice: async (...args: unknown[]) => {
        rec("invoices.voidInvoice", args);
        invoices.get(args[0] as string)!["status"] = "void";
        return structuredClone(invoices.get(args[0] as string));
      },
      del: async (...args: unknown[]) => (rec("invoices.del", args), invoices.delete(args[0] as string), { deleted: true }),
      pay: async (...args: unknown[]) => {
        rec("invoices.pay", args);
        invoices.get(args[0] as string)!["status"] = "paid";
        return structuredClone(invoices.get(args[0] as string));
      },
    },
    invoicePayments: {
      list: async (...args: unknown[]) => {
        rec("invoicePayments.list", args);
        const intentId = (args[0] as { payment: { payment_intent: string } }).payment.payment_intent;
        const invoiceId = paidBy.get(intentId);
        return { data: invoiceId ? [{ id: `inpay_${invoiceId}`, invoice: invoiceId, payment: { type: "payment_intent", payment_intent: intentId } }] : [] };
      },
    },
    invoiceItems: {
      create: async (...args: unknown[]) => {
        rec("invoiceItems.create", args);
        // Stripe replays a request made again under the same idempotency key.
        const key = (args[1] as { idempotencyKey: string }).idempotencyKey;
        if (byKey.has(key)) return byKey.get(key);
        byKey.set(key, { id: `ii_for_${key}` });
        const params = args[0] as { invoice: string };
        (invoices.get(params.invoice)!["lines"] as { data: Obj[] }).data.push({ id: id("il") });
        return { id: id("ii") };
      },
    },
    customers: {
      update: async (...args: unknown[]) => (rec("customers.update", args), {}),
      retrieve: async (...args: unknown[]) => (rec("customers.retrieve", args), customer),
    },
  };
  let customer: Obj = { id: "cus_1", invoice_settings: { default_payment_method: null } };
  return {
    client: { stripe: stripe as unknown as Stripe, appUrl: "https://app.test", apiVersion: "2026-08-26.dahlia" } as StripeClient,
    calls,
    subs,
    invoices,
    setupIntents,
    paymentIntents,
    setCustomer: (value: Obj) => {
      customer = value;
    },
    called: (method: string) => calls.filter((call) => call.method === method),
  };
}

const base = {
  customerId: "cus_1",
  tenantId: "org_1",
  priceId: "price_month",
  metadata: { planKey: "crew", planRowKey: "crew:month:usd", planLine: "default", userId: "u_1" },
};

describe("startPlanSubscription: month or year on our own page", () => {
  it("with no trial left: an incomplete subscription paid now through latest_invoice.confirmation_secret", async () => {
    const f = fakeStripe();
    const step = await startPlanSubscription(f.client, { ...base, trialEnd: null });
    expect(step).toMatchObject({ kind: "payment", amountDueMinor: 4900n, currency: "usd", reused: false });
    if (step.kind !== "payment") return;
    expect(step.clientSecret).toMatch(/^pi_\d+_secret/);
    const params = f.called("subscriptions.create")[0]!.args[0] as Obj;
    expect(params["trial_end"]).toBeUndefined();
    expect(params["expand"]).toEqual(expect.arrayContaining(["latest_invoice.confirmation_secret", "latest_invoice.payments"]));
    // Its PaymentIntent is stamped: the webhook leaves it to the mirror, never books a shop order.
    expect(f.paymentIntents.get(step.intentId!)!["metadata"]).toEqual({ tenantId: "org_1", purpose: "plan_subscription", subscriptionId: step.subscriptionId });
  });

  it("a retry (reload, Back, a second tab) reuses the attempt already waiting: no second subscription", async () => {
    const f = fakeStripe();
    const first = await startPlanSubscription(f.client, { ...base, trialEnd: null });
    const again = await startPlanSubscription(f.client, { ...base, trialEnd: null });
    expect(again).toMatchObject({ kind: "payment", reused: true, subscriptionId: (first as { subscriptionId: string }).subscriptionId });
    expect((again as { clientSecret: string }).clientSecret).toBe((first as { clientSecret: string }).clientSecret);
    expect(f.called("subscriptions.create")).toHaveLength(1);
    expect(f.called("subscriptions.cancel")).toHaveLength(0);
  });

  it("a double click sends one idempotency key, so Stripe makes one subscription", async () => {
    const f = fakeStripe();
    const [a, b] = await Promise.all([
      startPlanSubscription(f.client, { ...base, trialEnd: null }),
      startPlanSubscription(f.client, { ...base, trialEnd: null }),
    ]);
    const keys = f.called("subscriptions.create").map((call) => (call.args[1] as { idempotencyKey: string }).idempotencyKey);
    expect(new Set(keys).size).toBe(1);
    expect(f.subs.size).toBe(1);
    expect((a as { subscriptionId: string }).subscriptionId).toBe((b as { subscriptionId: string }).subscriptionId);
  });

  it("choosing something else cancels the abandoned attempt first; coming back makes a fresh one, never the dead one", async () => {
    const f = fakeStripe();
    const month = await startPlanSubscription(f.client, { ...base, trialEnd: null });
    const year = await startPlanSubscription(f.client, { ...base, priceId: "price_year", trialEnd: null });
    expect(f.subs.get((month as { subscriptionId: string }).subscriptionId)!["status"]).toBe("canceled");
    const monthAgain = await startPlanSubscription(f.client, { ...base, trialEnd: null });
    expect(f.subs.get((year as { subscriptionId: string }).subscriptionId)!["status"]).toBe("canceled");
    const ids = [month, year, monthAgain].map((step) => (step as { subscriptionId: string }).subscriptionId);
    expect(new Set(ids).size).toBe(3);
    expect(f.subs.get(ids[2]!)!["status"]).toBe("incomplete");
    // Exactly one attempt can be paid.
    expect([...f.subs.values()].filter((sub) => sub["status"] === "incomplete")).toHaveLength(1);
  });

  it("an abandoned attempt never counts as having had a plan; a paid one does", async () => {
    const f = fakeStripe();
    await startPlanSubscription(f.client, { ...base, trialEnd: null });
    await startPlanSubscription(f.client, { ...base, priceId: "price_year", trialEnd: null });
    expect(await hadPlanAtStripe(f.client, { customerId: "cus_1", tenantId: "org_1" })).toBe(false);
    const paid = [...f.subs.values()].find((sub) => sub["status"] === "incomplete")!;
    paid["status"] = "active";
    expect(await hadPlanAtStripe(f.client, { customerId: "cus_1", tenantId: "org_1" })).toBe(true);
  });

  it("refuses a company already paying (Stripe's word, before your webhook lands), in plain words", async () => {
    const f = fakeStripe();
    f.subs.set("sub_live", { id: "sub_live", status: "active", metadata: { tenantId: "org_1" }, items: { data: [] }, default_payment_method: "pm_1", pending_setup_intent: null });
    await expect(startPlanSubscription(f.client, { ...base, trialEnd: null })).rejects.toThrow(PlanCheckoutError);
    await expect(startPlanSubscription(f.client, { ...base, trialEnd: null })).rejects.toThrow(/already pay for a plan/);
    f.subs.get("sub_live")!["status"] = "past_due";
    await expect(startPlanSubscription(f.client, { ...base, trialEnd: null })).rejects.toThrow(/Update your card/);
    expect(f.called("subscriptions.create")).toHaveLength(0);
  });

  it("a trial whose card was saved is a plan; one still waiting for its card is a pending attempt", () => {
    const waiting = { status: "trialing", default_payment_method: null, pending_setup_intent: { status: "requires_payment_method" } } as unknown as Stripe.Subscription;
    const carded = { status: "trialing", default_payment_method: "pm_1", pending_setup_intent: null } as unknown as Stripe.Subscription;
    expect(isPendingPlanSubscription(waiting)).toBe(true);
    expect(isPendingPlanSubscription(carded)).toBe(false);
    expect(isPendingPlanSubscription({ status: "incomplete" } as Stripe.Subscription)).toBe(true);
    expect(isPendingPlanSubscription({ status: "active" } as Stripe.Subscription)).toBe(false);
  });

  it("another company's subscription on the same customer is never touched", async () => {
    const f = fakeStripe();
    f.subs.set("sub_other", { id: "sub_other", status: "incomplete", metadata: { tenantId: "org_2" }, items: { data: [] }, default_payment_method: null, pending_setup_intent: null });
    await startPlanSubscription(f.client, { ...base, trialEnd: null });
    expect(f.called("subscriptions.cancel")).toHaveLength(0);
  });
});

/**
 * STRIPE 0.9, THE STAGING BUG: a trial checkout used to CREATE a trialing
 * subscription the moment the page opened. The webhook mirrored it as a real
 * plan, and a customer that already had a default card was signed up and
 * charged at the trial's end without typing anything. Now the page makes only
 * a SetupIntent; the subscription is made once the card is saved.
 */
const trial = { ...base, trialEnd: TRIAL_END };
const lifetimeInput = {
  customerId: "cus_1",
  tenantId: "org_1",
  priceId: "price_once",
  amountMinor: 99900n,
  currency: "usd",
  planKey: "crew:once:usd",
  tierKey: "crew",
  userId: "u_1",
  description: "Crew, paid once",
  recordedInvoiceIds: [] as string[],
};

type SetupStep = Extract<Awaited<ReturnType<typeof startPlanSubscription>>, { kind: "setup" }>;
async function openTrial(f: ReturnType<typeof fakeStripe>, input: Parameters<typeof startPlanSubscription>[1] = trial): Promise<SetupStep> {
  const step = await startPlanSubscription(f.client, input);
  if (step.kind !== "setup") throw new Error(`expected a setup step, got ${step.kind}`);
  return step;
}
const waitingTrialCards = (f: ReturnType<typeof fakeStripe>) =>
  [...f.setupIntents.values()].filter((si) => (si["metadata"] as Obj)["purpose"] === "plan_trial_card" && si["status"] === "requires_payment_method");

describe("during the free trial: the card first, the subscription only once it is saved", () => {
  it("opening the checkout makes a SetupIntent and NO subscription; nothing is charged", async () => {
    const f = fakeStripe();
    const step = await openTrial(f);
    expect(step).toMatchObject({ kind: "setup", subscriptionId: null, reused: false, firstChargeAt: new Date(TRIAL_END * 1000) });
    expect(step.clientSecret).toMatch(/^seti_\d+_secret/);
    expect(f.called("subscriptions.create")).toHaveLength(0);
    expect(f.subs.size).toBe(0);
    const [params, options] = f.called("setupIntents.create")[0]!.args as [Obj, { idempotencyKey: string }];
    expect(params).toEqual({
      customer: "cus_1",
      usage: "off_session",
      payment_method_types: ["card"],
      // What the subscription will need, carried until the card is saved.
      metadata: { purpose: "plan_trial_card", tenantId: "org_1", trialPriceId: "price_month", trialEnd: String(TRIAL_END), planMetadata: JSON.stringify(base.metadata) },
    });
    expect(options.idempotencyKey).toBe(`plan_trial_setup:org_1:price_month:${TRIAL_END}:0`);
    expect(f.called("paymentIntents.update")).toHaveLength(0);
    expect(await hadPlanAtStripe(f.client, { customerId: "cus_1", tenantId: "org_1" })).toBe(false);
  });

  it("a customer WITH a default card who only opens the page gets no subscription, so nothing is charged when the trial ends", async () => {
    const f = fakeStripe();
    f.setCustomer({ id: "cus_1", invoice_settings: { default_payment_method: "pm_saved" } });
    await openTrial(f);
    await openTrial(f);
    await openTrial(f, { ...trial, priceId: "price_year" });
    expect(f.called("subscriptions.create")).toHaveLength(0);
    expect(f.subs.size).toBe(0);
    expect(f.called("customers.update")).toHaveLength(0);
  });

  it("a second open reuses the waiting SetupIntent; a double click makes one", async () => {
    const f = fakeStripe();
    const [a, b] = await Promise.all([openTrial(f), openTrial(f)]);
    expect(b.intentId).toBe(a.intentId);
    expect(f.setupIntents.size).toBe(1);
    expect(new Set(f.called("setupIntents.create").map((call) => (call.args[1] as { idempotencyKey: string }).idempotencyKey)).size).toBe(1);
    const again = await openTrial(f);
    expect(again).toMatchObject({ reused: true, intentId: a.intentId, clientSecret: a.clientSecret, subscriptionId: null });
    expect(f.called("setupIntents.create")).toHaveLength(2);
    expect(f.called("setupIntents.cancel")).toHaveLength(0);
  });

  it("another plan, or a moved trial end, cancels the waiting SetupIntent first; coming back makes a fresh one, never the dead one", async () => {
    const f = fakeStripe();
    const month = await openTrial(f);
    const year = await openTrial(f, { ...trial, priceId: "price_year" });
    expect(f.setupIntents.get(month.intentId)!["status"]).toBe("canceled");
    expect(year).toMatchObject({ reused: false });
    expect(year.intentId).not.toBe(month.intentId);
    expect((f.setupIntents.get(year.intentId)!["metadata"] as Obj)["trialPriceId"]).toBe("price_year");

    const moved = await openTrial(f, { ...trial, priceId: "price_year", trialEnd: TRIAL_END + 86_400 });
    expect(f.setupIntents.get(year.intentId)!["status"]).toBe("canceled");
    expect(moved.firstChargeAt).toEqual(new Date((TRIAL_END + 86_400) * 1000));

    const monthAgain = await openTrial(f);
    expect(new Set([month.intentId, year.intentId, moved.intentId, monthAgain.intentId]).size).toBe(4);
    expect((f.called("setupIntents.create").at(-1)!.args[1] as { idempotencyKey: string }).idempotencyKey).toBe(`plan_trial_setup:org_1:price_month:${TRIAL_END}:3`);
    // Exactly one card can be saved for a plan.
    expect(waitingTrialCards(f).map((si) => si["id"])).toEqual([monthAgain.intentId]);
    expect(f.called("subscriptions.create")).toHaveLength(0);
  });

  it("two people opening the same plan at once each get one (Stripe refuses one key with other parameters)", async () => {
    const f = fakeStripe();
    const [a, b] = await Promise.all([openTrial(f), openTrial(f, { ...trial, metadata: { ...base.metadata, userId: "u_2" } })]);
    expect(a.intentId).not.toBe(b.intentId);
    expect(f.setupIntents.size).toBe(2);
  });

  it("every pending plan subscription is cancelled: a trial attempt never reuses one (one made before 0.9 included)", async () => {
    const f = fakeStripe();
    f.setupIntents.set("seti_old", { id: "seti_old", status: "requires_payment_method", client_secret: "seti_old_secret_x", metadata: { purpose: "plan_trial_card", tenantId: "org_1", subscriptionId: "sub_old" } });
    f.subs.set("sub_old", { id: "sub_old", status: "trialing", trial_end: TRIAL_END, default_payment_method: null, pending_setup_intent: "seti_old", metadata: { tenantId: "org_1" }, items: { data: [{ price: { id: "price_month" } }] } });
    f.subs.set("sub_unpaid", { id: "sub_unpaid", status: "incomplete", default_payment_method: null, pending_setup_intent: null, metadata: { tenantId: "org_1" }, items: { data: [{ price: { id: "price_month" } }] } });
    const step = await openTrial(f);
    expect(step).toMatchObject({ subscriptionId: null, reused: false });
    expect(f.subs.get("sub_old")!["status"]).toBe("canceled");
    expect(f.subs.get("sub_unpaid")!["status"]).toBe("canceled");
    expect(f.called("subscriptions.create")).toHaveLength(0);
  });

  it("refuses plan metadata longer than Stripe keeps in one value, in words", async () => {
    const f = fakeStripe();
    await expect(openTrial(f, { ...trial, metadata: { note: "x".repeat(500) } })).rejects.toThrow(/at most 500/);
    expect(f.called("setupIntents.create")).toHaveLength(0);
  });

  it("paying now, or buying outright, cancels a trial card still waiting, so a card saved later in another tab can't start a second plan", async () => {
    const f = fakeStripe();
    const waiting = await openTrial(f);
    const cardUpdate = await startCardUpdate(f.client, { customerId: "cus_1", tenantId: "org_1", userId: "u_1" });
    const otherCompany = await openTrial(f, { ...trial, tenantId: "org_2" });
    await startPlanSubscription(f.client, { ...base, trialEnd: null });
    expect(f.setupIntents.get(waiting.intentId)!["status"]).toBe("canceled");
    // A card update, and another company's trial card, are never touched.
    expect(f.setupIntents.get(cardUpdate.intentId)!["status"]).toBe("requires_payment_method");
    expect(f.setupIntents.get(otherCompany.intentId)!["status"]).toBe("requires_payment_method");

    const g = fakeStripe();
    const before = await openTrial(g);
    await startLifetimeInvoice(g.client, lifetimeInput);
    expect(g.setupIntents.get(before.intentId)!["status"]).toBe("canceled");
    expect(waitingTrialCards(g)).toHaveLength(0);
  });
});

describe("subscribeFromTrialCard: the plan starts once the trial's card is saved", () => {
  /** The person saves the card in the Payment Element: Stripe marks the SetupIntent succeeded. */
  async function savedTrialCard(f: ReturnType<typeof fakeStripe>, input: Parameters<typeof startPlanSubscription>[1] = trial): Promise<Stripe.SetupIntent> {
    const step = await openTrial(f, input);
    Object.assign(f.setupIntents.get(step.intentId)!, { status: "succeeded", payment_method: "pm_card" });
    return structuredClone(f.setupIntents.get(step.intentId)) as unknown as Stripe.SetupIntent;
  }

  it("makes the subscription on the saved card, on the trial; run again (the webhook and the return page) it makes nothing more", async () => {
    const f = fakeStripe();
    const intent = await savedTrialCard(f);
    const first = await subscribeFromTrialCard(f.client, intent);
    expect(first).toMatchObject({ kind: "subscribed", created: true });
    const [params, options] = f.called("subscriptions.create")[0]!.args as [Obj, Obj];
    expect(params).toEqual({
      customer: "cus_1",
      items: [{ price: "price_month", quantity: 1 }],
      default_payment_method: "pm_card",
      payment_settings: { save_default_payment_method: "on_subscription", payment_method_types: ["card"] },
      trial_end: TRIAL_END,
      trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
      metadata: { ...base.metadata, tenantId: "org_1", trialSetupIntentId: intent.id },
    });
    expect(options).toEqual({ idempotencyKey: `plan_trial_subscription:${intent.id}` });
    const subscriptionId = (first as { subscriptionId: string }).subscriptionId;
    expect(f.subs.get(subscriptionId)).toMatchObject({ status: "trialing", default_payment_method: "pm_card" });

    expect(await subscribeFromTrialCard(f.client, intent)).toEqual({ kind: "subscribed", subscriptionId, created: false });
    expect(f.called("subscriptions.create")).toHaveLength(1);
    // Now it is a plan: another checkout is refused, and it counts as having had one.
    await expect(startPlanSubscription(f.client, trial)).rejects.toThrow(PlanCheckoutError);
    expect(await hadPlanAtStripe(f.client, { customerId: "cus_1", tenantId: "org_1" })).toBe(true);
  });

  it("the webhook and the return page at the same moment make one subscription", async () => {
    const f = fakeStripe();
    const intent = await savedTrialCard(f);
    const [a, b] = await Promise.all([subscribeFromTrialCard(f.client, intent), subscribeFromTrialCard(f.client, intent)]);
    expect((a as { subscriptionId: string }).subscriptionId).toBe((b as { subscriptionId: string }).subscriptionId);
    expect(f.subs.size).toBe(1);
  });

  it("even after that plan has ended, the same saved card never starts another", async () => {
    const f = fakeStripe();
    const intent = await savedTrialCard(f);
    const first = (await subscribeFromTrialCard(f.client, intent)) as { subscriptionId: string };
    f.subs.get(first.subscriptionId)!["status"] = "canceled";
    expect(await subscribeFromTrialCard(f.client, intent)).toEqual({ kind: "subscribed", subscriptionId: first.subscriptionId, created: false });
    expect(f.subs.size).toBe(1);
  });

  it("a company that already has a live plan: already_paying, and no second plan", async () => {
    const f = fakeStripe();
    const intent = await savedTrialCard(f);
    f.subs.set("sub_live", { id: "sub_live", status: "active", metadata: { tenantId: "org_1" }, items: { data: [] }, default_payment_method: "pm_1", pending_setup_intent: null });
    expect(await subscribeFromTrialCard(f.client, intent)).toEqual({ kind: "already_paying", subscriptionId: "sub_live" });
    expect(f.called("subscriptions.create")).toHaveLength(0);
  });

  it("cancels the company's pending plan subscriptions before it makes the plan", async () => {
    const f = fakeStripe();
    const intent = await savedTrialCard(f);
    f.subs.set("sub_unpaid", { id: "sub_unpaid", status: "incomplete", default_payment_method: null, pending_setup_intent: null, metadata: { tenantId: "org_1" }, items: { data: [{ price: { id: "price_year" } }] } });
    await subscribeFromTrialCard(f.client, intent);
    expect(f.subs.get("sub_unpaid")!["status"]).toBe("canceled");
    expect([...f.subs.values()].filter((sub) => sub["status"] !== "canceled")).toHaveLength(1);
  });

  it("when the trial has run out (or has under an hour left), the plan starts with no trial and the saved card is charged now", async () => {
    for (const trialEnd of [Math.floor(Date.now() / 1000) - 86_400, Math.floor(Date.now() / 1000) + 30 * 60]) {
      const f = fakeStripe();
      const intent = await savedTrialCard(f, { ...trial, trialEnd });
      const result = (await subscribeFromTrialCard(f.client, intent)) as { kind: string; subscriptionId: string };
      expect(result.kind).toBe("subscribed");
      const params = f.called("subscriptions.create")[0]!.args[0] as Obj;
      expect(params["trial_end"]).toBeUndefined();
      expect(params["trial_settings"]).toBeUndefined();
      expect(params).toMatchObject({ payment_behavior: "allow_incomplete", default_payment_method: "pm_card" });
      expect(f.subs.get(result.subscriptionId)!["status"]).toBe("active");
    }
  });

  it("carries the methods and Stripe Tax the checkout was opened with", async () => {
    const f = fakeStripe();
    const intent = await savedTrialCard(f, { ...trial, automaticTax: true, paymentMethodTypes: ["card", "us_bank_account"] });
    await subscribeFromTrialCard(f.client, intent);
    expect(f.called("subscriptions.create")[0]!.args[0]).toMatchObject({
      automatic_tax: { enabled: true },
      payment_settings: { payment_method_types: ["card", "us_bank_account"] },
    });
  });

  it("null for anything but a saved trial card: a card update, one not saved, one made before 0.9, one with no card", async () => {
    const f = fakeStripe();
    const intent = await savedTrialCard(f);
    const metadata = intent.metadata as Record<string, string>;
    const listsBefore = f.called("subscriptions.list").length;
    expect(await subscribeFromTrialCard(f.client, { ...intent, metadata: { ...metadata, purpose: "card_update" } })).toBeNull();
    expect(await subscribeFromTrialCard(f.client, { ...intent, status: "requires_payment_method" } as Stripe.SetupIntent)).toBeNull();
    expect(await subscribeFromTrialCard(f.client, { ...intent, metadata: { purpose: "plan_trial_card", tenantId: "org_1", subscriptionId: "sub_old" } })).toBeNull();
    expect(await subscribeFromTrialCard(f.client, { ...intent, payment_method: null })).toBeNull();
    expect(await subscribeFromTrialCard(f.client, { ...intent, customer: null })).toBeNull();
    expect(f.called("subscriptions.list")).toHaveLength(listsBefore);
    expect(f.called("subscriptions.create")).toHaveLength(0);
  });
});

describe("startLifetimeInvoice: bought outright, on a real invoice", () => {
  const lifetime = {
    customerId: "cus_1",
    tenantId: "org_1",
    priceId: "price_once",
    amountMinor: 99900n,
    currency: "usd",
    planKey: "crew:once:usd",
    tierKey: "crew",
    userId: "u_1",
    description: "Crew, paid once",
    recordedInvoiceIds: [] as string[],
  };

  it("one invoice, one item on the one-time Price, finalized without auto-advance, paid through its confirmation_secret; its PaymentIntent stamped", async () => {
    const f = fakeStripe();
    const step = await startLifetimeInvoice(f.client, lifetime);
    expect(step).toMatchObject({ kind: "payment", amountDueMinor: 99900n, subscriptionId: null, reused: false });
    const create = f.called("invoices.create")[0]!.args[0] as Obj;
    expect(create).toMatchObject({
      customer: "cus_1",
      collection_method: "charge_automatically",
      auto_advance: false,
      pending_invoice_items_behavior: "exclude",
      currency: "usd",
      metadata: { purchase: "lifetime", purpose: "lifetime", tenantId: "org_1", planKey: "crew:once:usd", tierKey: "crew", priceId: "price_once", amountMinor: "99900", userId: "u_1" },
    });
    const item = f.called("invoiceItems.create")[0]!;
    expect(item.args[0]).toMatchObject({ customer: "cus_1", invoice: (step as { invoiceId: string }).invoiceId, pricing: { price: "price_once" } });
    expect(f.called("invoices.finalizeInvoice")[0]!.args[1]).toMatchObject({ auto_advance: false });
    if (step.kind !== "payment") return;
    expect(f.paymentIntents.get(step.intentId!)!["metadata"]).toMatchObject({ purchase: "lifetime", tenantId: "org_1", lifetimeInvoiceId: step.invoiceId });
  });

  it("a retry picks up the open invoice; another price voids it first; nothing is ever on two invoices", async () => {
    const f = fakeStripe();
    const first = await startLifetimeInvoice(f.client, lifetime);
    const again = await startLifetimeInvoice(f.client, lifetime);
    expect(again).toMatchObject({ reused: true, invoiceId: (first as { invoiceId: string }).invoiceId });
    expect(f.called("invoices.create")).toHaveLength(1);
    const custom = await startLifetimeInvoice(f.client, { ...lifetime, priceId: "price_custom_once", amountMinor: 59900n });
    expect(f.invoices.get((first as { invoiceId: string }).invoiceId)!["status"]).toBe("void");
    expect((custom as { invoiceId: string }).invoiceId).not.toBe((first as { invoiceId: string }).invoiceId);
    expect([...f.invoices.values()].filter((inv) => inv["status"] === "open")).toHaveLength(1);
  });

  it("a double click: one invoice, one item", async () => {
    const f = fakeStripe();
    await Promise.all([startLifetimeInvoice(f.client, lifetime), startLifetimeInvoice(f.client, lifetime)]);
    expect(f.invoices.size).toBe(1);
    expect(([...f.invoices.values()][0]!["lines"] as { data: unknown[] }).data).toHaveLength(1);
  });

  it("a paid lifetime invoice not yet recorded here is refused (no paying twice); once recorded, a new purchase may start", async () => {
    const f = fakeStripe();
    f.invoices.set("in_paid", { id: "in_paid", status: "paid", metadata: { purchase: "lifetime", tenantId: "org_1", planKey: "crew:once:usd" } });
    await expect(startLifetimeInvoice(f.client, lifetime)).rejects.toThrow(/already paid for/);
    const step = await startLifetimeInvoice(f.client, { ...lifetime, recordedInvoiceIds: ["in_paid"] });
    expect(step.kind).toBe("payment");
    // A fresh key: the paid one is never replayed.
    const key = (f.called("invoices.create")[0]!.args[1] as { idempotencyKey: string }).idempotencyKey;
    expect(key.endsWith(":1")).toBe(true);
  });

  it("reads the purchase back off the paid invoice and off its PaymentIntent", () => {
    const stamp = { purchase: "lifetime", tenantId: "org_1", planKey: "crew:once:usd", tierKey: "crew" };
    const invoice = { id: "in_1", status: "paid", metadata: stamp, customer: "cus_1", amount_paid: 99900, currency: "usd", payments: { data: [{ payment: { payment_intent: "pi_9" } }] } } as unknown as Stripe.Invoice;
    expect(lifetimeFromInvoice(invoice)).toEqual({ ...stamp, purchase: undefined, paymentIntentId: "pi_9", invoiceId: "in_1", customerId: "cus_1", amountMinor: 99900n, currency: "usd" } as never);
    expect(lifetimeFromInvoice({ ...invoice, status: "open" } as Stripe.Invoice)).toBeNull();
    expect(lifetimeFromInvoice({ ...invoice, metadata: {} } as Stripe.Invoice)).toBeNull();
    const intent = { id: "pi_9", status: "succeeded", metadata: { ...stamp, lifetimeInvoiceId: "in_1" }, customer: "cus_1", amount_received: 99900, currency: "usd" } as unknown as Stripe.PaymentIntent;
    expect(lifetimeFromPaymentIntent(intent)).toMatchObject({ tenantId: "org_1", paymentIntentId: "pi_9", invoiceId: "in_1", amountMinor: 99900n });
    expect(lifetimeFromPaymentIntent({ ...intent, status: "processing" } as Stripe.PaymentIntent)).toBeNull();
    expect(lifetimeFromCheckoutSession({ mode: "payment", payment_status: "paid", metadata: stamp, payment_intent: "pi_9", invoice: "in_7", customer: "cus_1", amount_total: 99900, currency: "usd" } as unknown as Stripe.Checkout.Session)).toMatchObject({ invoiceId: "in_7" });
  });
});

describe("the card", () => {
  it("startCardUpdate: a SetupIntent for later charges, stamped; one still waiting is reused", async () => {
    const f = fakeStripe();
    const first = await startCardUpdate(f.client, { customerId: "cus_1", tenantId: "org_1", userId: "u_1" });
    expect(f.called("setupIntents.create")[0]!.args[0]).toMatchObject({
      customer: "cus_1",
      usage: "off_session",
      // stripe 0.8.1: a card, and nothing else, unless the project offers more.
      payment_method_types: ["card"],
      metadata: { tenantId: "org_1", purpose: "card_update", userId: "u_1" },
    });
    expect(f.called("setupIntents.create")[0]!.args[0]).not.toHaveProperty("automatic_payment_methods");
    const again = await startCardUpdate(f.client, { customerId: "cus_1", tenantId: "org_1", userId: "u_1" });
    expect(again).toEqual({ ...first, reused: true });
    expect(f.called("setupIntents.create")).toHaveLength(1);
  });

  it("applyDefaultPaymentMethod: the customer's default and every live plan's; a failed invoice is paid with it", async () => {
    const f = fakeStripe();
    f.subs.set("sub_due", { id: "sub_due", status: "past_due", metadata: { tenantId: "org_1" }, default_payment_method: "pm_old", items: { data: [] } });
    f.subs.set("sub_old", { id: "sub_old", status: "canceled", metadata: { tenantId: "org_1" }, default_payment_method: "pm_old", items: { data: [] } });
    f.subs.set("sub_shop", { id: "sub_shop", status: "active", metadata: { tenantId: "org_1", variantId: "v_1" }, default_payment_method: "pm_old", items: { data: [] } });
    f.invoices.set("in_due", { id: "in_due", status: "open", metadata: {} });
    const applied = await applyDefaultPaymentMethod(f.client, { customerId: "cus_1", tenantId: "org_1", paymentMethodId: "pm_new" });
    expect(f.called("customers.update")[0]!.args).toEqual(["cus_1", { invoice_settings: { default_payment_method: "pm_new" } }]);
    expect(applied.subscriptionIds).toEqual(["sub_due"]);
    expect(f.subs.get("sub_due")!["default_payment_method"]).toBe("pm_new");
    expect(f.subs.get("sub_shop")!["default_payment_method"]).toBe("pm_old");
    expect(applied.invoicesPaid).toBe(1);
    expect(f.called("invoices.pay")[0]!.args).toEqual(["in_due", { payment_method: "pm_new" }]);
  });

  it("cardOnFile says the card as a person reads it, or null", async () => {
    const f = fakeStripe();
    expect(await cardOnFile(f.client, "cus_1")).toBeNull();
    f.setCustomer({ id: "cus_1", invoice_settings: { default_payment_method: { id: "pm_1", type: "card", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 } } } });
    expect(await cardOnFile(f.client, "cus_1")).toEqual({ paymentMethodId: "pm_1", brand: "Visa", last4: "4242", expMonth: 12, expYear: 2030 });
  });
});

describe("back from the Payment Element", () => {
  it("reads the intent only with its own client secret; redirect_status is never asked", async () => {
    const f = fakeStripe();
    const step = await startPlanSubscription(f.client, { ...base, trialEnd: null });
    if (step.kind !== "payment") throw new Error("expected a payment step");
    expect(await readReturnedIntent(f.client, { intentId: step.intentId!, clientSecret: step.clientSecret })).toMatchObject({ kind: "payment" });
    expect(await readReturnedIntent(f.client, { intentId: step.intentId!, clientSecret: `${step.clientSecret}x` })).toBeNull();
    expect(await readReturnedIntent(f.client, { intentId: "cs_123", clientSecret: "x" })).toBeNull();
  });

  it("purposeOf names each stamp", () => {
    expect(purposeOf({ purchase: "lifetime" })).toBe("lifetime");
    expect(purposeOf({ purpose: "card_update" })).toBe("card_update");
    expect(purposeOf({ purpose: "plan_trial_card" })).toBe("plan_trial_card");
    expect(purposeOf({ variantId: "v_1" })).toBeNull();
    expect(purposeOf(null)).toBeNull();
  });
});

describe("the platform endpoint's events", () => {
  it("cover the subscription mirror, the payments, the saved card and refunds; no hosted checkout", () => {
    for (const type of SUBSCRIPTION_EVENT_TYPES) expect(PLATFORM_WEBHOOK_EVENT_TYPES).toContain(type);
    expect(PLATFORM_WEBHOOK_EVENT_TYPES).toEqual(
      expect.arrayContaining(["payment_intent.succeeded", "payment_intent.payment_failed", "setup_intent.succeeded", "charge.refunded"]),
    );
    expect(PLATFORM_WEBHOOK_EVENT_TYPES.some((type) => type.startsWith("checkout.session"))).toBe(false);
  });
});

describe("a company's own price to buy outright", () => {
  it("ensureCompanyPrice with once makes a one-time Price (no recurring) and reuses it", async () => {
    const calls: Call[] = [];
    const made: Obj[] = [];
    const stripe = {
      prices: {
        list: async () => ({ data: made }),
        create: async (...args: unknown[]) => {
          calls.push({ method: "prices.create", args });
          const price = { id: "price_once_custom", ...(args[0] as Obj), recurring: null };
          made.push(price);
          return price;
        },
      },
    };
    const client = { stripe: stripe as unknown as Stripe, appUrl: "https://app.test", apiVersion: "2026-08-26.dahlia" } as StripeClient;
    const input = { tenantId: "org_1", companyName: "Acme", tierKey: "crew", planKey: "crew:once:usd", interval: "once" as const, currency: "usd", unitAmountMinor: 59900n, productId: "prod_crew" };
    expect(await ensureCompanyPrice(client, input)).toEqual({ priceId: "price_once_custom", created: true });
    expect((calls[0]!.args[0] as Obj)["recurring"]).toBeUndefined();
    expect(await ensureCompanyPrice(client, input)).toEqual({ priceId: "price_once_custom", created: false });
  });
});
