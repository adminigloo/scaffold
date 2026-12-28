import { randomUUID, timingSafeEqual } from "node:crypto";
import type Stripe from "stripe";
import type { StripeClient } from "./client.js";
import { LIFETIME_PURCHASE, type LifetimePurchase } from "./company-billing.js";
import { isPlanSubscriptionFor } from "./plan-change.js";

/**
 * A PLAN BOUGHT ON OUR OWN PAGE (stripe 0.8, in-app checkout). No Stripe
 * Checkout, no popup, no portal: the card is typed into Stripe's Payment
 * Element inside the app's own page, and everything Stripe needs to take the
 * money is created here, on the server, first.
 *
 *   startPlanSubscription   month or year. Paid now: a subscription created
 *                           `default_incomplete`, its first invoice PAID
 *                           through `confirmation_secret`. During the app's
 *                           free trial (stripe 0.9): NO subscription yet, only
 *                           a SetupIntent that saves the card (nothing
 *                           charged); the plan is started on the trial by
 *                           `subscribeFromTrialCard` once the card is saved.
 *   startLifetimeInvoice    once: a real Stripe invoice (number, PDF,
 *                           receipt) with one item, finalized and paid
 *                           through its `confirmation_secret`.
 *   startCardUpdate         a SetupIntent for a new card;
 *   applyDefaultPaymentMethod  makes it the card the customer and its live
 *                           plan subscriptions are charged on, and retries a
 *                           failed invoice with it.
 *
 * ONE PENDING ATTEMPT AT A TIME. A retry (a reload, a second tab, Back) finds
 * the attempt already waiting at Stripe and reuses it; an attempt for
 * something else (another plan, another cadence) is cancelled or voided
 * first, so there is never more than one thing a card can be confirmed
 * against. Creation goes through an idempotency key derived from what is
 * being bought and how many attempts came before, so a double click makes one
 * subscription or one invoice, never two.
 *
 * Every function takes the client; none reads the environment, so each is
 * proved in tests with a hand-built fake.
 */

// ---------------------------------------------------------------------------
// What the platform endpoint listens to
// ---------------------------------------------------------------------------

/**
 * THE EVENTS THE PLATFORM WEBHOOK ENDPOINT IS SUBSCRIBED TO (stripe 0.8),
 * for the in-app checkout. Enable exactly these on "Events on your account"
 * in Stripe's dashboard (test and live):
 *
 *   customer.subscription.created / .updated / .deleted   the mirror
 *   invoice.paid / invoice.payment_failed                 renewals, and a plan bought outright
 *   payment_intent.succeeded / .payment_failed            a plan bought outright, and shop orders
 *   setup_intent.succeeded                                a card saved: made the default (and a trial's plan started)
 *   charge.refunded                                       a refund of a plan bought outright (and shop orders)
 */
export const PLATFORM_WEBHOOK_EVENT_TYPES = [
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "setup_intent.succeeded",
  "charge.refunded",
] as const satisfies readonly Stripe.Event["type"][];

/**
 * Only for a project that opted in to Stripe's HOSTED checkout: a plan bought
 * outright on Stripe's own page is recorded from its session.
 */
export const HOSTED_CHECKOUT_EVENT_TYPES = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
] as const satisfies readonly Stripe.Event["type"][];

/** The metadata key that says why an intent or subscription exists. */
export const PLAN_PAYMENT_PURPOSE_KEY = "purpose";

/** Its values: what the webhook and the return page branch on. */
export const PLAN_PAYMENT_PURPOSES = {
  /** A subscription's first invoice (month or year). Its money is the mirror's. */
  subscription: "plan_subscription",
  /** The card saved during the free trial; since 0.9 the subscription is made once it is (`subscribeFromTrialCard`). */
  trialCard: "plan_trial_card",
  /** A new card from "Update card". */
  card: "card_update",
  /** A plan bought outright (also stamped `purchase: "lifetime"`). */
  lifetime: LIFETIME_PURCHASE,
} as const;

export type PlanPaymentPurpose = (typeof PLAN_PAYMENT_PURPOSES)[keyof typeof PLAN_PAYMENT_PURPOSES];

/**
 * HOW A PLAN IS PAID, BY DEFAULT (stripe 0.8.1): a card, and nothing else.
 * Left to Stripe's automatic methods, the Payment Element offered bank
 * debits, Cash App Pay, Klarna and more for a plan, several of which can't
 * be charged again at a renewal. Pass `paymentMethodTypes` (e.g.
 * `["card", "us_bank_account"]`) to offer more; it goes on the subscription,
 * the lifetime invoice and every SetupIntent made here alike.
 */
export const DEFAULT_PLAN_PAYMENT_METHOD_TYPES: readonly string[] = ["card"];

/** The methods to put on a plan's objects: the caller's list, else card only. Never empty. */
function planMethods(types: readonly string[] | undefined): string[] {
  const list = (types ?? DEFAULT_PLAN_PAYMENT_METHOD_TYPES).map((type) => type.trim()).filter((type) => type.length > 0);
  return list.length > 0 ? [...new Set(list)] : [...DEFAULT_PLAN_PAYMENT_METHOD_TYPES];
}

/**
 * The PaymentIntent (`pi_…`) or SetupIntent (`seti_…`) a client secret
 * belongs to: Stripe's secrets are `<id>_secret_<tail>`. Null for anything
 * else. An invoice's `confirmation_secret` is its PaymentIntent's secret, so
 * this names the PaymentIntent even when the invoice's `payments` list
 * doesn't (stripe 0.8.1).
 */
export function intentIdOfClientSecret(secret: string | null | undefined): string | null {
  if (!secret) return null;
  const at = secret.indexOf("_secret_");
  if (at <= 0) return null;
  const id = secret.slice(0, at);
  return /^(pi|seti)_[A-Za-z0-9]+$/.test(id) ? id : null;
}

// ---------------------------------------------------------------------------
// Refusals, in words
// ---------------------------------------------------------------------------

export type PlanCheckoutErrorCode = "already_paying" | "lifetime_paid";

/**
 * A plan checkout Stripe's own state says must not start (stripe 0.8). The
 * message is the owner's words, ready to show.
 */
