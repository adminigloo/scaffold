import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import type { StripeClient } from "../client.js";
import { advanceTestClock, createTestClockCustomer, testClockStatus } from "../company-billing.js";
import { ensureCustomerContact, resolveStripeCustomer } from "../plan-change.js";
import {
  DEFAULT_PLAN_PAYMENT_METHOD_TYPES,
  intentIdOfClientSecret,
  lifetimeFromPaymentIntent,
  purposeOf,
  readReturnedIntent,
  stampOfReturnedPayment,
  startCardUpdate,
  startLifetimeInvoice,
  startPlanSubscription,
} from "../plan-checkout.js";

/**
 * STRIPE 0.8.1: what the staging browser test (2026-12-24) found, each with
 * the real shapes Stripe answered:
 *
 *   1. a PAID lifetime invoice came back to "That payment couldn't be found":
 *      the invoice's PaymentIntent is Stripe's own, its `payments` list may
 *      not name it at finalize, and so it can go unstamped.
 *   2. customers with "Email not provided": the billing email is put on
 *      every customer made or reused, when it has none.
 *  13. the test clock said its OLD time while Stripe was still moving it.
 *  15. the Payment Element offered every method; plans are card-only now.
 *
 * Fakes only: no keys, no network.
 */

type Obj = Record<string, unknown>;
type Call = { method: string; args: unknown[] };

function client(stripe: unknown): StripeClient {
  return { stripe: stripe as Stripe, appUrl: "https://app.test", apiVersion: "2026-08-26.dahlia" } as StripeClient;
}

/** A Stripe that makes an invoice's PaymentIntent itself, as Stripe does, and may not list it at finalize. */
function invoiceStripe(opts: { readonly listPayments: boolean }) {
  const calls: Call[] = [];
  const invoices = new Map<string, Obj>();
  const intents = new Map<string, Obj>();
  const paidBy = new Map<string, string>();
  let n = 0;
  const stripe = {
    invoices: {
      list: async () => ({ data: [...invoices.values()].map((v) => structuredClone(v)) }),
      create: async (...args: unknown[]) => {
        calls.push({ method: "invoices.create", args });
        const id = `in_${++n}`;
        invoices.set(id, { id, status: "draft", metadata: (args[0] as Obj)["metadata"], lines: { data: [] }, amount_due: 0, currency: "usd", parent: null });
        return structuredClone(invoices.get(id));
      },
      finalizeInvoice: async (...args: unknown[]) => {
        calls.push({ method: "invoices.finalizeInvoice", args });
        const invoice = invoices.get(args[0] as string)!;
        // Stripe's own PaymentIntent for the invoice: no metadata of ours.
        const pi = `pi_3Q${++n}abcDEF`;
        intents.set(pi, { id: pi, object: "payment_intent", client_secret: `${pi}_secret_Zz9`, status: "requires_payment_method", metadata: {}, amount: 99900, currency: "usd", customer: "cus_1" });
        paidBy.set(pi, invoice["id"] as string);
        Object.assign(invoice, {
          status: "open",
          amount_due: 99900,
          confirmation_secret: { type: "payment_intent", client_secret: `${pi}_secret_Zz9` },
          payments: { object: "list", data: opts.listPayments ? [{ payment: { type: "payment_intent", payment_intent: pi } }] : [], has_more: false },
        });
        return structuredClone(invoice);
      },
      retrieve: async (...args: unknown[]) => structuredClone(invoices.get(args[0] as string)),
    },
    invoiceItems: { create: async (...args: unknown[]) => (calls.push({ method: "invoiceItems.create", args }), { id: "ii_1" }) },
    // stripe 0.9: buying outright first cancels a trial's card still waiting; none here.
    setupIntents: { list: async () => ({ data: [] }) },
    invoicePayments: {
      list: async (...args: unknown[]) => {
        calls.push({ method: "invoicePayments.list", args });
        const pi = (args[0] as { payment: { payment_intent: string } }).payment.payment_intent;
        const invoice = paidBy.get(pi);
        return { data: invoice ? [{ id: "inpay_1", invoice, payment: { type: "payment_intent", payment_intent: pi } }] : [] };
      },
    },
    paymentIntents: {
      retrieve: async (...args: unknown[]) => structuredClone(intents.get(args[0] as string)),
      update: async (...args: unknown[]) => {
        calls.push({ method: "paymentIntents.update", args });
        const pi = intents.get(args[0] as string)!;
        pi["metadata"] = { ...(pi["metadata"] as Obj), ...((args[1] as { metadata: Obj }).metadata ?? {}) };
        return structuredClone(pi);
      },
    },
  };
  /** The person pays in the Payment Element: the intent and its invoice are done. */
  const pay = (pi: string) => {
    Object.assign(intents.get(pi)!, { status: "succeeded", amount_received: 99900 });
    Object.assign(invoices.get(paidBy.get(pi)!)!, { status: "paid", amount_paid: 99900 });
  };
  return { c: client(stripe), calls, invoices, intents, pay };
}

