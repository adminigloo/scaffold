import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { Principal } from "__SCOPE__/auth";
import { users } from "__SCOPE__/auth/schema";
import { plans as planTable, subscriptions } from "__SCOPE__/billing/schema";
import { companyTrialEnd, customPriceFor, liveLifetimePlan, loadCompanyPlan } from "__SCOPE__/billing/server";
import { auditLog } from "__SCOPE__/observability/schema";
import { tenants } from "__SCOPE__/tenancy/schema";
import { lifetimeFromCheckoutSession, subscriptionSnapshot } from "__SCOPE__/stripe";
import { createScaffoldContext } from "__SCOPE__/trpc";
import { db } from "@/db";
import { plans } from "@/plans";
import { seedPermissions } from "@/permissions/seed";
import { planStandingOf } from "@/server/plan-gate";
import { appRouter } from "@/server/routers/_app";
import { endLifetimeOnRefund, mirrorStripeSubscription, recordLifetimePurchase } from "@/server/subscription";
import { tenancy } from "@/server/tenancy";
import { createCallerFactory } from "@/server/trpc";

/**
 * ONE COMPANY'S BILLING (create-app 0.48, billing 0.7, stripe 0.8) — in every
 * project that takes money, on this project's own schema and routers, with a
 * recording Stripe. This file swaps in a one-tier record sold monthly, yearly
 * and outright (plus a tier sold by hand only), so every rule is proved
 * whatever the project's own src/plans.ts says:
 *
 *   K3  the free days left carry to checkout (trial_end), when the plan check
 *       says the company is on its trial
 *   K4  the company's name on its Stripe customer; name and address saved
 *       from checkout; promotion codes only when switched on
 *   4a  a price of its own: its own Stripe Price, used by its checkout, its
 *       subscription mirrored onto the right plan at the real amount, a
 *       paying company moved from its next renewal, a hand-sold tier sold
 *   4b  a trial end staff set, kept and audited
 *   4c  staff switch a plan, previewed first
 *   4d  staff cancel at period end, resume, and end now
 *   4e  bought outright: one payment, active for good, refused beside a
 *       card plan, ended by a full refund
 *       the money keys: staff.billing.manage for prices and plan actions,
 *       staff.billing.resync for the trial; an owner holds neither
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
        { key: "fleet", name: "Fleet", onSale: false, prices: { month: { usd: 9900n } }, features: { seats: null } },
      ],
    }),
    HEADLINE_FEATURES: [],
    DEFAULT_CURRENCY: "usd",
  };
});

// ---------------------------------------------------------------------------
// A recording Stripe
// ---------------------------------------------------------------------------

const NOW_S = Math.floor(Date.now() / 1000);
const fake = vi.hoisted(() => ({
  calls: [] as { method: string; args: unknown[] }[],
  subs: new Map<string, Record<string, unknown>>(),
  prices: new Map<string, Record<string, unknown>>(),
  client: null as unknown,
}));

function priceObject(id: string, amount: number, interval: string | null, product: string, extra: Record<string, unknown> = {}) {
  return { id, currency: "usd", recurring: interval === null ? null : { interval }, unit_amount: amount, active: true, product, metadata: {}, ...extra };
}

function fakeStripe() {
  const record = (method: string, args: unknown[]) => fake.calls.push({ method, args });
  return {
    appUrl: "https://app.test",
    apiVersion: "2026-08-26.dahlia",
    stripe: {
      products: {
        update: async (...args: unknown[]) => (record("products.update", args), { id: args[0] as string }),
        create: async (...args: unknown[]) => (record("products.create", args), { id: `prod_${(args[0] as { metadata: { tierKey: string } }).metadata.tierKey}` }),
      },
      prices: {
        retrieve: async (...args: unknown[]) => fake.prices.get(args[0] as string) ?? null,
        list: async (...args: unknown[]) => {
          const key = (args[0] as { lookup_keys: string[] }).lookup_keys[0]!;
          const found = [...fake.prices.values()].find((p) => p["lookup_key"] === key);
          return { data: found ? [found] : [] };
        },
        create: async (...args: unknown[]) => {
          record("prices.create", args);
          const params = args[0] as { product: string; unit_amount: number; lookup_key: string; recurring?: { interval: string }; metadata?: Record<string, string> };
          const price = priceObject(`price_${params.lookup_key}`, params.unit_amount, params.recurring?.interval ?? null, params.product, {
            lookup_key: params.lookup_key,
            metadata: params.metadata ?? {},
          });
          fake.prices.set(price.id, price);
          return price;
        },
      },
      customers: {
        search: async (...args: unknown[]) => (record("customers.search", args), { data: [] }),
        create: async (...args: unknown[]) => {
          record("customers.create", args);
          return { id: `cus_${(args[0] as { metadata: { tenantId?: string } }).metadata.tenantId ?? "person"}` };
        },
        update: async (...args: unknown[]) => (record("customers.update", args), {}),
        retrieve: async (...args: unknown[]) => ({ id: args[0], test_clock: null }),
      },
      subscriptions: {
        retrieve: async (...args: unknown[]) => (record("subscriptions.retrieve", args), structuredClone(fake.subs.get(args[0] as string))),
        list: async (...args: unknown[]) => (record("subscriptions.list", args), { data: [] }),
        update: async (...args: unknown[]) => {
          record("subscriptions.update", args);
          const sub = fake.subs.get(args[0] as string)! as { items: { data: { id: string; price: unknown }[] }; cancel_at_period_end: boolean };
          const params = args[1] as { items?: { id: string; price: string }[]; cancel_at_period_end?: boolean };
          for (const change of params.items ?? []) {
            const item = sub.items.data.find((each) => each.id === change.id)!;
            item.price = fake.prices.get(change.price);
          }
          if (params.cancel_at_period_end !== undefined) sub.cancel_at_period_end = params.cancel_at_period_end;
          return structuredClone(sub);
        },
        cancel: async (...args: unknown[]) => {
          record("subscriptions.cancel", args);
          const sub = fake.subs.get(args[0] as string)!;
          sub["status"] = "canceled";
          sub["canceled_at"] = NOW_S;
          return structuredClone(sub);
        },
      },
      subscriptionItems: { update: async (...args: unknown[]) => (record("subscriptionItems.update", args), {}) },
      invoices: {
        createPreview: async (...args: unknown[]) => (record("invoices.createPreview", args), { total: 44100, currency: "usd" }),
        list: async (...args: unknown[]) => (
          record("invoices.list", args),
          {
            data: [
              { id: "in_1", number: "SC-0001", status: "paid", amount_paid: 4900, amount_due: 4900, amount_remaining: 0, total: 4900, currency: "usd", created: NOW_S, hosted_invoice_url: "https://invoice.stripe.test/1", invoice_pdf: "https://invoice.stripe.test/1.pdf" },
              // What Stripe makes when a free trial starts, or on a switch during it (create-app 0.48.1).
              { id: "in_0", number: "SC-0000", status: "paid", amount_paid: 0, amount_due: 0, amount_remaining: 0, total: 0, currency: "usd", created: NOW_S - 86400, hosted_invoice_url: null, invoice_pdf: "https://invoice.stripe.test/0.pdf" },
            ],
          }
        ),
      },
      checkout: {
        sessions: {
          list: async (...args: unknown[]) => (record("checkout.sessions.list", args), { data: [] }),
          expire: async (...args: unknown[]) => (record("checkout.sessions.expire", args), {}),
          create: async (...args: unknown[]) => (record("checkout.sessions.create", args), { id: "cs_1", url: "https://checkout.stripe.test/cs_1" }),
        },
      },
    },
  };
}

vi.mock("@/server/stripe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/stripe")>()),
  get stripe() {
    return fake.client;
  },
}));

// THIS FILE PROVES THE HOSTED PATH (create-app 0.48 stage 1), which a project
// now has only when it opts in: src/server/billing-options.ts. The in-app
// checkout, the default, is proved in plan-checkout.test.ts.
vi.mock("@/server/billing-options", () => ({ billingOptions: { hostedCheckout: true, customerPortal: true } }));

const switches = vi.hoisted(() => ({ promo: "false" as string }));
vi.mock("@/env", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/env")>();
  return {
    ...real,
    env: new Proxy(real.env, {
      get: (target, key, receiver) =>
        key === "STRIPE_WEBHOOK_SECRET"
          ? "whsec_test_company_billing_fixture"
          : key === "CHECKOUT_PROMOTION_CODES"
            ? switches.promo
            : Reflect.get(target, key, receiver),
    }),
  };
});

const createCaller = createCallerFactory(appRouter);

interface Owner {
  readonly principal: Principal;
  readonly tenantId: string;
  readonly ownWorkspace: boolean;
}

async function owner(externalId: string, email: string): Promise<Owner> {
  const [row] = await db.insert(users).values({ externalId, email, displayName: email }).returning();
  if (!row) throw new Error("could not create the test person");
  await tenancy.provisionUser({ userId: row.id, email });
  let session = await tenancy.resolveSession({ userId: row.id });
  let ownWorkspace = true;
  if (session.state !== "ready") {
    ownWorkspace = false;
    await tenancy.createCompany({ userId: row.id, name: `Acme ${externalId}`, requestKey: `bill-${row.id}`.slice(0, 64), purpose: "onboarding" });
    session = await tenancy.resolveSession({ userId: row.id });
  }
  if (session.state !== "ready") throw new Error(`no tenant for ${email}`);
  return { principal: { userId: row.id, externalId: `ext_${row.id}`, email }, tenantId: session.company.id, ownWorkspace };
}

async function staff(externalId: string, template: "admin" | "cs_lead") {
  const person = await owner(externalId, `${externalId}@staff.test`);
  await db.execute(sql`insert into principal_role (principal_id, scope, tenant_id, template_id)
    select ${person.principal.userId}, 'staff', '*', id from role_template where scope = 'staff' and key = ${template} and tenant_id = '*'
    on conflict do nothing`);
  return createCaller(createScaffoldContext({ principal: person.principal }));
}

async function seedPlans(): Promise<void> {
  for (const row of plans.rows) {
    const priceId = `price_${row.key}`;
    fake.prices.set(priceId, priceObject(priceId, Number(row.priceMinor), row.interval === "once" ? null : row.interval, `prod_${row.tierKey}`, {
      lookup_key: row.key,
      metadata: { planKey: row.key, tierKey: row.tierKey },
    }));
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
}

/** A live Stripe subscription for the tenant on one Price, stored in the fake and mirrored. */
async function paying(id: string, tenantId: string, priceId: string) {
  const sub = {
    id,
    object: "subscription",
    customer: `cus_${tenantId}`,
    status: "active",
    cancel_at_period_end: false,
    canceled_at: null,
    trial_end: null,
    currency: "usd",
    metadata: { tenantId, planKey: "crew" },
    items: {
      data: [{ id: `si_${id}`, price: fake.prices.get(priceId), quantity: 1, current_period_start: NOW_S - 86400, current_period_end: NOW_S + 29 * 86400, metadata: {} }],
      has_more: false,
    },
    pending_update: null,
  };
  fake.subs.set(id, sub);
  await mirrorStripeSubscription(subscriptionSnapshot(structuredClone(sub) as never), { observedAt: new Date(), observedBy: `evt_${id}` });
  return sub;
}

