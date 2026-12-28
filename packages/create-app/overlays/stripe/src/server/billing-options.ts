/**
 * HOW THIS APP TAKES A PLAN'S PAYMENT (create-app 0.48).
 *
 * THE DEFAULT IS IN-APP, AND BOTH ARE OFF. A plan is bought on this app's own
 * page, `/account/billing/checkout`, with Stripe's Payment Element inside it
 * (the same card form the shop uses), and the card is changed on
 * `/account/billing/card`. Nobody is sent to a Stripe-hosted page, popup or
 * portal.
 *
 * A PROJECT MAY OPT IN, here and only here, by setting a switch to `true`:
 *
 *   hostedCheckout   `billing.subscribeToPlan` and `billing.buyLifetime` open
 *                    Stripe's hosted Checkout again (and the plan chooser
 *                    sends people there); the webhook also records a plan
 *                    bought outright from `checkout.session.completed`.
 *   customerPortal   the billing page shows "Manage billing", which opens
 *                    Stripe's customer portal (`account.billingPortal`).
 *
 * Off, the procedures refuse in plain words, so neither can be reached by
 * calling them directly either.
 *
 * HOW A PLAN MAY BE PAID (create-app 0.48.1): `planPaymentMethods`, card
 * only by default. Add "us_bank_account" to also take a US bank account (it
 * clears in a few days; the plan shows as processing until then). It goes on
 * the subscription, the lifetime invoice and "Update card" alike. An edited copy of this file is kept by
 * `create-app upgrade` (it writes a `.new` beside it instead).
 */
export interface BillingOptions {
  readonly hostedCheckout: boolean;
  readonly customerPortal: boolean;
  /** Card only by default; add "us_bank_account" to take a US bank account too. */
  readonly planPaymentMethods?: readonly ("card" | "us_bank_account")[];
}

export const billingOptions: BillingOptions = {
  hostedCheckout: false,
  customerPortal: false,
  planPaymentMethods: ["card"],
};
