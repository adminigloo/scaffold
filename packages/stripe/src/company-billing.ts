import type Stripe from "stripe";
import type { StripeClient } from "./client.js";

/**
 * SELLING A PLAN TO A COMPANY, THE PARTS STAFF AND THE OWNER SEE (stripe 0.8):
 *
 *   ensureCompanyPrice      one company's own Price, on the tier's Product
 *   repriceSubscriptionItem  move a paying company onto it, from its next renewal
 *   checkoutTrialEnd        the app's free trial carried into Stripe's checkout
 *   lifetimeFromCheckoutSession  a plan bought outright, read off a paid Session
 *   listCustomerInvoices    the invoices, as the billing page and Ops list them
 *   stripeDashboardUrl      a link into the right (test or live) dashboard
 *   testClocksAllowed / createTestClockCustomer / advanceTestClock
 *                           fast-forwarding a renewal, never in production
 *
 * Every function that talks to Stripe takes the client; none reads the
 * environment, so each is exercised in tests with a hand-built fake.
 */

// ---------------------------------------------------------------------------
// A price for one company
// ---------------------------------------------------------------------------

export interface EnsureCompanyPriceInput {
  readonly tenantId: string;
  /** The company's name, for the Price's nickname in the dashboard ("Custom: Acme Shades"). */
  readonly companyName: string;
  readonly tierKey: string;
  /** The tier's plan row on this cadence (`crew:month:usd`): what the mirror maps the Price back to. */
  readonly planKey: string;
  /** `once` (stripe 0.8, in-app checkout): a one-time Price, to buy the plan outright at the company's own price. */
  readonly interval: "month" | "year" | "once";
  readonly currency: string;
  readonly unitAmountMinor: bigint;
  /** The tier's EXISTING Product (`plans.stripe_product_id`), so the invoice line names the plan. */
  readonly productId: string;
}

export interface EnsuredCompanyPrice {
  readonly priceId: string;
  /** True when this call created the Price. */
  readonly created: boolean;
}

/** Stripe rejects an amount over eight digits. */
const MAX_AMOUNT_MINOR = 99_999_999n;

/**
 * ONE COMPANY'S OWN PRICE for a tier (stripe 0.8), on the tier's existing
 * Product, so its invoices read "Crew, monthly: $39.00" like everyone
 * else's, and repricing the public plan never touches it. Not a coupon: a
 * coupon shows as a discount line and ends or stacks in ways nobody agreed to.
 *
 * Stamped `{ planKey, tierKey, tenantId }`, which is what the subscription
 * mirror already reads off a Price it hasn't cached (the Price's own stamp),
 * so a subscription on it is recorded on the right plan with no other change.
 *
 * IDEMPOTENT: a lookup key per company and plan row (`company:<tenant>:<plan>`)
 * finds a Price already made for the same amount; a new amount makes a new
 * Price and moves the key to it. Double clicks share one idempotency key.
 */
export async function ensureCompanyPrice(client: StripeClient, input: EnsureCompanyPriceInput): Promise<EnsuredCompanyPrice> {
  if (input.unitAmountMinor < 0n || input.unitAmountMinor > MAX_AMOUNT_MINOR) {
    throw new RangeError(`A company's price must be between 0 and ${MAX_AMOUNT_MINOR} minor units.`);
  }
  const amount = Number(input.unitAmountMinor);
  const currency = input.currency.toLowerCase();
  const lookupKey = `company:${input.tenantId}:${input.planKey}`.slice(0, 200);
  const named = await client.stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  const existing = named.data[0];
  if (
    existing &&
    existing.unit_amount === amount &&
    existing.currency === currency &&
    (input.interval === "once" ? !existing.recurring : existing.recurring?.interval === input.interval) &&
    (typeof existing.product === "string" ? existing.product : existing.product.id) === input.productId
  ) {
    return { priceId: existing.id, created: false };
  }
  const created = await client.stripe.prices.create(
    {
      product: input.productId,
      unit_amount: amount,
      currency,
      ...(input.interval === "once" ? {} : { recurring: { interval: input.interval } }),
      nickname: `Custom: ${input.companyName}`.slice(0, 250),
      lookup_key: lookupKey,
      transfer_lookup_key: true,
      metadata: { planKey: input.planKey, tierKey: input.tierKey, tenantId: input.tenantId },
    },
    { idempotencyKey: `company_price:${input.tenantId}:${input.planKey}:${amount}` },
  );
  return { priceId: created.id, created: true };
}