async function rowOf(tenantId: string) {
  const [row] = await db
    .select({ key: planTable.key, status: subscriptions.status, priceMinor: subscriptions.priceMinor, cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd })
    .from(subscriptions)
    .innerJoin(planTable, eq(planTable.id, subscriptions.planId))
    .where(eq(subscriptions.tenantId, tenantId));
  return row;
}

async function auditActions(tenantId: string): Promise<string[]> {
  return (await db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.tenantId, tenantId))).map((row) => row.action);
}

function sessionParams() {
  return fake.calls.filter((c) => c.method === "checkout.sessions.create").at(-1)!.args[0] as Record<string, unknown> & {
    line_items: { price: string }[];
    subscription_data?: { trial_end?: number; metadata: Record<string, string> };
    metadata?: Record<string, string>;
  };
}

beforeAll(async () => {
  await seedPermissions(db, { log: () => {} });
  await seedPlans();
});

beforeEach(() => {
  fake.client = fakeStripe();
  fake.calls.length = 0;
  switches.promo = "false";
});

describe("checkout (K3, K4, promotion codes)", () => {
  it("carries the free days left to Stripe, names the company's customer, and saves its name and address", async () => {
    const o = await owner("ext_bill_k3", "k3@bill.test");
    await createCaller(createScaffoldContext({ principal: o.principal })).billing.subscribeToPlan({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    const params = sessionParams();
    const standing = await planStandingOf(o.tenantId);
    if (standing !== null && standing.state === "trial" && standing.until !== null && standing.until.getTime() - Date.now() > 48 * 3600 * 1000) {
      expect(params.subscription_data?.trial_end).toBe(Math.floor(standing.until.getTime() / 1000));
      expect(params["payment_method_collection"]).toBe("always");
    } else {
      // NEGATIVE CONTROL: no app trial here (personal plans, or plans not enforced): nothing carried.
      expect(params.subscription_data?.trial_end).toBeUndefined();
    }
    expect(params["customer_update"]).toEqual({ name: "auto", address: "auto" });
    expect(params["billing_address_collection"]).toBe("auto");
    expect(params["allow_promotion_codes"]).toBeUndefined();
    const created = fake.calls.find((c) => c.method === "customers.create")!.args[0] as { name?: string };
    if (!o.ownWorkspace) expect(created.name).toBe("Acme ext_bill_k3");
  });

  it("the company's customer bills to its billing email: its contact email, else the owner's (0.48.1, staging: \"Email not provided\")", async () => {
    const o = await owner("ext_bill_email", "owner-email@bill.test");
    await createCaller(createScaffoldContext({ principal: o.principal })).billing.subscribeToPlan({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    const created = fake.calls.find((c) => c.method === "customers.create")!.args[0] as { email?: string; name?: string };
    expect(created.email).toBe("owner-email@bill.test");
    if (o.ownWorkspace) return; // a person's own account: their email, no company name

    // The company set a contact email in its settings: that one is the billing email.
    const contact = await owner("ext_bill_contact", "owner-contact@bill.test");
    await db
      .update(tenants)
      .set({ settings: sql`jsonb_set(coalesce(${tenants.settings}, '{}'::jsonb), '{company}', '{"contactEmail":"office@acme.test"}'::jsonb)` })
      .where(eq(tenants.id, contact.tenantId));
    fake.calls.length = 0;
    await createCaller(createScaffoldContext({ principal: contact.principal })).billing.subscribeToPlan({ tenantId: contact.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    const made = fake.calls.find((c) => c.method === "customers.create")!.args[0] as { email?: string; name?: string };
    expect(made).toMatchObject({ email: "office@acme.test", name: "Acme ext_bill_contact" });
  });

  it("offers promotion codes only when CHECKOUT_PROMOTION_CODES is true", async () => {
    switches.promo = "true";
    const o = await owner("ext_bill_promo", "promo@bill.test");
    await createCaller(createScaffoldContext({ principal: o.principal })).billing.subscribeToPlan({ tenantId: o.tenantId, tierKey: "crew", interval: "year", currency: "usd" });
    expect(sessionParams()["allow_promotion_codes"]).toBe(true);
  });
});

describe("a price of its own (4a)", () => {
  it("only staff.billing.manage sets one: an owner and a support lead are refused", async () => {
    const o = await owner("ext_bill_keys", "keys@bill.test");
    const own = createCaller(createScaffoldContext({ principal: o.principal }));
    await expect(own.billing.setCompanyPrice({ tenantId: o.tenantId, tierKey: "crew", interval: "month", amountMinor: 3900 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const lead = await staff("ext_bill_lead", "cs_lead");
    await expect(lead.billing.setCompanyPrice({ tenantId: o.tenantId, tierKey: "crew", interval: "month", amountMinor: 3900 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(lead.billing.staffCancel({ tenantId: o.tenantId, when: "now" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await customPriceFor(db, { tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" })).toBeNull();
  });

  it("is the company's own Stripe Price, its checkout uses it, and its subscription mirrors to the plan at the real amount", async () => {
    const admin = await staff("ext_bill_admin1", "admin");
    const o = await owner("ext_bill_custom", "custom@bill.test");
    const out = await admin.billing.setCompanyPrice({ tenantId: o.tenantId, tierKey: "crew", interval: "month", amountMinor: 3900, note: "first dealer" });
    expect(out).toEqual({ price: "$39.00", applies: "next_checkout" });
    const made = fake.calls.find((c) => c.method === "prices.create")!.args[0] as Record<string, unknown>;
    expect(made).toMatchObject({ product: "prod_crew", unit_amount: 3900, recurring: { interval: "month" }, metadata: { planKey: "crew:month:usd", tierKey: "crew", tenantId: o.tenantId } });
    expect(await auditActions(o.tenantId)).toContain("billing.price.set");

    await createCaller(createScaffoldContext({ principal: o.principal })).billing.subscribeToPlan({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" });
    const customPrice = sessionParams().line_items[0]!.price;
    expect(customPrice).toBe(`price_company:${o.tenantId}:crew:month:usd`);

    // The webhook's mirror reads the Price's own stamp: the right plan, at $39.
    await paying("sub_custom", o.tenantId, customPrice);
    expect(await rowOf(o.tenantId)).toMatchObject({ key: "crew:month:usd", status: "active", priceMinor: 3900n });

    const card = await admin.billing.companyBilling({ tenantId: o.tenantId });
    expect(card.plan).toMatchObject({ custom: true, charged: "$39.00", listPrice: "$49.00", paidByCard: true });
    expect(card.invoices.list[0]).toMatchObject({ number: "SC-0001", status: "Paid", amount: "$49.00", pdfUrl: "https://invoice.stripe.test/1.pdf", zero: false });
    // A $0 invoice is still listed for staff, marked so the card mutes it (0.48.1).
    expect(card.invoices.list[1]).toMatchObject({ number: "SC-0000", amount: "$0.00", zero: true });
    expect(card.stripe?.customerUrl).toContain(`customers/cus_${o.tenantId}`);
    expect(card.history.map((row) => row.action)).toContain("billing.price.set");
  });

  it("a company already paying moves to it from its next renewal (no proration), and clearing puts the list price back", async () => {
    const admin = await staff("ext_bill_admin2", "admin");
    const o = await owner("ext_bill_reprice", "reprice@bill.test");
    await paying("sub_reprice", o.tenantId, "price_crew:month:usd");
    const out = await admin.billing.setCompanyPrice({ tenantId: o.tenantId, tierKey: "crew", interval: "month", amountMinor: 2900 });
    expect(out.applies).toBe("next_renewal");
    const update = fake.calls.find((c) => c.method === "subscriptions.update")!.args;
    expect(update[1]).toEqual({ items: [{ id: "si_sub_reprice", price: `price_company:${o.tenantId}:crew:month:usd` }], proration_behavior: "none" });
    expect((await rowOf(o.tenantId))?.priceMinor).toBe(2900n);

    fake.calls.length = 0;
    expect(await admin.billing.clearCompanyPrice({ tenantId: o.tenantId, tierKey: "crew", interval: "month" })).toMatchObject({ cleared: true, applies: "next_renewal" });
    expect((fake.calls.find((c) => c.method === "subscriptions.update")!.args[1] as { items: { price: string }[] }).items[0]!.price).toBe("price_crew:month:usd");
    expect(await auditActions(o.tenantId)).toEqual(expect.arrayContaining(["billing.price.set", "billing.price.cleared"]));
  });

  it("a tier sold by hand only: refused at checkout, sold at the price staff set", async () => {
    const admin = await staff("ext_bill_admin3", "admin");
    const o = await owner("ext_bill_fleet", "fleet@bill.test");
    const own = createCaller(createScaffoldContext({ principal: o.principal }));
    await expect(own.billing.subscribeToPlan({ tenantId: o.tenantId, tierKey: "fleet", interval: "month", currency: "usd" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await admin.billing.setCompanyPrice({ tenantId: o.tenantId, tierKey: "fleet", interval: "month", amountMinor: 7500 });
    await own.billing.subscribeToPlan({ tenantId: o.tenantId, tierKey: "fleet", interval: "month", currency: "usd" });
    expect(sessionParams().line_items[0]!.price).toBe(`price_company:${o.tenantId}:fleet:month:usd`);
  });
});

describe("staff: the trial's end, switching, ending (4b, 4c, 4d)", () => {
  it("a support lead moves the trial's end; it is kept and audited", async () => {
    const lead = await staff("ext_bill_lead2", "cs_lead");
    const o = await owner("ext_bill_trial", "trial@bill.test");
    await lead.billing.setTrialEnd({ tenantId: o.tenantId, endsOn: "2020-01-01" });
    expect((await companyTrialEnd(db, o.tenantId))?.toISOString()).toBe("2020-01-01T23:59:59.000Z");
    await lead.billing.setTrialEnd({ tenantId: o.tenantId, endsOn: null });
    expect(await companyTrialEnd(db, o.tenantId)).toBeNull();
    expect((await auditActions(o.tenantId)).filter((a) => a === "billing.trial.extended")).toHaveLength(2);
    await expect(lead.billing.setTrialEnd({ tenantId: o.tenantId, endsOn: "2020-02-30" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("switches monthly to yearly, previewed first, on its one subscription", async () => {
    const admin = await staff("ext_bill_admin4", "admin");
    const o = await owner("ext_bill_switch", "switch@bill.test");
    await paying("sub_switch", o.tenantId, "price_crew:month:usd");
    const preview = await admin.billing.staffPreviewPlanChange({ tenantId: o.tenantId, tierKey: "crew", interval: "year", currency: "usd" });
    expect(preview).toMatchObject({ today: "charge", dueNow: "$441.00", then: "$490.00", interval: "year" });
    const result = await admin.billing.staffChangePlan({ tenantId: o.tenantId, tierKey: "crew", interval: "year", currency: "usd", prorationDate: preview.prorationDate });
    expect(result.applied).toBe(true);
    const update = fake.calls.find((c) => c.method === "subscriptions.update")!.args;
    expect((update[1] as { items: { price: string }[] }).items[0]!.price).toBe("price_crew:year:usd");
    expect(fake.calls.some((c) => c.method === "checkout.sessions.create")).toBe(false);
    expect(await auditActions(o.tenantId)).toContain("billing.subscription.staff_changed");
  });

  it("cancels at period end, resumes, and ends now — Stripe first, its answer mirrored", async () => {
    const admin = await staff("ext_bill_admin5", "admin");
    const o = await owner("ext_bill_end", "end@bill.test");
    await paying("sub_end", o.tenantId, "price_crew:month:usd");
    expect(await admin.billing.staffCancel({ tenantId: o.tenantId, when: "period_end" })).toMatchObject({ changed: true, cancelAtPeriodEnd: true });
    expect((await rowOf(o.tenantId))?.cancelAtPeriodEnd).toBe(true);
    expect(await admin.billing.staffResume({ tenantId: o.tenantId })).toMatchObject({ changed: true, cancelAtPeriodEnd: false });
    expect((await rowOf(o.tenantId))?.cancelAtPeriodEnd).toBe(false);
    expect(await admin.billing.staffCancel({ tenantId: o.tenantId, when: "now" })).toMatchObject({ changed: true, status: "canceled" });
    expect(fake.calls.some((c) => c.method === "subscriptions.cancel")).toBe(true);
    expect((await rowOf(o.tenantId))?.status).toBe("canceled");
    expect(await auditActions(o.tenantId)).toEqual(expect.arrayContaining(["billing.subscription.cancelled", "billing.subscription.resumed", "billing.subscription.cancelled_now"]));
  });

  it("free months end now from the card too; resuming them is refused", async () => {
    const admin = await staff("ext_bill_admin6", "admin");
    const o = await owner("ext_bill_comp", "comp@bill.test");
    await admin.billing.compPlan({ tenantId: o.tenantId, tierKey: "crew", months: 2 });
    await expect(admin.billing.staffResume({ tenantId: o.tenantId })).rejects.toMatchObject({ code: "CONFLICT" });
    await admin.billing.staffCancel({ tenantId: o.tenantId, when: "now" });
    expect((await rowOf(o.tenantId))?.status).toBe("canceled");
  });

  it("the card reads the standing fresh after an action, not from the gate's cache (0.48.1)", async () => {
    const admin = await staff("ext_bill_fresh", "admin");
    const lead = await staff("ext_bill_fresh_lead", "cs_lead");
    const o = await owner("ext_bill_fresh_co", "fresh@bill.test");
    const before = await admin.billing.companyBilling({ tenantId: o.tenantId });
    // The trial ended early, then put back: each read says the state just set.
    await lead.billing.setTrialEnd({ tenantId: o.tenantId, endsOn: "2020-01-01" });
    const closed = await admin.billing.companyBilling({ tenantId: o.tenantId });
    // On the usual trial (a companies project that sells plans): closed at once, not after the 15-second cache.
    if (before.standing?.state === "trial") expect(closed.standing).toMatchObject({ state: "none", open: false });
    await lead.billing.setTrialEnd({ tenantId: o.tenantId, endsOn: null });
    const back = await admin.billing.companyBilling({ tenantId: o.tenantId });
    expect(back.standing?.state ?? null).toBe(before.standing?.state ?? null);
    expect(back.company.timeZone).toBeNull();
  });

  it("test clocks are refused without a Stripe TEST key", async () => {
    const admin = await staff("ext_bill_admin7", "admin");
    const o = await owner("ext_bill_clock", "clock@bill.test");
    await expect(admin.billing.testClockStart({ tenantId: o.tenantId })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

describe("bought outright (4e)", () => {
  it("(hosted, opted in) one payment on Stripe's checkout; recorded active for good; nothing else can be bought beside it; a full refund ends it", async () => {
    const o = await owner("ext_bill_life", "life@bill.test");
    const own = createCaller(createScaffoldContext({ principal: o.principal }));
    const out = await own.billing.buyLifetime({ tenantId: o.tenantId, tierKey: "crew", currency: "usd" });
    expect(out.url).toContain("checkout.stripe.test");
    const params = sessionParams();
    expect(params).toMatchObject({
      mode: "payment",
      line_items: [{ price: "price_crew:once:usd", quantity: 1 }],
      metadata: { purchase: "lifetime", planKey: "crew:once:usd", tierKey: "crew", tenantId: o.tenantId },
      invoice_creation: { enabled: true },
    });
    expect((params["payment_intent_data"] as { metadata: Record<string, string> }).metadata).toMatchObject({ purchase: "lifetime", tenantId: o.tenantId });

    // The webhook: checkout.session.completed, paid.
    const bought = lifetimeFromCheckoutSession({ ...params, mode: "payment", payment_status: "paid", payment_intent: "pi_life", customer: `cus_${o.tenantId}`, amount_total: 99900, currency: "usd" } as never);
    expect(bought).not.toBeNull();
    const recorded = await recordLifetimePurchase(bought!, new Date());
    expect(recorded).toMatchObject({ applied: true, alsoPaying: null });
    expect(await liveLifetimePlan(db, o.tenantId)).toMatchObject({ planKey: "crew:once:usd" });
    const standing = (await loadCompanyPlan(db, { tenantId: o.tenantId, trialStartedAt: null, trialDays: 0, plans })).standing;
    expect(standing).toMatchObject({ state: "active", open: true, until: null, lifetime: true });

    await expect(own.billing.subscribeToPlan({ tenantId: o.tenantId, tierKey: "crew", interval: "month", currency: "usd" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(own.billing.buyLifetime({ tenantId: o.tenantId, tierKey: "crew", currency: "usd" })).rejects.toMatchObject({ code: "CONFLICT" });
    const admin = await staff("ext_bill_admin8", "admin");
    await expect(admin.billing.compPlan({ tenantId: o.tenantId, tierKey: "crew", months: 3 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await admin.billing.companyBilling({ tenantId: o.tenantId })).plan).toMatchObject({ lifetime: true });

    // Nothing renews, so the owner has nothing to cancel (a period-end cancel would end it today).
    await expect(own.account.cancelSubscription({ tenantId: o.tenantId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await liveLifetimePlan(db, o.tenantId)).not.toBeNull();

    // Refunded in full: ended, with its own audit row.
    const ended = await endLifetimeOnRefund({ tenantId: o.tenantId, paymentIntentId: "pi_life", at: new Date(Date.now() + 1000) });
    expect(ended).toMatchObject({ ended: true, result: { status: "canceled" } });
    expect(await liveLifetimePlan(db, o.tenantId)).toBeNull();
    expect(await auditActions(o.tenantId)).toEqual(expect.arrayContaining(["billing.subscription.lifetime", "billing.lifetime.refunded"]));
  });

  it("is refused beside a plan paid by card (nobody pays twice), and before anything reaches Stripe", async () => {
    const o = await owner("ext_bill_life2", "life2@bill.test");
    await paying("sub_life2", o.tenantId, "price_crew:month:usd");
    fake.calls.length = 0;
    await expect(createCaller(createScaffoldContext({ principal: o.principal })).billing.buyLifetime({ tenantId: o.tenantId, tierKey: "crew", currency: "usd" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fake.calls.some((c) => c.method === "checkout.sessions.create")).toBe(false);
  });

  it("a lifetime purchase naming a plan row the record doesn't sell outright is refused loudly", async () => {
    await expect(
      recordLifetimePurchase({ tenantId: "t_x", planKey: "crew:month:usd", tierKey: "crew", paymentIntentId: "pi_x", customerId: null, amountMinor: 1n, currency: "usd" }, new Date()),
    ).rejects.toThrow(/one-time price/);
    const rows = await db.select().from(subscriptions).where(and(eq(subscriptions.tenantId, "t_x")));
    expect(rows).toEqual([]);
  });
});