export class PlanCheckoutError extends Error {
  readonly name = "PlanCheckoutError";
  constructor(
    readonly code: PlanCheckoutErrorCode,
    message: string,
    /** The Stripe status that decided it, when there is one. */
    readonly status: string | null = null,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// The step the browser takes next
// ---------------------------------------------------------------------------

/**
 * WHAT THE PAYMENT ELEMENT DOES NEXT, as the server decided it.
 *
 *   setup        save the card (`stripe.confirmSetup`): nothing is charged
 *                until `firstChargeAt`. During a free trial there is no
 *                subscription yet (`subscriptionId: null`): it is made once
 *                the card is saved (`subscribeFromTrialCard`).
 *   payment      pay now (`stripe.confirmPayment`): `amountDueMinor`
 *   nothing_due  nothing to collect (a price of 0, or a 100% discount)
 */
export type PlanPaymentStep =
  | {
      readonly kind: "setup";
      readonly clientSecret: string;
      /** `seti_…` */
      readonly intentId: string;
      /** Null for a trial checkout (stripe 0.9): the subscription waits for the card. */
      readonly subscriptionId: string | null;
      readonly firstChargeAt: Date;
      readonly reused: boolean;
    }
  | {
      readonly kind: "payment";
      readonly clientSecret: string;
      /** `pi_…`, when Stripe names it. */
      readonly intentId: string | null;
      readonly subscriptionId: string | null;
      readonly invoiceId: string | null;
      readonly amountDueMinor: bigint;
      readonly currency: string;
      readonly reused: boolean;
    }
  | {
      readonly kind: "nothing_due";
      readonly subscriptionId: string | null;
      readonly invoiceId: string | null;
      readonly reused: boolean;
    };

// ---------------------------------------------------------------------------
// Month or year
// ---------------------------------------------------------------------------

/** Statuses at Stripe that mean "this company already has a plan" (once its card is in). */
const LIVE_AT_STRIPE: readonly Stripe.Subscription.Status[] = ["active", "trialing", "past_due", "unpaid", "paused"];
/** Statuses that will never take a payment again. */
const TERMINAL: readonly Stripe.Subscription.Status[] = ["canceled", "incomplete_expired"];

function idOf(value: string | { readonly id: string } | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : value.id;
}

/**
 * IS THIS SUBSCRIPTION AN ATTEMPT STILL WAITING FOR THE CARD? `incomplete`
 * (its first invoice unpaid), or on a free trial with its pending SetupIntent
 * not yet confirmed and no card on it. Either is the one pending attempt a
 * retry reuses, or cleans up when something else is chosen.
 */
export function isPendingPlanSubscription(subscription: Stripe.Subscription): boolean {
  if (subscription.status === "incomplete") return true;
  if (subscription.status !== "trialing") return false;
  if (idOf(subscription.default_payment_method as string | { id: string } | null) !== null) return false;
  const pending = subscription.pending_setup_intent;
  if (pending === null || pending === undefined) return false;
  if (typeof pending === "string") return true;
  return pending.status !== "succeeded" && pending.status !== "canceled";
}

export interface StartPlanSubscriptionInput {
  /** The company's ONE Stripe customer (`prepareCompanyCheckout` / `resolveStripeCustomer`). */
  readonly customerId: string;
  readonly tenantId: string;
  /** The Price charged: the list Price, or the company's own (`ensureCompanyPrice`). */
  readonly priceId: string;
  /**
   * Stamped on the subscription, so every event it ever sends names the plan
   * (tier key, plan row, line, the person). `tenantId` is added here. During
   * a trial it rides on the SetupIntent as JSON (`planMetadata`, at most 500
   * characters, Stripe's limit for one value) until the subscription is made.
   */
  readonly metadata: Readonly<Record<string, string>>;
  /**
   * The app's free trial end as Stripe's `trial_end` (`checkoutTrialEnd`), or
   * null to charge now. With it, only the card is saved now; the plan starts
   * on the trial once it is (`subscribeFromTrialCard`) and is first charged
   * then.
   */
  readonly trialEnd: number | null;
  /** Stripe Tax on the subscription (off unless the project switched it on). */
  readonly automaticTax?: boolean;
  /** How it may be paid (stripe 0.8.1). Default card only (`DEFAULT_PLAN_PAYMENT_METHOD_TYPES`). */
  readonly paymentMethodTypes?: readonly string[];
}

/** Does this pending attempt buy exactly what is being asked for, paid now? */
function sameAttempt(subscription: Stripe.Subscription, input: StartPlanSubscriptionInput): boolean {
  const items = subscription.items?.data ?? [];
  if (items.length !== 1 || items[0]?.price?.id !== input.priceId) return false;
  return subscription.status === "incomplete";
}

/**
 * Stop an abandoned attempt. When Stripe refuses, the attempt is read again:
 * one already ended (another tab got there first) is fine; anything else is
 * thrown, because an attempt left alive could still be paid.
 */
async function cancelAbandoned(client: StripeClient, subscriptionId: string): Promise<void> {
  try {
    // Marked first, so an attempt nobody paid never counts as "had a plan"
    // (`hadPlanAtStripe`: a free trial is for someone who never had one).
    await client.stripe.subscriptions.update(subscriptionId, { metadata: { [ABANDONED_KEY]: "1" } });
    await client.stripe.subscriptions.cancel(subscriptionId);
  } catch (error) {
    if (isMissing(error)) return;
    const now = await client.stripe.subscriptions.retrieve(subscriptionId);
    if (!TERMINAL.includes(now.status)) throw error;
  }
}

/** Void a waiting lifetime invoice (delete a draft), with the same re-read on a refusal. */
async function closeAbandonedInvoice(client: StripeClient, invoice: Stripe.Invoice): Promise<void> {
  const id = invoice.id!;
  try {
    if (invoice.status === "draft") await client.stripe.invoices.del(id);
    else await client.stripe.invoices.voidInvoice(id);
  } catch (error) {
    if (isMissing(error)) return;
    const now = await client.stripe.invoices.retrieve(id);
    if (now.status !== "void" && now.status !== "uncollectible") throw error;
  }
}

/** The metadata an abandoned attempt is marked with before it is cancelled. */
const ABANDONED_KEY = "abandonedAttempt";

/**
 * HAS THIS TENANT EVER HAD A PLAN AT STRIPE (stripe 0.8)? A subscription that
 * started (paid, or a trial with its card), ended ones included. An attempt
 * nobody finished (still waiting, expired unpaid, or cancelled as abandoned)
 * doesn't count, and nor does a shop subscription. A free trial at Stripe
 * (`trial_period_days`-style) is only for someone who never had a plan.
 */
export async function hadPlanAtStripe(client: StripeClient, input: { readonly customerId: string; readonly tenantId: string }): Promise<boolean> {
  const listed = await client.stripe.subscriptions.list({ customer: input.customerId, status: "all", limit: 100, expand: ["data.pending_setup_intent"] });
  return listed.data.some(
    (subscription) =>
      isPlanSubscriptionFor(subscription, input.tenantId) &&
      !isPendingPlanSubscription(subscription) &&
      subscription.status !== "incomplete_expired" &&
      subscription.metadata?.[ABANDONED_KEY] !== "1",
  );
}

/** Stripe's answer for an object that no longer exists. */
function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "resource_missing";
}

/** Stripe's answer to one idempotency key reused with other parameters. */
function isIdempotencyConflict(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { type?: unknown }).type === "idempotency_error";
}

const SUBSCRIPTION_EXPAND = ["latest_invoice.confirmation_secret", "latest_invoice.payments", "pending_setup_intent"];

/**
 * START (OR PICK UP) A COMPANY'S MONTHLY OR YEARLY PLAN, to be paid on our own
 * page (stripe 0.8).
 *
 *   1. Stripe's own list decides, not your tables (whose copy arrives by
 *      webhook seconds later): a plan already paid for is refused
 *      (`PlanCheckoutError("already_paying")`).
 *   2. An attempt already waiting for this exact plan is REUSED: the same
 *      client secret, the same invoice. Any other waiting attempt is
 *      cancelled, so only one can ever be paid.
 *   3. DURING THE FREE TRIAL (`trialEnd`, stripe 0.9): NO SUBSCRIPTION IS
 *      MADE. Opening the page must never sign a company up: a subscription
 *      made here was mirrored as a real plan ("Your card is on file"), and a
 *      customer that already had a default card was charged at the trial's
 *      end without typing anything. Every pending plan subscription of the
 *      tenant is cancelled, and the step is "setup": a SetupIntent for the
 *      card, stamped `purpose: "plan_trial_card"` with the Price, the trial's
 *      end and the plan's metadata (`trialPriceId`, `trialEnd`,
 *      `planMetadata`). One still waiting for this exact plan is reused;
 *      other waiting ones are cancelled. The subscription is made only once
 *      the card is saved, by `subscribeFromTrialCard` (the webhook and the
 *      return page both call it).
 *   4. Paid now: any trial card still waiting is cancelled (a card saved
 *      later in another tab must not start a second plan), then a
 *      subscription is created `payment_behavior: "default_incomplete"` with
 *      the card saved to it (`save_default_payment_method:
 *      "on_subscription"`), and its first invoice's `confirmation_secret` is
 *      the "payment" step.
 *
 * The SetupIntent or PaymentIntent is stamped with the tenant and its purpose
 * so the webhook can tell it from a shop order.
 */