export interface RepriceSubscriptionItemInput {
  readonly subscriptionId: string;
  /** The line's item; omitted, the subscription must have exactly one. */
  readonly itemId?: string;
  readonly newPriceId: string;
  readonly idempotencyKey: string;
}

/**
 * Move a paying company's item onto a new Price FROM ITS NEXT RENEWAL
 * (`proration_behavior: "none"`): nothing is charged or credited today, and
 * the next invoice is at the new amount. What setting a custom price does
 * when the company already pays on that cadence. Returns the subscription as
 * Stripe left it, for the mirror.
 */
export async function repriceSubscriptionItem(client: StripeClient, input: RepriceSubscriptionItemInput): Promise<Stripe.Subscription> {
  const subscription = await client.stripe.subscriptions.retrieve(input.subscriptionId);
  const items = subscription.items?.data ?? [];
  const item = input.itemId !== undefined ? items.find((each) => each.id === input.itemId) : items.length === 1 ? items[0] : undefined;
  if (!item) {
    throw new Error(
      input.itemId !== undefined
        ? `Subscription ${subscription.id} no longer has item ${input.itemId}. Reload and try again.`
        : `Subscription ${subscription.id} has ${items.length} items; name the one to reprice.`,
    );
  }
  if (item.price.id === input.newPriceId) return subscription;
  return client.stripe.subscriptions.update(
    subscription.id,
    { items: [{ id: item.id, price: input.newPriceId }], proration_behavior: "none" },
    { idempotencyKey: input.idempotencyKey },
  );
}

// ---------------------------------------------------------------------------
// The app's free trial, carried to checkout
// ---------------------------------------------------------------------------

/** Stripe refuses a `trial_end` less than 48 hours away. */
export const CHECKOUT_TRIAL_MIN_LEAD_MS = 48 * 60 * 60 * 1000;

/**
 * THE FREE DAYS A COMPANY HAS LEFT, AS STRIPE'S `trial_end` (stripe 0.8):
 * unix seconds when the app's own trial ends more than 48 hours from now
 * (Stripe's floor), else null. Passed to a subscription checkout, the card is
 * saved today and first charged on the day the free trial would have ended,
 * so paying early never costs the days left.
 */
export function checkoutTrialEnd(trialEndsAt: Date | null, now: Date = new Date()): number | null {
  if (trialEndsAt === null) return null;
  if (trialEndsAt.getTime() - now.getTime() <= CHECKOUT_TRIAL_MIN_LEAD_MS) return null;
  return Math.floor(trialEndsAt.getTime() / 1000);
}

// ---------------------------------------------------------------------------
// A plan bought outright
// ---------------------------------------------------------------------------

/** The metadata a lifetime checkout stamps, on the Session and its PaymentIntent: `purchase: "lifetime"`. */
export const LIFETIME_PURCHASE = "lifetime";

/** What a paid lifetime checkout bought, read off the Session. */
export interface LifetimePurchase {
  readonly tenantId: string;
  /** The plan row (`crew:once:usd`). */
  readonly planKey: string;
  readonly tierKey: string;
  readonly paymentIntentId: string | null;
  /**
   * The Stripe invoice that is the purchase's receipt (stripe 0.8, in-app
   * checkout; a hosted checkout's own invoice when it made one). Optional so
   * a value built before it existed still fits.
   */
  readonly invoiceId?: string | null;
  readonly customerId: string | null;
  /** What was paid, in minor units of `currency`. */
  readonly amountMinor: bigint | null;
  readonly currency: string | null;
}

/**
 * A plan bought OUTRIGHT (stripe 0.8), from a `checkout.session.completed`
 * (or `.async_payment_succeeded`) Session: the Session must be `mode:
 * "payment"`, PAID, and stamped `purchase: "lifetime"` with a tenant, a plan
 * row and a tier. Anything else is null — a shop order, an unpaid Session,
 * something this application didn't make — and is somebody else's to handle.
 */
