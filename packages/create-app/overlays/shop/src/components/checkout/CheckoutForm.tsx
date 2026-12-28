"use client";

import { useEffect, useRef } from "react";
import { formatMinor } from "__SCOPE__/catalog";
import { api } from "@/trpc/client";
import { Card, CardBody, CardHeader, Notice } from "@/components/ui";
// SHARED with a plan's checkout and "Update card" (create-app 0.48): one
// Payment Element form, one appearance, in the stripe overlay.
import { PaymentElementForm } from "./PaymentElementForm";
import { StripeProvider } from "./StripeProvider";

/**
 * Where Stripe sends the customer back to. Relative on purpose — resolved
 * against `window.location.origin` at submit time rather than against
 * NEXT_PUBLIC_APP_URL, because a preview deployment and a laptop have different
 * origins and a return URL pointing at the wrong one strands the customer on
 * another environment's success page after their card has already been charged.
 */
const RETURN_PATH = "/checkout/success";

export interface CheckoutFormProps {
  readonly variantId: string;
  readonly quantity: number;
  readonly productName: string;
  readonly variantName: string;
  readonly unitPriceMinor: bigint;
  readonly currency: string;
  /** NULL for a one-time purchase; `"month"` / `"year"` for a subscription. */
  readonly interval: "month" | "year" | null;
}

/**
 * The whole in-app payment flow, minus the summary the server already rendered.
 *
 * Order of operations, and why it is this way round: the PaymentIntent is
 * created FIRST, on mount, because `<Elements>` cannot be configured without a
 * client secret and Stripe refuses to let one be swapped in after mount. The
 * alternative — Stripe's deferred-intent mode, where the amount is passed to
 * Elements and the intent is created on submit — puts the amount in the browser
 * as a rendering input, and an amount that lives in the browser is an amount
 * somebody edits. Creating it up front costs one API call on a page a customer
 * has already decided to open.
 */
export function CheckoutForm(props: CheckoutFormProps) {
  const totalMinor = props.unitPriceMinor * BigInt(props.quantity);
  const createIntent = api.checkout.createIntent.useMutation();

  // Fired once. React 19 Strict Mode runs effects twice in development, and the
  // server-side idempotency key means the second call returns the same intent
  // rather than a second charge — but it is still a wasted Stripe round trip
  // and a second entry in the API log that looks like a bug during debugging.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    createIntent.mutate({ variantId: props.variantId, quantity: props.quantity });
    // Intentionally mount-only. `createIntent` is a new object identity on every
    // render, so listing it would re-run this effect forever.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const summary = (
    <CardHeader
      title={props.productName}
      hint={
        props.interval === null
          ? `${props.variantName} × ${props.quantity}`
          : `${props.variantName} × ${props.quantity} · billed every ${props.interval}`
      }
      actions={
        <span className="text-sm font-semibold tabular-nums">
          {/* formatMinor, never `total / 100`. JPY has no minor unit, so the
              division renders ¥1,000 as ¥10 — a hundredfold error that looks
              like a plausible price. */}
          {formatMinor(totalMinor, props.currency)}
        </span>
      }
    />
  );

  return (
    <Card>
      {summary}
      <CardBody>
        {createIntent.isPending && (
          <p className="text-sm text-ink-muted">Preparing a secure payment…</p>
        )}

        {createIntent.error && (
          <Notice tone="danger" role="alert" title="This cannot be paid for right now">
            {/* The server's own message. It distinguishes "sold out" from "not
                synced to Stripe" from "payments are switched off", and each one
                needs a different person to fix it. */}
            {createIntent.error.message}
          </Notice>
        )}

        {createIntent.data?.status === "no_payment_due" && (
          <Notice tone="info" title="Nothing to pay today">
            This subscription starts on a trial or its first invoice is fully
            discounted, so Stripe has no payment to collect. It is recorded
            against your account and will bill at the end of the period.
          </Notice>
        )}

        {createIntent.data?.status === "requires_payment" && (
          <StripeProvider clientSecret={createIntent.data.clientSecret}>
            <PaymentElementForm
              intent="payment"
              returnPath={RETURN_PATH}
              submitLabel={
                props.interval !== null
                  ? `Subscribe — ${formatMinor(totalMinor, props.currency)}`
                  : `Pay ${formatMinor(totalMinor, props.currency)}`
              }
              backHref="/products"
              backLabel="Back to products"
              footnote="Card details go straight to Stripe from your browser. They never reach this application’s servers."
            />
          </StripeProvider>
        )}
      </CardBody>
    </Card>
  );
}