export async function startPlanSubscription(client: StripeClient, input: StartPlanSubscriptionInput): Promise<PlanPaymentStep> {
  const listed = await client.stripe.subscriptions.list({
    customer: input.customerId,
    status: "all",
    limit: 100,
    expand: ["data.pending_setup_intent"],
  });
  const mine = listed.data.filter((subscription) => isPlanSubscriptionFor(subscription, input.tenantId));
  const live = mine.find((subscription) => LIVE_AT_STRIPE.includes(subscription.status) && !isPendingPlanSubscription(subscription));
  if (live) throw alreadyPaying(live.status);

  if (input.trialEnd !== null) return startTrialCard(client, input, input.trialEnd, mine);

  // Paying now: a trial's card still waiting in another tab can never start a plan on top of this one.
  await cancelWaitingTrialCards(client, input.customerId, input.tenantId);

  const pending = mine.filter(isPendingPlanSubscription);
  const reuse = pending.find((subscription) => sameAttempt(subscription, input)) ?? null;
  const abandoned = pending.filter((subscription) => subscription !== reuse);
  for (const subscription of abandoned) await cancelAbandoned(client, subscription.id);

  if (reuse !== null) {
    const current = await client.stripe.subscriptions.retrieve(reuse.id, { expand: SUBSCRIPTION_EXPAND });
    return stepForSubscription(client, current, input, true);
  }

  // THE GENERATION: how many attempts came before this one. Part of the
  // idempotency key, so a double click (same generation) makes one
  // subscription, and a fresh attempt after one was cancelled makes a new one
  // rather than replaying the dead one.
  const generation = mine.filter((subscription) => TERMINAL.includes(subscription.status)).length + abandoned.length;
  const seen = new Set(mine.map((subscription) => subscription.id));
  const params: Stripe.SubscriptionCreateParams = {
    customer: input.customerId,
    items: [{ price: input.priceId, quantity: 1 }],
    payment_behavior: "default_incomplete",
    payment_settings: {
      save_default_payment_method: "on_subscription",
      payment_method_types: planMethods(input.paymentMethodTypes) as Stripe.SubscriptionCreateParams.PaymentSettings.PaymentMethodType[],
    },
    ...(input.automaticTax === true ? { automatic_tax: { enabled: true } } : {}),
    metadata: { ...input.metadata, tenantId: input.tenantId },
    expand: SUBSCRIPTION_EXPAND,
  };
  const baseKey = `plan_subscription:${input.tenantId}:${input.priceId}:now:${generation}`.slice(0, 255);

  let created: Stripe.Subscription | null = null;
  try {
    created = await client.stripe.subscriptions.create(params, { idempotencyKey: baseKey });
  } catch (error) {
    if (!isIdempotencyConflict(error)) throw error;
  }
  // A replay of an attempt already seen (and not reusable), or of one that has
  // ended since: made again under a fresh key.
  if (created === null || seen.has(created.id) || TERMINAL.includes(created.status)) {
    created = await client.stripe.subscriptions.create(params, { idempotencyKey: `${baseKey}:${randomUUID()}`.slice(0, 255) });
  }

  // TWO TABS, TWO DIFFERENT PLANS, AT ONCE: each made its own attempt before
  // seeing the other's. Whichever sweeps last cancels the other, so at most
  // one can be paid.
  const after = await client.stripe.subscriptions.list({ customer: input.customerId, status: "all", limit: 100, expand: ["data.pending_setup_intent"] });
  for (const other of after.data) {
    if (other.id !== created.id && isPlanSubscriptionFor(other, input.tenantId) && isPendingPlanSubscription(other)) {
      await cancelAbandoned(client, other.id);
    }
  }

  return stepForSubscription(client, created, input, false);
}

function alreadyPaying(status: string): PlanCheckoutError {
  if (status === "past_due" || status === "unpaid") {
    return new PlanCheckoutError(
      "already_paying",
      "The last payment for your plan didn't go through. Update your card on the billing page and it's retried straight away.",
      status,
    );
  }
  return new PlanCheckoutError("already_paying", "You already pay for a plan. Use Change plan on the billing page, so it's never charged twice.", status);
}

/** The next step for a subscription just created or picked up. */
async function stepForSubscription(
  client: StripeClient,
  subscription: Stripe.Subscription,
  input: StartPlanSubscriptionInput,
  reused: boolean,
): Promise<PlanPaymentStep> {
  // A trialing attempt is only ever one made before stripe 0.9 (a trial
  // checkout makes no subscription now; see `startTrialCard`). Kept so such
  // an attempt still reads as a step.
  if (subscription.status === "trialing") {
    const stamp = { tenantId: input.tenantId, [PLAN_PAYMENT_PURPOSE_KEY]: PLAN_PAYMENT_PURPOSES.trialCard, subscriptionId: subscription.id };
    const firstChargeAt = new Date((subscription.trial_end ?? input.trialEnd ?? 0) * 1000);
    let intent: Stripe.SetupIntent | null = null;
    const pending = subscription.pending_setup_intent;
    if (typeof pending === "string") intent = await client.stripe.setupIntents.retrieve(pending);
    else if (pending) intent = pending;
    if (intent !== null && intent.client_secret && intent.status !== "succeeded" && intent.status !== "canceled") {
      if (intent.metadata?.[PLAN_PAYMENT_PURPOSE_KEY] !== PLAN_PAYMENT_PURPOSES.trialCard) {
        await client.stripe.setupIntents.update(intent.id, { metadata: stamp });
      }
      return { kind: "setup", clientSecret: intent.client_secret, intentId: intent.id, subscriptionId: subscription.id, firstChargeAt, reused };
    }
    // Stripe made no SetupIntent (it does when the customer has no card): one of ours, for this subscription.
    const own = await client.stripe.setupIntents.create(
      { customer: input.customerId, usage: "off_session", payment_method_types: planMethods(input.paymentMethodTypes), metadata: stamp },
      { idempotencyKey: `plan_trial_card:${subscription.id}` },
    );
    if (!own.client_secret) throw new Error(`Stripe returned SetupIntent ${own.id} with no client secret.`);
    return { kind: "setup", clientSecret: own.client_secret, intentId: own.id, subscriptionId: subscription.id, firstChargeAt, reused };
  }

  const invoice = typeof subscription.latest_invoice === "object" ? subscription.latest_invoice : null;
  const secret = invoice?.confirmation_secret?.client_secret ?? null;
  if (subscription.status !== "incomplete" || invoice === null || secret === null) {
    return { kind: "nothing_due", subscriptionId: subscription.id, invoiceId: invoice?.id ?? null, reused };
  }
  // Off `payments` when Stripe lists it; else off the confirmation secret,
  // which is the PaymentIntent's own (stripe 0.8.1: a finalized invoice's
  // `payments` can come back without it).
  const intentId = paymentIntentOfInvoice(invoice) ?? intentIdOfClientSecret(secret);
  if (intentId !== null) {
    // A subscription's metadata never reaches the PaymentIntent its invoice
    // makes: stamped here, so the webhook can tell it from a shop order.
    await client.stripe.paymentIntents.update(intentId, {
      metadata: { tenantId: input.tenantId, [PLAN_PAYMENT_PURPOSE_KEY]: PLAN_PAYMENT_PURPOSES.subscription, subscriptionId: subscription.id },
    });
  }
  return {
    kind: "payment",
    clientSecret: secret,
    intentId,
    subscriptionId: subscription.id,
    invoiceId: invoice.id ?? null,
    amountDueMinor: BigInt(invoice.amount_due ?? 0),
    currency: invoice.currency,
    reused,
  };
}