export function lifetimeFromCheckoutSession(session: Stripe.Checkout.Session): LifetimePurchase | null {
  if (session.mode !== "payment" || session.payment_status !== "paid") return null;
  const metadata = session.metadata ?? {};
  if (metadata["purchase"] !== LIFETIME_PURCHASE) return null;
  const tenantId = metadata["tenantId"]?.trim();
  const planKey = metadata["planKey"]?.trim();
  const tierKey = metadata["tierKey"]?.trim();
  if (!tenantId || !planKey || !tierKey) return null;
  const intent = session.payment_intent;
  const customer = session.customer;
  return {
    tenantId,
    planKey,
    tierKey,
    paymentIntentId: intent === null || intent === undefined ? null : typeof intent === "string" ? intent : intent.id,
    invoiceId: session.invoice === null || session.invoice === undefined ? null : typeof session.invoice === "string" ? session.invoice : (session.invoice.id ?? null),
    customerId: customer === null || customer === undefined ? null : typeof customer === "string" ? customer : customer.id,
    amountMinor: typeof session.amount_total === "number" ? BigInt(session.amount_total) : null,
    currency: session.currency ?? null,
  };
}

// ---------------------------------------------------------------------------
// Invoices, as a person reads them
// ---------------------------------------------------------------------------

/** One invoice, as the billing page and the operator's card list it (stripe 0.8). */
export interface CustomerInvoice {
  readonly id: string;
  /** Stripe leaves it null on a draft; never replaced with the id. */
  readonly number: string | null;
  /** `paid`, `open`, `void`, `uncollectible`, `draft`. */
  readonly status: string | null;
  /** "Paid", "Due", "Void", "Not collected", "Draft". */
  readonly statusWords: string;
  /** What was taken. */
  readonly amountPaidMinor: bigint;
  /** What is still owed (an open invoice). */
  readonly amountDueMinor: bigint;
  readonly totalMinor: bigint;
  readonly currency: string;
  readonly createdAt: Date;
  /** Stripe's own page for it (pay, download, receipt). */
  readonly hostedUrl: string | null;
  readonly pdfUrl: string | null;
}

const INVOICE_STATUS_WORDS: Readonly<Record<string, string>> = {
  paid: "Paid",
  open: "Due",
  void: "Void",
  uncollectible: "Not collected",
  draft: "Draft",
};

/** One Stripe invoice as a `CustomerInvoice`. Pure. */
export function customerInvoice(invoice: Stripe.Invoice): CustomerInvoice {
  return {
    id: invoice.id ?? "",
    number: invoice.number ?? null,
    status: invoice.status ?? null,
    statusWords: INVOICE_STATUS_WORDS[invoice.status ?? ""] ?? (invoice.status ?? "Unknown"),
    amountPaidMinor: BigInt(invoice.amount_paid ?? 0),
    amountDueMinor: BigInt(invoice.amount_remaining ?? invoice.amount_due ?? 0),
    totalMinor: BigInt(invoice.total ?? 0),
    currency: invoice.currency,
    createdAt: new Date(invoice.created * 1000),
    hostedUrl: invoice.hosted_invoice_url ?? null,
    pdfUrl: invoice.invoice_pdf ?? null,
  };
}

/**
 * A customer's newest invoices, LIVE from Stripe (never stored here: a second
 * copy of financial records is wrong the first time a webhook is missed).
 * Drafts are left out: nobody has been billed by one yet.
 */
export async function listCustomerInvoices(
  client: StripeClient,
  input: { readonly customerId: string; readonly limit?: number },
): Promise<readonly CustomerInvoice[]> {
  const listed = await client.stripe.invoices.list({ customer: input.customerId, limit: Math.min(Math.max(input.limit ?? 6, 1), 100) });
  return listed.data.filter((invoice) => invoice.status !== "draft").map(customerInvoice);
}

// ---------------------------------------------------------------------------
// The dashboard
// ---------------------------------------------------------------------------

/** Is this a test-mode key (`sk_test_…` / `rk_test_…`)? A missing key is not. */
export function isTestModeKey(secretKey: string | null | undefined): boolean {
  return typeof secretKey === "string" && /^(sk|rk)_test_/.test(secretKey);
}

/**
 * A link into Stripe's dashboard for this deployment's mode: test pages for a
 * test key, live pages otherwise. `path` like `customers/cus_123`.
 */