const LIFETIME = {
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

describe("1. a paid lifetime invoice is found again on the way back", () => {
  it("names the PaymentIntent off the confirmation secret when `payments` doesn't, and stamps it", async () => {
    const f = invoiceStripe({ listPayments: false });
    const step = await startLifetimeInvoice(f.c, LIFETIME);
    if (step.kind !== "payment") throw new Error("expected a payment step");
    expect(step.intentId).toMatch(/^pi_/);
    expect(intentIdOfClientSecret(step.clientSecret)).toBe(step.intentId);
    expect(f.intents.get(step.intentId!)!["metadata"]).toMatchObject({ purchase: "lifetime", tenantId: "org_1", planKey: "crew:once:usd", lifetimeInvoiceId: step.invoiceId });
  });

  it("an UNSTAMPED invoice PaymentIntent (Stripe's own) is named by its invoice: tenant, purchase and invoice", async () => {
    const f = invoiceStripe({ listPayments: true });
    const step = await startLifetimeInvoice(f.c, LIFETIME);
    if (step.kind !== "payment") throw new Error("expected a payment step");
    // As on staging: the PaymentIntent carries none of our metadata.
    f.intents.get(step.intentId!)!["metadata"] = {};
    f.pay(step.intentId!);
    const returned = await readReturnedIntent(f.c, { intentId: step.intentId!, clientSecret: step.clientSecret });
    expect(returned?.kind).toBe("payment");
    const intent = returned!.intent as Stripe.PaymentIntent;
    expect(intent.metadata).toEqual({});
    const stamp = await stampOfReturnedPayment(f.c, intent);
    expect(stamp.metadata).toMatchObject({ purchase: "lifetime", tenantId: "org_1", planKey: "crew:once:usd", tierKey: "crew", lifetimeInvoiceId: step.invoiceId });
    expect(stamp.invoice?.id).toBe(step.invoiceId);
    expect(purposeOf(stamp.metadata)).toBe("lifetime");
    // The purchase reads off the intent with the invoice's stamp.
    expect(lifetimeFromPaymentIntent({ ...intent, metadata: stamp.metadata } as Stripe.PaymentIntent)).toMatchObject({
      tenantId: "org_1",
      paymentIntentId: step.intentId,
      invoiceId: step.invoiceId,
      amountMinor: 99900n,
    });
  });

  it("a stamped PaymentIntent is used as it is; one paying a subscription's invoice is named by the subscription", async () => {
    const own = { id: "pi_own", metadata: { tenantId: "org_1", purpose: "plan_subscription", subscriptionId: "sub_1" } } as unknown as Stripe.PaymentIntent;
    const quiet = client({
      invoicePayments: {
        list: async () => {
          throw new Error("not asked");
        },
      },
    });
    expect((await stampOfReturnedPayment(quiet, own)).metadata).toEqual(own.metadata);

    const sub = client({
      invoicePayments: { list: async () => ({ data: [{ invoice: "in_9" }] }) },
      invoices: {
        retrieve: async () => ({ id: "in_9", metadata: {}, parent: { type: "subscription_details", subscription_details: { subscription: "sub_9", metadata: { tenantId: "org_1", planKey: "crew" } } } }),
      },
    });
    const stamp = await stampOfReturnedPayment(sub, { id: "pi_sub", metadata: {} } as unknown as Stripe.PaymentIntent);
    expect(stamp.metadata).toEqual({ tenantId: "org_1", purpose: "plan_subscription", subscriptionId: "sub_9" });
  });

  it("a PaymentIntent that paid no invoice of ours stays unnamed (the caller refuses it)", async () => {
    const none = client({ invoicePayments: { list: async () => ({ data: [] }) } });
    const stamp = await stampOfReturnedPayment(none, { id: "pi_x", metadata: {} } as unknown as Stripe.PaymentIntent);
    expect(stamp).toEqual({ metadata: {}, invoice: null });
  });

  it("intentIdOfClientSecret reads only real ids", () => {
    expect(intentIdOfClientSecret("pi_3QabcDEF_secret_xyz")).toBe("pi_3QabcDEF");
    expect(intentIdOfClientSecret("seti_1Abc_secret_q")).toBe("seti_1Abc");
    expect(intentIdOfClientSecret("cs_test_1_secret_x")).toBeNull();
    expect(intentIdOfClientSecret("pi_bad id_secret_x")).toBeNull();
    expect(intentIdOfClientSecret(null)).toBeNull();
  });
});

describe("2. every customer bills to the company's email", () => {
  function customers(state: { found?: Obj | null; known?: Obj | null }) {
    const calls: Call[] = [];
    const stripe = {
      customers: {
        search: async () => ({ data: state.found ? [state.found] : [] }),
        retrieve: async (...args: unknown[]) => (calls.push({ method: "customers.retrieve", args }), state.known ?? { id: args[0], email: null, name: null }),
        update: async (...args: unknown[]) => (calls.push({ method: "customers.update", args }), {}),
        create: async (...args: unknown[]) => (calls.push({ method: "customers.create", args }), { id: "cus_new" }),
      },
    };
    return { c: client(stripe), calls, updates: () => calls.filter((call) => call.method === "customers.update").map((call) => call.args) };
  }
  const contact = { email: "billing@acme.test", name: "Acme Shades" };

  it("a KNOWN customer with no email (the trial path's, staging) is given the billing email and name", async () => {
    const f = customers({ known: { id: "cus_trial", email: null, name: null } });
    expect(await resolveStripeCustomer(f.c, { tenantId: "org_1", knownCustomerId: "cus_trial", ...contact })).toBe("cus_trial");
    expect(f.updates()).toEqual([["cus_trial", { email: "billing@acme.test", name: "Acme Shades" }]]);
  });

  it("a FOUND customer (the test clock's, found by its tenant stamp) with no email gets it", async () => {
    const f = customers({ found: { id: "cus_clock", email: null, name: "Acme Shades", metadata: { tenantId: "org_1" } } });
    await resolveStripeCustomer(f.c, { tenantId: "org_1", knownCustomerId: null, ...contact });
    expect(f.updates()).toEqual([["cus_clock", { email: "billing@acme.test" }]]);
  });

  it("never replaces an email or a name the customer has; a read (create: false) never writes", async () => {
    const f = customers({ known: { id: "cus_1", email: "owner@own.test", name: "Acme LLC" } });
    await resolveStripeCustomer(f.c, { tenantId: "org_1", knownCustomerId: "cus_1", ...contact });
    expect(f.updates()).toEqual([]);
    const read = customers({ known: { id: "cus_1", email: null, name: null } });
    await resolveStripeCustomer(read.c, { tenantId: "org_1", knownCustomerId: "cus_1", ...contact, create: false });
    expect(read.calls).toEqual([]);
  });

  it("ensureCustomerContact leaves a deleted customer alone, and asks nothing with no contact", async () => {
    const gone = customers({ known: { id: "cus_1", deleted: true } });
    expect(await ensureCustomerContact(gone.c, "cus_1", contact)).toEqual([]);
    expect(gone.updates()).toEqual([]);
    const empty = customers({});
    expect(await ensureCustomerContact(empty.c, "cus_1", { email: null, name: " " })).toEqual([]);
    expect(empty.calls).toEqual([]);
  });

  it("the test clock's customer is made with the email and name it is given", async () => {
    const calls: Call[] = [];
    const c = client({
      testHelpers: { testClocks: { create: async () => ({ id: "clock_1", frozen_time: 1_766_000_000 }) } },
      customers: { create: async (...args: unknown[]) => (calls.push({ method: "customers.create", args }), { id: "cus_clock" }) },
    });
    await createTestClockCustomer(c, { tenantId: "org_1", ...contact });
    expect(calls[0]!.args[0]).toMatchObject({ email: "billing@acme.test", name: "Acme Shades" });
  });
});

describe("13. the test clock says where it is going, and whether it has got there", () => {
  it("advance answers the target time, not the time Stripe was still at; a clock still moving is refused", async () => {
    const before = 1_766_000_000;
    let status = "ready";
    const c = client({
      testHelpers: {
        testClocks: {
          retrieve: async () => ({ id: "clock_1", status, frozen_time: before }),
          // Stripe answers at once: advancing, and still the OLD time.
          advance: async () => {
            status = "advancing";
            return { id: "clock_1", status: "advancing", frozen_time: before };
          },
        },
      },
    });
    const to = new Date((before + 31 * 86400) * 1000);
    const moved = await advanceTestClock(c, { clockId: "clock_1", to });
    expect(moved).toMatchObject({ status: "advancing", targetTime: to, frozenTime: new Date(before * 1000) });
    await expect(advanceTestClock(c, { clockId: "clock_1", to: new Date((before + 62 * 86400) * 1000) })).rejects.toThrow(/still moving/);
    expect(await testClockStatus(c, "clock_1")).toEqual({ clockId: "clock_1", status: "advancing", frozenTime: new Date(before * 1000) });
  });

  it("a clock that's gone is null", async () => {
    const c = client({
      testHelpers: {
        testClocks: {
          retrieve: async () => {
            throw Object.assign(new Error("No such test clock"), { code: "resource_missing" });
          },
        },
      },
    });
    expect(await testClockStatus(c, "clock_gone")).toBeNull();
  });
});

describe("15. plans are paid by card unless the project offers more", () => {
  function recording() {
    const calls: Call[] = [];
    const stripe = {
      subscriptions: {
        list: async () => ({ data: [] }),
        create: async (...args: unknown[]) => {
          calls.push({ method: "subscriptions.create", args });
          return { id: "sub_1", status: "incomplete", metadata: {}, items: { data: [] }, latest_invoice: null, pending_setup_intent: null };
        },
      },
      setupIntents: {
        list: async () => ({
          // One made before 0.8.1, offering everything: not reused.
          data: [
            {
              id: "seti_old",
              status: "requires_payment_method",
              client_secret: "seti_old_secret_x",
              payment_method_types: ["card", "cashapp", "klarna"],
              metadata: { tenantId: "org_1", purpose: "card_update" },
            },
          ],
        }),
        create: async (...args: unknown[]) => (calls.push({ method: "setupIntents.create", args }), { id: "seti_new", status: "requires_payment_method", client_secret: "seti_new_secret_x" }),
      },
      invoices: {
        list: async () => ({ data: [] }),
        create: async (...args: unknown[]) => (calls.push({ method: "invoices.create", args }), { id: "in_1", status: "draft", lines: { data: [{}] } }),
        finalizeInvoice: async () => ({ id: "in_1", status: "open", amount_due: 0, confirmation_secret: null }),
      },
    };
    return { c: client(stripe), calls, args: (method: string) => calls.filter((call) => call.method === method).map((call) => call.args[0] as Obj) };
  }

  it("the default is card only, on the subscription, the lifetime invoice and the card update", async () => {
    expect(DEFAULT_PLAN_PAYMENT_METHOD_TYPES).toEqual(["card"]);
    const f = recording();
    await startPlanSubscription(f.c, { customerId: "cus_1", tenantId: "org_1", priceId: "price_m", metadata: {}, trialEnd: null });
    expect(f.args("subscriptions.create")[0]!["payment_settings"]).toEqual({ save_default_payment_method: "on_subscription", payment_method_types: ["card"] });
    await startLifetimeInvoice(f.c, LIFETIME);
    expect(f.args("invoices.create")[0]!["payment_settings"]).toEqual({ payment_method_types: ["card"] });
    const card = await startCardUpdate(f.c, { customerId: "cus_1", tenantId: "org_1", userId: null });
    expect(card).toMatchObject({ intentId: "seti_new", reused: false });
    expect(f.args("setupIntents.create")[0]).toMatchObject({ payment_method_types: ["card"] });
    expect(f.args("setupIntents.create")[0]).not.toHaveProperty("automatic_payment_methods");
    // stripe 0.9: the trial checkout's own SetupIntent (no subscription until the card is saved) too.
    const trial = await startPlanSubscription(f.c, { customerId: "cus_1", tenantId: "org_1", priceId: "price_m", metadata: {}, trialEnd: 1_900_000_000 });
    expect(trial).toMatchObject({ kind: "setup", subscriptionId: null });
    expect(f.args("setupIntents.create")[1]).toMatchObject({ payment_method_types: ["card"], metadata: { purpose: "plan_trial_card", trialPriceId: "price_m" } });
    expect(f.args("subscriptions.create")).toHaveLength(1);
  });

  it("a project may add a US bank account", async () => {
    const f = recording();
    await startPlanSubscription(f.c, { customerId: "cus_1", tenantId: "org_1", priceId: "price_m", metadata: {}, trialEnd: null, paymentMethodTypes: ["card", "us_bank_account"] });
    expect((f.args("subscriptions.create")[0]!["payment_settings"] as Obj)["payment_method_types"]).toEqual(["card", "us_bank_account"]);
    await startCardUpdate(f.c, { customerId: "cus_1", tenantId: "org_1", userId: null, paymentMethodTypes: ["card", "us_bank_account"] });
    expect(f.args("setupIntents.create")[0]).toMatchObject({ payment_method_types: ["card", "us_bank_account"] });
  });
});