/**
 * The PaymentIntent an invoice is collected through, off its `payments` list
 * (`invoice.payment_intent` was removed in 2025-03-31.basil; expand
 * `payments`).
 */
export function paymentIntentOfInvoice(invoice: Stripe.Invoice): string | null {
  for (const payment of invoice.payments?.data ?? []) {
    const intent = payment.payment?.payment_intent;
    const id = idOf(intent as string | { id: string } | null | undefined);
    if (id !== null) return id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// During the free trial: the card first, the subscription after (stripe 0.9)
// ---------------------------------------------------------------------------

/** SetupIntent statuses that still wait for the person's card (it can still be confirmed). */
const SETUP_WAITING: readonly Stripe.SetupIntent.Status[] = ["requires_payment_method", "requires_confirmation", "requires_action"];

/** Stripe's limit on one metadata value. */
const METADATA_VALUE_MAX = 500;

/** A trial must have more than this left for the plan to start on it; less, and the saved card is charged now. */
const TRIAL_KEEP_MIN_SECONDS = 60 * 60;

function isWaitingSetupIntent(intent: Stripe.SetupIntent): boolean {
  return SETUP_WAITING.includes(intent.status);
}

/** A SetupIntent a trial checkout made for this tenant (not a card update, not one made before 0.9). */
function isTrialCheckoutIntentFor(intent: Stripe.SetupIntent, tenantId: string): boolean {
  const metadata = intent.metadata ?? {};
  return (
    metadata[PLAN_PAYMENT_PURPOSE_KEY] === PLAN_PAYMENT_PURPOSES.trialCard &&
    metadata["tenantId"] === tenantId &&
    (metadata["trialPriceId"] ?? "").trim() !== ""
  );
}

/**
 * Stop a SetupIntent nobody should confirm any more. When Stripe refuses, it
 * is read again: one that can no longer be confirmed (succeeded, cancelled,
 * processing) is fine; one still waiting is thrown, because its card could
 * still start a plan.
 */
async function cancelWaitingSetupIntent(client: StripeClient, intentId: string): Promise<void> {
  try {
    await client.stripe.setupIntents.cancel(intentId);
  } catch (error) {
    if (isMissing(error)) return;
    const now = await client.stripe.setupIntents.retrieve(intentId);
    if (isWaitingSetupIntent(now)) throw error;
  }
}

/**
 * Cancel every trial-checkout SetupIntent of this tenant still waiting for a
 * card: paying now, or buying outright, means a card saved later in another
 * tab must never start a monthly plan on top of it. Answers how many.
 */
async function cancelWaitingTrialCards(client: StripeClient, customerId: string, tenantId: string): Promise<number> {
  const listed = await client.stripe.setupIntents.list({ customer: customerId, limit: 100 });
  const waiting = listed.data.filter((intent) => isTrialCheckoutIntentFor(intent, tenantId) && isWaitingSetupIntent(intent));
  for (const intent of waiting) await cancelWaitingSetupIntent(client, intent.id);
  return waiting.length;
}

/**
 * THE TRIAL CHECKOUT'S STEP: a SetupIntent for the card, and nothing else.
 * `mine` is the tenant's plan subscriptions, already checked for a live one.
 */
async function startTrialCard(
  client: StripeClient,
  input: StartPlanSubscriptionInput,
  trialEnd: number,
  mine: readonly Stripe.Subscription[],
): Promise<PlanPaymentStep> {
  // A trial attempt never reuses a subscription: one still waiting (made
  // before 0.9, or an unpaid pay-now attempt from another tab) is cancelled.
  for (const subscription of mine.filter(isPendingPlanSubscription)) await cancelAbandoned(client, subscription.id);

  const planMetadata = JSON.stringify(input.metadata);
  if (planMetadata.length > METADATA_VALUE_MAX) {
    throw new Error(
      `The plan's metadata is ${planMetadata.length} characters as JSON, and Stripe keeps at most ${METADATA_VALUE_MAX} in one ` +
        `metadata value, so the trial's SetupIntent can't carry it to the subscription. Pass startPlanSubscription less metadata.`,
    );
  }
  const methods = planMethods(input.paymentMethodTypes);
  const automaticTax = input.automaticTax === true;
  const firstChargeAt = new Date(trialEnd * 1000);

  const listed = await client.stripe.setupIntents.list({ customer: input.customerId, limit: 100 });
  const ours = listed.data.filter((intent) => isTrialCheckoutIntentFor(intent, input.tenantId));
  const waiting = ours.filter(isWaitingSetupIntent);
  const same = (intent: Stripe.SetupIntent): boolean => {
    const metadata = intent.metadata ?? {};
    return (
      Boolean(intent.client_secret) &&
      metadata["trialPriceId"] === input.priceId &&
      metadata["trialEnd"] === String(trialEnd) &&
      metadata["planMetadata"] === planMetadata &&
      (metadata["automaticTax"] === "true") === automaticTax &&
      sameMethods(intent.payment_method_types, methods)
    );
  };
  const reuse = waiting.find(same) ?? null;
  const abandoned = waiting.filter((intent) => intent !== reuse);
  for (const intent of abandoned) await cancelWaitingSetupIntent(client, intent.id);
  if (reuse !== null && reuse.client_secret) {
    return { kind: "setup", clientSecret: reuse.client_secret, intentId: reuse.id, subscriptionId: null, firstChargeAt, reused: true };
  }

  // THE GENERATION, as for a subscription: a double click (same generation)
  // makes one SetupIntent; a fresh attempt after one was cancelled or used
  // makes a new one rather than replaying the dead one.
  const generation = ours.filter((intent) => !isWaitingSetupIntent(intent)).length + abandoned.length;
  const seen = new Set(ours.map((intent) => intent.id));
  const params: Stripe.SetupIntentCreateParams = {
    customer: input.customerId,
    usage: "off_session",
    payment_method_types: methods,
    metadata: {
      [PLAN_PAYMENT_PURPOSE_KEY]: PLAN_PAYMENT_PURPOSES.trialCard,
      tenantId: input.tenantId,
      trialPriceId: input.priceId,
      trialEnd: String(trialEnd),
      planMetadata,
      ...(automaticTax ? { automaticTax: "true" } : {}),
    },
  };
  const baseKey = `plan_trial_setup:${input.tenantId}:${input.priceId}:${trialEnd}:${generation}`.slice(0, 255);
  let made: Stripe.SetupIntent | null = null;
  try {
    made = await client.stripe.setupIntents.create(params, { idempotencyKey: baseKey });
  } catch (error) {
    if (!isIdempotencyConflict(error)) throw error;
  }
  // A replay of one already seen (and not reusable), or of one no longer
  // waiting: made again under a fresh key.
  if (made === null || seen.has(made.id) || !isWaitingSetupIntent(made)) {
    made = await client.stripe.setupIntents.create(params, { idempotencyKey: `${baseKey}:${randomUUID()}`.slice(0, 255) });
  }
  if (!made.client_secret) throw new Error(`Stripe returned SetupIntent ${made.id} with no client secret.`);
  return { kind: "setup", clientSecret: made.client_secret, intentId: made.id, subscriptionId: null, firstChargeAt, reused: false };
}

/** What `subscribeFromTrialCard` did. */
export type SubscribeFromTrialCardResult =
  /** The plan this card started: made now (`created`), or already made by an earlier call. */
  | { readonly kind: "subscribed"; readonly subscriptionId: string; readonly created: boolean }
  /** The tenant already had a live plan: no second one was started. */
  | { readonly kind: "already_paying"; readonly subscriptionId: string };

/** The plan's metadata a trial SetupIntent carried, as an object of strings; empty when it can't be read. */
function planMetadataOf(text: string | undefined): Record<string, string> {
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

/**
 * A TRIAL'S CARD IS SAVED: NOW THE PLAN STARTS (stripe 0.9). Run when a
 * SetupIntent from a trial checkout (`startPlanSubscription` with
 * `trialEnd`) has succeeded: by `setup_intent.succeeded` and by the return
 * page, so it is safe to run twice.
 *
 *   - Null for anything else: another purpose, one made before 0.9 (no
 *     `trialPriceId`), not succeeded, or no card or customer on it.
 *   - The subscription this SetupIntent already started (stamped
 *     `trialSetupIntentId`, ended ones included) is answered, never a second.
 *   - A live plan already there: `already_paying`, nothing made.
 *   - Otherwise the tenant's pending plan subscriptions are cancelled and one
 *     is made on the saved card (`default_payment_method`), on the trial when
 *     it still has more than an hour to run; else with no trial, charged now
 *     (`payment_behavior: "allow_incomplete"`). Stamped with the plan's
 *     metadata, the tenant and `trialSetupIntentId`; keyed by the SetupIntent.
 */
export async function subscribeFromTrialCard(client: StripeClient, intent: Stripe.SetupIntent): Promise<SubscribeFromTrialCardResult | null> {
  const metadata = intent.metadata ?? {};
  if (metadata[PLAN_PAYMENT_PURPOSE_KEY] !== PLAN_PAYMENT_PURPOSES.trialCard) return null;
  const priceId = (metadata["trialPriceId"] ?? "").trim();
  const tenantId = (metadata["tenantId"] ?? "").trim();
  if (priceId === "" || tenantId === "" || intent.status !== "succeeded") return null;
  const paymentMethodId = paymentMethodOfSetupIntent(intent);
  const customerId = idOf(intent.customer as string | { id: string } | null);
  if (paymentMethodId === null || customerId === null) return null;

  const listPlans = async () => {
    const listed = await client.stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100, expand: ["data.pending_setup_intent"] });
    return listed.data.filter((subscription) => isPlanSubscriptionFor(subscription, tenantId));
  };
  const startedBy = (subscription: Stripe.Subscription) => subscription.metadata?.["trialSetupIntentId"] === intent.id;

  const mine = await listPlans();
  const already = mine.find(startedBy);
  if (already) return { kind: "subscribed", subscriptionId: already.id, created: false };
  const live = mine.find((subscription) => LIVE_AT_STRIPE.includes(subscription.status) && !isPendingPlanSubscription(subscription));
  if (live) return { kind: "already_paying", subscriptionId: live.id };
  for (const subscription of mine.filter(isPendingPlanSubscription)) await cancelAbandoned(client, subscription.id);

  const trialEnd = Number(metadata["trialEnd"]);
  const keepTrial = Number.isFinite(trialEnd) && trialEnd > Math.floor(Date.now() / 1000) + TRIAL_KEEP_MIN_SECONDS;
  const params: Stripe.SubscriptionCreateParams = {
    customer: customerId,
    items: [{ price: priceId, quantity: 1 }],
    default_payment_method: paymentMethodId,
    payment_settings: {
      save_default_payment_method: "on_subscription",
      payment_method_types: planMethods(intent.payment_method_types) as Stripe.SubscriptionCreateParams.PaymentSettings.PaymentMethodType[],
    },
    ...(keepTrial
      ? { trial_end: trialEnd, trial_settings: { end_behavior: { missing_payment_method: "cancel" } } }
      : { payment_behavior: "allow_incomplete" }),
    ...(metadata["automaticTax"] === "true" ? { automatic_tax: { enabled: true } } : {}),
    metadata: { ...planMetadataOf(metadata["planMetadata"]), tenantId, trialSetupIntentId: intent.id },
  };
  try {
    const created = await client.stripe.subscriptions.create(params, { idempotencyKey: `plan_trial_subscription:${intent.id}` });
    return { kind: "subscribed", subscriptionId: created.id, created: true };
  } catch (error) {
    // The webhook and the return page at the same moment: the other one made it.
    const made = (await listPlans()).find(startedBy);
    if (made) return { kind: "subscribed", subscriptionId: made.id, created: false };
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Once: a plan bought outright, on a real invoice
// ---------------------------------------------------------------------------

export interface StartLifetimeInvoiceInput {
  readonly customerId: string;
  readonly tenantId: string;
  /** The tier's one-time Price, or the company's own (`ensureCompanyPrice` with `once`). */
  readonly priceId: string;
  /** What that Price charges, in minor units: a waiting invoice for another amount is voided. */
  readonly amountMinor: bigint;
  readonly currency: string;
  /** The one-time plan row (`crew:once:usd`) and its tier. */
  readonly planKey: string;
  readonly tierKey: string;
  readonly userId: string | null;
  /** On the invoice: "Crew, paid once". */
  readonly description: string;
  /**
   * The invoices of the outright purchases this application has ALREADY
   * RECORDED (live or ended, `lifetimePurchases` in @adminigloo/billing). A
   * paid lifetime invoice that isn't one of them was paid moments ago and
   * its event hasn't landed: refused, so nobody pays twice.
   */
  readonly recordedInvoiceIds: readonly string[];
  readonly automaticTax?: boolean;
  /** How it may be paid (stripe 0.8.1). Default card only (`DEFAULT_PLAN_PAYMENT_METHOD_TYPES`). */
  readonly paymentMethodTypes?: readonly string[];
}

function isLifetimeInvoiceFor(invoice: Stripe.Invoice, tenantId: string): boolean {
  return invoice.metadata?.["purchase"] === LIFETIME_PURCHASE && invoice.metadata?.["tenantId"] === tenantId;
}

/**
 * BUY A PLAN OUTRIGHT ON OUR OWN PAGE, WITH A REAL INVOICE (stripe 0.8): one
 * invoice, one item (the one-time Price), finalized with `auto_advance:
 * false` so Stripe never tries a card by itself, and paid in the browser
 * through its `confirmation_secret`. The company gets Stripe's numbered
 * invoice, PDF and receipt, like every renewal.
 *
 * Stamped `purchase: "lifetime"` (and the tenant, plan row, tier, Price and
 * amount) on the invoice and its PaymentIntent: `invoice.paid` and
 * `payment_intent.succeeded` record the plan from it (`lifetimeFromInvoice`,
 * `lifetimeFromPaymentIntent`), with the PaymentIntent and invoice ids.
 *
 * One waiting invoice at a time: the same purchase picks up the invoice
 * already open (or the draft a double click is still building); an invoice
 * for anything else is voided (a draft deleted) first. A trial checkout's
 * SetupIntent still waiting for a card is cancelled (stripe 0.9).
 */
export async function startLifetimeInvoice(client: StripeClient, input: StartLifetimeInvoiceInput): Promise<PlanPaymentStep> {
  const listed = await client.stripe.invoices.list({ customer: input.customerId, limit: 100 });
  const mine = listed.data.filter((invoice) => isLifetimeInvoiceFor(invoice, input.tenantId));
  const recorded = new Set(input.recordedInvoiceIds);
  const paidNotRecorded = mine.find((invoice) => invoice.status === "paid" && invoice.id !== undefined && !recorded.has(invoice.id));
  if (paidNotRecorded) {
    throw new PlanCheckoutError(
      "lifetime_paid",
      "This plan is already paid for. It shows on your billing page within a minute; there's nothing more to pay.",
      "paid",
    );
  }
  // Bought outright: a trial's card still waiting in another tab can never start a monthly plan on top of it.
  await cancelWaitingTrialCards(client, input.customerId, input.tenantId);

  const stamp: Record<string, string> = {
    purchase: LIFETIME_PURCHASE,
    [PLAN_PAYMENT_PURPOSE_KEY]: PLAN_PAYMENT_PURPOSES.lifetime,
    tenantId: input.tenantId,
    planKey: input.planKey,
    tierKey: input.tierKey,
    priceId: input.priceId,
    amountMinor: String(input.amountMinor),
    ...(input.userId ? { userId: input.userId } : {}),
  };
  const same = (invoice: Stripe.Invoice) =>
    invoice.metadata?.["planKey"] === input.planKey &&
    invoice.metadata?.["priceId"] === input.priceId &&
    invoice.metadata?.["amountMinor"] === String(input.amountMinor);

  const waiting = mine.filter((invoice) => invoice.status === "open" || invoice.status === "draft");
  const reuse = waiting.find(same) ?? null;
  const abandoned = waiting.filter((invoice) => invoice !== reuse);
  for (const invoice of abandoned) await closeAbandonedInvoice(client, invoice);

  if (reuse !== null && reuse.status === "open") {
    const current = await client.stripe.invoices.retrieve(reuse.id!, { expand: ["confirmation_secret", "payments"] });
    return stepForLifetimeInvoice(client, current, stamp, true);
  }

  let draft: Stripe.Invoice;
  if (reuse !== null) {
    draft = reuse;
  } else {
    const generation = mine.filter((invoice) => invoice.status !== "open" && invoice.status !== "draft").length + abandoned.length;
    const seen = new Set(mine.map((invoice) => invoice.id));
    const params: Stripe.InvoiceCreateParams = {
      customer: input.customerId,
      collection_method: "charge_automatically",
      auto_advance: false,
      pending_invoice_items_behavior: "exclude",
      currency: input.currency.toLowerCase(),
      description: input.description,
      metadata: stamp,
      payment_settings: { payment_method_types: planMethods(input.paymentMethodTypes) as Stripe.InvoiceCreateParams.PaymentSettings.PaymentMethodType[] },
      ...(input.automaticTax === true ? { automatic_tax: { enabled: true } } : {}),
    };
    const baseKey = `lifetime_invoice:${input.tenantId}:${input.planKey}:${input.priceId}:${input.amountMinor}:${generation}`.slice(0, 255);
    let made: Stripe.Invoice | null = null;
    try {
      made = await client.stripe.invoices.create(params, { idempotencyKey: baseKey });
    } catch (error) {
      if (!isIdempotencyConflict(error)) throw error;
    }
    if (made === null || seen.has(made.id) || made.status === "void" || made.status === "paid") {
      made = await client.stripe.invoices.create(params, { idempotencyKey: `${baseKey}:${randomUUID()}`.slice(0, 255) });
    }
    draft = made;
  }

  const invoiceId = draft.id!;
  // The one item, once: a draft picked up after a double click may have it already.
  const lines = draft.lines?.data ?? [];
  if (lines.length === 0) {
    await client.stripe.invoiceItems.create(
      { customer: input.customerId, invoice: invoiceId, pricing: { price: input.priceId }, metadata: stamp },
      { idempotencyKey: `lifetime_item:${invoiceId}` },
    );
  }
  const finalized = await client.stripe.invoices.finalizeInvoice(
    invoiceId,
    { auto_advance: false, expand: ["confirmation_secret", "payments"] },
    { idempotencyKey: `lifetime_finalize:${invoiceId}` },
  );
  return stepForLifetimeInvoice(client, finalized, stamp, reuse !== null);
}

async function stepForLifetimeInvoice(
  client: StripeClient,
  invoice: Stripe.Invoice,
  stamp: Readonly<Record<string, string>>,
  reused: boolean,
): Promise<PlanPaymentStep> {
  const secret = invoice.confirmation_secret?.client_secret ?? null;
  if (invoice.status === "paid" || secret === null || (invoice.amount_due ?? 0) === 0) {
    return { kind: "nothing_due", subscriptionId: null, invoiceId: invoice.id ?? null, reused };
  }
  // Off `payments`, else off the confirmation secret (the PaymentIntent's own):
  // an unstamped PaymentIntent leaves the return page unable to name the
  // purchase (stripe 0.8.1).
  const intentId = paymentIntentOfInvoice(invoice) ?? intentIdOfClientSecret(secret);
  if (intentId !== null) {
    // An invoice's metadata never reaches its PaymentIntent: stamped here, so
    // `payment_intent.succeeded` and a refund can name the purchase.
    await client.stripe.paymentIntents.update(intentId, { metadata: { ...stamp, lifetimeInvoiceId: invoice.id ?? "" } });
  }
  return {
    kind: "payment",
    clientSecret: secret,
    intentId,
    subscriptionId: null,
    invoiceId: invoice.id ?? null,
    amountDueMinor: BigInt(invoice.amount_due ?? 0),
    currency: invoice.currency,
    reused,
  };
}

/** What a stamped lifetime object names, or null when something is missing. */
function lifetimeStamp(metadata: Readonly<Record<string, string>> | null | undefined): { tenantId: string; planKey: string; tierKey: string } | null {
  if (!metadata || metadata["purchase"] !== LIFETIME_PURCHASE) return null;
  const tenantId = metadata["tenantId"]?.trim();
  const planKey = metadata["planKey"]?.trim();
  const tierKey = metadata["tierKey"]?.trim();
  if (!tenantId || !planKey || !tierKey) return null;
  return { tenantId, planKey, tierKey };
}

/**
 * A PLAN BOUGHT OUTRIGHT, read off its PAID invoice (`invoice.paid`), or null
 * for any other invoice (a renewal, a draft, a shop's). The PaymentIntent id
 * is read from `payments` when the event carries it; else null, and the
 * caller retrieves the invoice with `payments` expanded.
 */
export function lifetimeFromInvoice(invoice: Stripe.Invoice): LifetimePurchase | null {
  if (invoice.status !== "paid") return null;
  const stamp = lifetimeStamp(invoice.metadata);
  if (stamp === null) return null;
  return {
    ...stamp,
    paymentIntentId: paymentIntentOfInvoice(invoice),
    invoiceId: invoice.id ?? null,
    customerId: idOf(invoice.customer as string | { id: string } | null),
    amountMinor: BigInt(invoice.amount_paid ?? 0),
    currency: invoice.currency ?? null,
  };
}

/** A PLAN BOUGHT OUTRIGHT, read off its SUCCEEDED PaymentIntent (`payment_intent.succeeded`), or null. */
export function lifetimeFromPaymentIntent(intent: Stripe.PaymentIntent): LifetimePurchase | null {
  if (intent.status !== "succeeded") return null;
  const stamp = lifetimeStamp(intent.metadata);
  if (stamp === null) return null;
  const invoiceId = intent.metadata?.["lifetimeInvoiceId"]?.trim();
  return {
    ...stamp,
    paymentIntentId: intent.id,
    invoiceId: invoiceId ? invoiceId : null,
    customerId: idOf(intent.customer as string | { id: string } | null),
    amountMinor: BigInt(intent.amount_received ?? intent.amount ?? 0),
    currency: intent.currency ?? null,
  };
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

/**
 * A NEW CARD, saved on our own page (stripe 0.8): a SetupIntent for the
 * company's customer (`usage: "off_session"`, so renewals can charge it),
 * stamped `purpose: "card_update"`. One still waiting for a card is reused, so
 * a reload doesn't make another. Nothing is charged.
 */
export async function startCardUpdate(
  client: StripeClient,
  input: {
    readonly customerId: string;
    readonly tenantId: string;
    readonly userId: string | null;
    /** How it may be paid (stripe 0.8.1). Default card only (`DEFAULT_PLAN_PAYMENT_METHOD_TYPES`). */
    readonly paymentMethodTypes?: readonly string[];
  },
): Promise<{ readonly clientSecret: string; readonly intentId: string; readonly reused: boolean }> {
  const listed = await client.stripe.setupIntents.list({ customer: input.customerId, limit: 20 });
  const methods = planMethods(input.paymentMethodTypes);
  const waiting = listed.data.find(
    (intent) =>
      intent.metadata?.[PLAN_PAYMENT_PURPOSE_KEY] === PLAN_PAYMENT_PURPOSES.card &&
      intent.metadata?.["tenantId"] === input.tenantId &&
      intent.status === "requires_payment_method" &&
      intent.client_secret &&
      // One made before 0.8.1 offered every method Stripe allows: not reused.
      sameMethods(intent.payment_method_types, methods),
  );
  if (waiting?.client_secret) return { clientSecret: waiting.client_secret, intentId: waiting.id, reused: true };
  const made = await client.stripe.setupIntents.create(
    {
      customer: input.customerId,
      usage: "off_session",
      payment_method_types: planMethods(input.paymentMethodTypes),
      metadata: {
        tenantId: input.tenantId,
        [PLAN_PAYMENT_PURPOSE_KEY]: PLAN_PAYMENT_PURPOSES.card,
        ...(input.userId ? { userId: input.userId } : {}),
      },
    },
    // Per ten minutes: a double click makes one.
    { idempotencyKey: `card_update:${input.tenantId}:${input.customerId}:${Math.floor(Date.now() / 600_000)}` },
  );
  if (!made.client_secret) throw new Error(`Stripe returned SetupIntent ${made.id} with no client secret.`);
  return { clientSecret: made.client_secret, intentId: made.id, reused: false };
}

/** Does an intent offer exactly these methods (order aside)? A missing list is not a match. */
function sameMethods(listed: readonly string[] | null | undefined, wanted: readonly string[]): boolean {
  if (!listed) return false;
  const have = new Set(listed);
  return have.size === wanted.length && wanted.every((type) => have.has(type));
}

/** The card a succeeded SetupIntent saved (`pm_…`), or null. */
export function paymentMethodOfSetupIntent(intent: Stripe.SetupIntent): string | null {
  if (intent.status !== "succeeded") return null;
  return idOf(intent.payment_method as string | { id: string } | null);
}

export interface ApplyDefaultPaymentMethodInput {
  readonly customerId: string;
  readonly tenantId: string;
  readonly paymentMethodId: string;
  /** Pay the open invoices of a plan whose last payment failed, with the new card. Default true. */
  readonly retryOpenInvoices?: boolean;
}

export interface AppliedPaymentMethod {
  /** The live plan subscriptions now charged on it. */
  readonly subscriptionIds: readonly string[];
  /** Open invoices paid with it now. */
  readonly invoicesPaid: number;
  /** Open invoices it was tried on and declined again (Stripe's words). */
  readonly invoicesDeclined: readonly string[];
}

/**
 * THE NEW CARD IS THE ONE CHARGED (stripe 0.8): the customer's default for
 * invoices, and the default of every live plan subscription of this tenant.
 * A plan whose payment failed has its open invoice paid with it straight away
 * (`retryOpenInvoices`), so "Update card" is also how a failed payment is
 * fixed. Idempotent: run again, nothing changes twice.
 */
export async function applyDefaultPaymentMethod(client: StripeClient, input: ApplyDefaultPaymentMethodInput): Promise<AppliedPaymentMethod> {
  await client.stripe.customers.update(input.customerId, { invoice_settings: { default_payment_method: input.paymentMethodId } });
  const listed = await client.stripe.subscriptions.list({ customer: input.customerId, status: "all", limit: 100 });
  const updated: string[] = [];
  let invoicesPaid = 0;
  const invoicesDeclined: string[] = [];
  for (const subscription of listed.data) {
    if (!isPlanSubscriptionFor(subscription, input.tenantId)) continue;
    if (!["active", "trialing", "past_due", "unpaid", "paused"].includes(subscription.status)) continue;
    if (idOf(subscription.default_payment_method as string | { id: string } | null) !== input.paymentMethodId) {
      await client.stripe.subscriptions.update(subscription.id, { default_payment_method: input.paymentMethodId });
    }
    updated.push(subscription.id);
    if (input.retryOpenInvoices !== false && (subscription.status === "past_due" || subscription.status === "unpaid")) {
      const open = await client.stripe.invoices.list({ subscription: subscription.id, status: "open", limit: 5 });
      for (const invoice of open.data) {
        try {
          await client.stripe.invoices.pay(invoice.id!, { payment_method: input.paymentMethodId });
          invoicesPaid += 1;
        } catch (error) {
          invoicesDeclined.push(
            typeof error === "object" && error !== null && typeof (error as { message?: unknown }).message === "string"
              ? (error as { message: string }).message
              : "The card was declined.",
          );
        }
      }
    }
  }
  return { subscriptionIds: updated, invoicesPaid, invoicesDeclined };
}

/** The card on file, as a person reads it. */
export interface CardOnFile {
  readonly paymentMethodId: string;
  /** "Visa", "Mastercard", or the method's type ("Bank account"). */
  readonly brand: string;
  readonly last4: string | null;
  readonly expMonth: number | null;
  readonly expYear: number | null;
}

const BRAND_WORDS: Readonly<Record<string, string>> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
  diners: "Diners Club",
  jcb: "JCB",
  unionpay: "UnionPay",
};

/** The customer's default card for invoices, or null when none is set. */
export async function cardOnFile(client: StripeClient, customerId: string): Promise<CardOnFile | null> {
  const customer = await client.stripe.customers.retrieve(customerId, { expand: ["invoice_settings.default_payment_method"] });
  if ("deleted" in customer && customer.deleted) return null;
  const method = (customer as Stripe.Customer).invoice_settings?.default_payment_method ?? null;
  if (method === null || typeof method === "string") return method === null ? null : { paymentMethodId: method, brand: "Card", last4: null, expMonth: null, expYear: null };
  if (method.card) {
    return {
      paymentMethodId: method.id,
      brand: BRAND_WORDS[method.card.brand] ?? method.card.brand,
      last4: method.card.last4,
      expMonth: method.card.exp_month,
      expYear: method.card.exp_year,
    };
  }
  return { paymentMethodId: method.id, brand: method.type === "us_bank_account" ? "Bank account" : method.type, last4: method.us_bank_account?.last4 ?? null, expMonth: null, expYear: null };
}

// ---------------------------------------------------------------------------
// Back from the Payment Element
// ---------------------------------------------------------------------------

/**
 * Constant-time comparison of a client secret. The secret is what proves the
 * browser coming back is the one that started the payment; an id in a URL on
 * its own is not.
 */
export function clientSecretMatches(actual: string | null | undefined, provided: string): boolean {
  if (!actual) return false;
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type ReturnedIntent =
  | { readonly kind: "payment"; readonly intent: Stripe.PaymentIntent }
  | { readonly kind: "setup"; readonly intent: Stripe.SetupIntent };

/**
 * THE INTENT THE BROWSER CAME BACK WITH, read from Stripe and only when its
 * client secret matches (Stripe adds `payment_intent` or `setup_intent`, the
 * secret, and `redirect_status` to the return URL). Its OWN status is the
 * truth, never `redirect_status`, which anyone can type into the address
 * bar. Null for a wrong secret, an unknown id or an id of another kind.
 */
export async function readReturnedIntent(
  client: StripeClient,
  input: { readonly intentId: string; readonly clientSecret: string },
): Promise<ReturnedIntent | null> {
  try {
    if (input.intentId.startsWith("seti_")) {
      const intent = await client.stripe.setupIntents.retrieve(input.intentId);
      return clientSecretMatches(intent.client_secret, input.clientSecret) ? { kind: "setup", intent } : null;
    }
    if (input.intentId.startsWith("pi_")) {
      const intent = await client.stripe.paymentIntents.retrieve(input.intentId);
      return clientSecretMatches(intent.client_secret, input.clientSecret) ? { kind: "payment", intent } : null;
    }
  } catch (error) {
    if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "resource_missing") return null;
    throw error;
  }
  return null;
}

/** What a PaymentIntent the browser came back with was for, as far as the return page needs it. */
export interface ReturnedPaymentStamp {
  /**
   * The stamp: the PaymentIntent's own metadata when it carries the tenant,
   * else its invoice's (a plan bought outright: `purchase: "lifetime"`, the
   * tenant, plan row and tier, plus `lifetimeInvoiceId`), else its
   * subscription's (the tenant and `purpose: "plan_subscription"`, plus
   * `subscriptionId`). Empty when none names a tenant.
   */
  readonly metadata: Readonly<Record<string, string>>;
  /** The invoice the PaymentIntent paid (`payments` expanded), when it paid one. */
  readonly invoice: Stripe.Invoice | null;
}

/**
 * WHAT A RETURNED PAYMENT WAS FOR (stripe 0.8.1). The in-app checkout stamps
 * an invoice's PaymentIntent with the tenant and the purchase, but Stripe
 * makes that PaymentIntent itself, and the staging test (2026-12-24) came
 * back from a PAID lifetime invoice to "That payment couldn't be found". So
 * the PaymentIntent's own metadata is used when it names a tenant, and
 * otherwise the invoice it paid is found (`invoicePayments.list` by
 * PaymentIntent) and ITS stamp is used: the lifetime invoice's metadata, or
 * the subscription's (`parent.subscription_details.metadata`). The caller
 * still checks the tenant; nothing here trusts the browser.
 */
export async function stampOfReturnedPayment(client: StripeClient, intent: Stripe.PaymentIntent): Promise<ReturnedPaymentStamp> {
  const own = intent.metadata ?? {};
  const ownInvoiceId = own["lifetimeInvoiceId"]?.trim() || null;
  if ((own["tenantId"] ?? "").trim() !== "" && purposeOf(own) !== null) {
    // Stamped already: the invoice is only extra (both ids on the record), so
    // failing to read it never stops the return page.
    let invoice: Stripe.Invoice | null = null;
    if (ownInvoiceId) {
      try {
        invoice = await retrieveInvoiceQuietly(client, ownInvoiceId);
      } catch {
        invoice = null;
      }
    }
    return { metadata: own, invoice };
  }
  let invoice: Stripe.Invoice | null = null;
  try {
    const paid = await client.stripe.invoicePayments.list({ payment: { type: "payment_intent", payment_intent: intent.id }, limit: 1 });
    const first = paid.data[0];
    const invoiceId = first ? idOf(first.invoice as string | { id: string } | null) : ownInvoiceId;
    if (invoiceId) invoice = await retrieveInvoiceQuietly(client, invoiceId);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  if (invoice === null) return { metadata: own, invoice: null };
  const invoiceStamp = invoice.metadata ?? {};
  if (invoiceStamp["purchase"] === LIFETIME_PURCHASE) {
    return { metadata: { ...invoiceStamp, ...own, lifetimeInvoiceId: invoice.id ?? "" }, invoice };
  }
  const details = invoice.parent?.subscription_details ?? null;
  const subscriptionId = details ? idOf(details.subscription as string | { id: string } | null) : null;
  const subscriptionStamp = details?.metadata ?? {};
  if (subscriptionId !== null && (subscriptionStamp["tenantId"] ?? "") !== "") {
    return {
      metadata: {
        ...own,
        tenantId: subscriptionStamp["tenantId"]!,
        [PLAN_PAYMENT_PURPOSE_KEY]: PLAN_PAYMENT_PURPOSES.subscription,
        subscriptionId,
      },
      invoice,
    };
  }
  return { metadata: own, invoice };
}

async function retrieveInvoiceQuietly(client: StripeClient, invoiceId: string): Promise<Stripe.Invoice | null> {
  try {
    return await client.stripe.invoices.retrieve(invoiceId, { expand: ["payments"] });
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** Where a stamped intent came from: the plan subscription, the trial card, a new card, a purchase outright; null otherwise. */
export function purposeOf(metadata: Readonly<Record<string, string>> | null | undefined): PlanPaymentPurpose | null {
  if (!metadata) return null;
  if (metadata["purchase"] === LIFETIME_PURCHASE) return PLAN_PAYMENT_PURPOSES.lifetime;
  const purpose = metadata[PLAN_PAYMENT_PURPOSE_KEY];
  return (Object.values(PLAN_PAYMENT_PURPOSES) as string[]).includes(purpose ?? "") ? (purpose as PlanPaymentPurpose) : null;
}