export function stripeDashboardUrl(secretKey: string | null | undefined, path: string): string {
  const clean = path.replace(/^\/+/, "");
  return `https://dashboard.stripe.com/${isTestModeKey(secretKey) ? "test/" : ""}${clean}`;
}

// ---------------------------------------------------------------------------
// Test clocks: fast-forwarding a renewal, on a test deployment only
// ---------------------------------------------------------------------------

/**
 * May this deployment use Stripe test clocks? Only with a TEST key and
 * outside production — both, never either. A test clock moves time for one
 * test customer; on a live key the API refuses it anyway, and in production
 * nobody should be making test customers.
 */
export function testClocksAllowed(input: { readonly secretKey: string | null | undefined; readonly appEnv: string }): boolean {
  return isTestModeKey(input.secretKey) && input.appEnv !== "production";
}

export interface TestClockCustomerInput {
  readonly tenantId: string;
  readonly name: string | null;
  readonly email: string | null;
  /** Where the clock starts. Default now. */
  readonly frozenTime?: Date;
}

/**
 * A TEST CLOCK and a customer on it, stamped with the tenant
 * (`metadata.tenantId`), so the company's next checkout finds and reuses this
 * customer (`resolveStripeCustomer` searches by it; Stripe's search index
 * takes about a minute). Advancing the clock past a period end makes Stripe
 * renew, and `invoice.paid` reaches the webhook like any renewal.
 */
export async function createTestClockCustomer(
  client: StripeClient,
  input: TestClockCustomerInput,
): Promise<{ readonly clockId: string; readonly customerId: string; readonly frozenTime: Date }> {
  const frozen = input.frozenTime ?? new Date();
  const clock = await client.stripe.testHelpers.testClocks.create({
    frozen_time: Math.floor(frozen.getTime() / 1000),
    name: `Test clock for ${input.name ?? input.tenantId}`.slice(0, 300),
  });
  const customer = await client.stripe.customers.create({
    test_clock: clock.id,
    metadata: { tenantId: input.tenantId, testClock: clock.id },
    ...(input.name ? { name: input.name } : {}),
    ...(input.email ? { email: input.email } : {}),
  });
  return { clockId: clock.id, customerId: customer.id, frozenTime: new Date(clock.frozen_time * 1000) };
}

/**
 * Move a test clock forward to `to` (Stripe only goes forward). Stripe
 * advances in the background (`status: "advancing"`, usually a minute or
 * two) and sends the events that fall in between (renewals, `invoice.paid`)
 * to the webhook. `frozenTime` is the clock's time as Stripe answered, which
 * while it is advancing is still the time BEFORE the move; `targetTime` is
 * where it is going (stripe 0.8.1: say that one).
 */
export async function advanceTestClock(
  client: StripeClient,
  input: { readonly clockId: string; readonly to: Date },
): Promise<{ readonly clockId: string; readonly status: string; readonly frozenTime: Date; readonly targetTime: Date }> {
  const current = await client.stripe.testHelpers.testClocks.retrieve(input.clockId);
  const target = Math.floor(input.to.getTime() / 1000);
  if (target <= current.frozen_time) {
    throw new RangeError("A test clock only moves forward. Pick a later time.");
  }
  if (current.status === "advancing") {
    throw new RangeError("The test clock is still moving. Wait for it to finish (a minute or two), then move it again.");
  }
  const moved = await client.stripe.testHelpers.testClocks.advance(input.clockId, { frozen_time: target });
  return { clockId: moved.id, status: moved.status, frozenTime: new Date(moved.frozen_time * 1000), targetTime: new Date(target * 1000) };
}

/** Where a test clock stands (stripe 0.8.1): `ready`, `advancing` or `internal_failure`, and its time. Null when it's gone. */
export async function testClockStatus(
  client: StripeClient,
  clockId: string,
): Promise<{ readonly clockId: string; readonly status: string; readonly frozenTime: Date } | null> {
  try {
    const clock = await client.stripe.testHelpers.testClocks.retrieve(clockId);
    if ((clock as { deleted?: boolean }).deleted) return null;
    return { clockId: clock.id, status: clock.status, frozenTime: new Date(clock.frozen_time * 1000) };
  } catch (error) {
    if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "resource_missing") return null;
    throw error;
  }
}
