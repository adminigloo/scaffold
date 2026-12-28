"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { Button, Notice } from "@/components/ui";

/**
 * THE CARD FORM, ON OUR OWN PAGE (create-app 0.48). The one Payment Element
 * form every checkout in this app uses: the shop's (`CheckoutForm`), a plan's
 * (`PlanCheckoutForm`) and "Update card" (`CardUpdateForm`). Render it inside
 * `<StripeProvider clientSecret>`.
 *
 *   intent="payment"  pays now: `stripe.confirmPayment`
 *   intent="setup"    saves the card, nothing charged: `stripe.confirmSetup`
 *
 * Where Stripe sends the person back is `returnPath`, resolved against
 * `window.location.origin` at submit time, never a build-time URL: a preview
 * deployment and a laptop have different origins, and a return URL pointing at
 * the wrong one strands someone whose card was already charged. Stripe adds
 * the intent's id, its client secret and `redirect_status`; the return page
 * reads the intent itself (`redirect_status` is a value anyone can type).
 */
export interface PaymentElementFormProps {
  readonly intent: "payment" | "setup";
  /** "/checkout/success", "/account/billing/checkout/done?for=plan", … */
  readonly returnPath: string;
  /** The button: "Pay $49.00", "Save card", "Start my plan". */
  readonly submitLabel: string;
  /** The way back without paying. */
  readonly backHref: string;
  readonly backLabel: string;
  /** Under the button. Defaults to where the card details go. */
  readonly footnote?: ReactNode;
}

export function PaymentElementForm(props: PaymentElementFormProps) {
  // INSIDE `<Elements>`: these read its context and are null until Stripe.js
  // has loaded, which is why the button waits on `!stripe` rather than on a
  // loading flag of our own that could disagree on a slow connection.
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements) return;

    setSubmitting(true);
    setFailure(null);

    const return_url = new URL(props.returnPath, window.location.origin).toString();
    const { error } =
      props.intent === "setup"
        ? await stripe.confirmSetup({ elements, confirmParams: { return_url } })
        : await stripe.confirmPayment({ elements, confirmParams: { return_url } });

    // ONLY REACHED WHEN IT FAILED AT ONCE. Anything that worked, or needs the
    // person to do something (3-D Secure, a bank app), navigates away to the
    // return page instead, so there is no success branch here.
    if (error) {
      setSubmitting(false);
      // Stripe's own words ("Your card has insufficient funds."): the one thing
      // the person can act on. A generic "it failed" becomes a support email.
      setFailure(
        error.message ??
          (props.intent === "setup"
            ? "The card couldn't be saved. Check the details and try again, or use another card."
            : "The payment didn't go through. Check the details and try again, or use another card."),
      );
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <PaymentElement
        options={{ layout: "tabs" }}
        onLoadError={(event) =>
          setFailure(event.error.message ?? "The card form couldn't be loaded. Reload the page to try again.")
        }
      />

      {failure && (
        <Notice tone="danger" role="alert" title={props.intent === "setup" ? "The card wasn't saved" : "Payment declined"}>
          {failure}
        </Notice>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={props.backHref} className="text-sm text-ink-muted underline underline-offset-2">
          {props.backLabel}
        </Link>
        <Button
          type="submit"
          variant="primary"
          // `submitting` too: a double click would confirm the same intent twice
          // and show a spurious "already succeeded" on the slower one.
          disabled={!stripe || submitting}
        >
          {submitting ? (props.intent === "setup" ? "Saving…" : "Confirming…") : props.submitLabel}
        </Button>
      </div>

      <p className="text-xs text-ink-muted">
        {props.footnote ?? "Card details go straight to Stripe from your browser. They never reach this site's servers."}
      </p>
    </form>
  );
}
