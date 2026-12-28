import type Stripe from "stripe";
import {
  applyDefaultPaymentMethod,
  lifetimeFromInvoice,
  lifetimeFromPaymentIntent,
  paymentMethodOfSetupIntent,
  PLAN_PAYMENT_PURPOSE_KEY,
  PLAN_PAYMENT_PURPOSES,
  subscribeFromTrialCard,
  subscriptionSnapshot,
  type AppliedPaymentMethod,
  type LifetimePurchase,
  type StripeClient,
} from "__SCOPE__/stripe";
import { mirrorStripeSubscription, recordLifetimePurchase, type MirrorOutcome } from "@/server/subscription";

/**
 * A PLAN PAID ON OUR OWN PAGE, WRITTEN HERE (create-app 0.48). The three
 * things both the webhook and the return page do, in one place so the two can
 * never disagree:
 *
 *   syncPlanSubscription   read a subscription from Stripe now and mirror it
 *                          (the return page doesn't wait for the webhook)
 *   recordLifetimeFrom     a plan bought outright: from its paid invoice or
 *                          its PaymentIntent, with both ids on the row
 *   saveCardFrom           a card saved through a SetupIntent becomes the one
 *                          the company is charged on, and a failed invoice is
 *                          paid with it; its subscriptions re-mirrored. A
 *                          trial checkout's card starts the plan here
 *                          (create-app 0.48.2: the subscription is made only
 *                          once the card is saved)
 *
 * Each is safe to run twice (the webhook and the return page usually both
 * do): the mirror keeps the newest observation, a purchase is recorded once
 * per payment, the default card is set to the same card, and a trial's card
 * starts one plan, ever (`subscribeFromTrialCard`).
 */

/** Read a subscription from Stripe as it is now, and mirror it. */
export async function syncPlanSubscription(
  client: StripeClient,
  subscriptionId: string,
  observedBy: string,
  at: Date = new Date(),
): Promise<MirrorOutcome> {
  const subscription = await client.stripe.subscriptions.retrieve(subscriptionId);
  return mirrorStripeSubscription(subscriptionSnapshot(subscription), { observedAt: at, observedBy });
}

/**
 * A plan bought outright, recorded from whichever object said it was paid.
 * An invoice event may not carry the PaymentIntent: the invoice is read again
 * with `payments`, so the refund rule has the id to match.
 */
export async function recordLifetimeFrom(
  client: StripeClient,
  paid: { readonly invoice: Stripe.Invoice } | { readonly intent: Stripe.PaymentIntent },
  at: Date,
): Promise<{ readonly bought: LifetimePurchase | null; readonly recorded: Awaited<ReturnType<typeof recordLifetimePurchase>> | null }> {
  let bought: LifetimePurchase | null;
  if ("invoice" in paid) {
    bought = lifetimeFromInvoice(paid.invoice);
    if (bought !== null && bought.paymentIntentId === null && paid.invoice.id) {
      bought = lifetimeFromInvoice(await client.stripe.invoices.retrieve(paid.invoice.id, { expand: ["payments"] })) ?? bought;
    }
  } else {
    bought = lifetimeFromPaymentIntent(paid.intent);
  }
  if (bought === null) return { bought: null, recorded: null };
  return { bought, recorded: await recordLifetimePurchase(bought, at) };
}

/** Is this SetupIntent a card the in-app checkout saved (a new card, or a trial's)? */
export function isPlanCardSetup(intent: Stripe.SetupIntent): boolean {
  const purpose = intent.metadata?.[PLAN_PAYMENT_PURPOSE_KEY];
  return (purpose === PLAN_PAYMENT_PURPOSES.card || purpose === PLAN_PAYMENT_PURPOSES.trialCard) && Boolean(intent.metadata?.["tenantId"]);
}

/** What saving a card did: the default card applied, and the plan a trial checkout's card started. */
export interface SavedCard extends AppliedPaymentMethod {
  /** The plan subscription a trial checkout's card started (or had already started), else null. */
  readonly planSubscriptionId: string | null;
  /** A trial checkout's card, but there was already a live plan: no second one was started. */
  readonly alreadyPaying: boolean;
}

/**
 * A CARD SAVED (setup_intent.succeeded, or the return page): the default for
 * the company's customer and its live plan subscriptions, a failed invoice
 * paid with it, and those subscriptions mirrored as Stripe now holds them (a
 * plan that was past due shows paid at once). A TRIAL CHECKOUT'S card then
 * starts the plan on the trial (`subscribeFromTrialCard`, create-app
 * 0.48.2): opening the checkout made no subscription, so nothing is a plan
 * until a card is saved. That plan is mirrored at once too. Null for a
 * SetupIntent that isn't one of ours or hasn't succeeded.
 */
export async function saveCardFrom(client: StripeClient, intent: Stripe.SetupIntent, observedBy: string): Promise<SavedCard | null> {
  if (!isPlanCardSetup(intent)) return null;
  const paymentMethodId = paymentMethodOfSetupIntent(intent);
  const customerId = typeof intent.customer === "string" ? intent.customer : (intent.customer?.id ?? null);
  const tenantId = intent.metadata?.["tenantId"] ?? "";
  if (paymentMethodId === null || customerId === null || tenantId === "") return null;
  const applied = await applyDefaultPaymentMethod(client, { customerId, tenantId, paymentMethodId });
  for (const subscriptionId of applied.subscriptionIds) {
    await syncPlanSubscription(client, subscriptionId, observedBy);
  }
  // Null for a card update, or a trial card made before 0.48.2 (its subscription already exists).
  const started = await subscribeFromTrialCard(client, intent);
  if (started?.kind === "subscribed") {
    await syncPlanSubscription(client, started.subscriptionId, observedBy);
  }
  return {
    ...applied,
    planSubscriptionId: started?.kind === "subscribed" ? started.subscriptionId : null,
    alreadyPaying: started?.kind === "already_paying",
  };
}
