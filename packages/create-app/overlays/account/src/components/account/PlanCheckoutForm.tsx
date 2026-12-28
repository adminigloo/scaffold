"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { PaymentElementForm } from "@/components/checkout/PaymentElementForm";
import { StripeProvider } from "@/components/checkout/StripeProvider";
import { Notice, buttonClass } from "@/components/ui";
import { api } from "@/trpc/client";

/**
 * A PLAN'S CHECKOUT, ON OUR OWN PAGE (create-app 0.48): the shop's Payment
 * Element form (`PaymentElementForm` in `StripeProvider`, shared), driven by
 * `billing.startPlanCheckout`.
 *
 * THE PAYMENT IS MADE ON THE SERVER FIRST, when the page opens: Elements
 * can't mount without a client secret, and the amount must never be something
 * the browser says. Asked once (React's development double effect would
 * otherwise ask twice; the server picks up the same attempt either way, so a
 * reload or a second tab never makes a second one).
 *
 *   setup    the free trial has days left: the card is SAVED, nothing is
 *            charged today, and the first charge date is said plainly
 *   payment  pay now
 */
export interface PlanCheckoutFormProps {
  readonly tenantId: string;
  readonly tierKey: string;
  readonly interval: "month" | "year" | "once";
  readonly currency: string;
}

const RETURN_PATH = "/account/billing/checkout/done";

export function PlanCheckoutForm(props: PlanCheckoutFormProps) {
  const start = api.billing.startPlanCheckout.useMutation();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start.mutate({ tenantId: props.tenantId, tierKey: props.tierKey, interval: props.interval, currency: props.currency });
    // Mount-only on purpose: `start` is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (start.isPending || (!start.data && !start.error)) {
    return <p className="text-sm text-ink-muted">Preparing a secure checkout…</p>;
  }

  if (start.error) {
    return (
      <div className="flex flex-col gap-3">
        <Notice tone="danger" role="alert" title="This plan can't be paid for right now">
          {/* The server's own sentence: "you already pay for a plan", "update
              your card", "this plan isn't sold here". Each says what to do. */}
          {start.error.message}
        </Notice>
        <p>
          <Link href="/account/billing" className={buttonClass("secondary")}>
            Back to billing
          </Link>
        </p>
      </div>
    );
  }

  const step = start.data!;
  if (step.kind === "nothing_due") {
    return (
      <div className="flex flex-col gap-3">
        <Notice tone="info" title="Nothing to pay today">
          There&apos;s no payment to collect for this plan, so it&apos;s on now. Your billing page shows it.
        </Notice>
        <p>
          <Link href="/account/billing" className={buttonClass("primary")}>
            Back to billing
          </Link>
        </p>
      </div>
    );
  }

  const firstCharge = step.kind === "setup" ? formatDay(step.firstChargeOn) : null;
  return (
    <div className="flex flex-col gap-4">
      {step.kind === "setup" ? (
        <Notice tone="info" title={`Nothing is charged today`}>
          Your free trial carries on. Your card is saved now and first charged {step.amount} on {firstCharge}, when the
          trial ends. Cancel before then and you pay nothing.
        </Notice>
      ) : null}
      <StripeProvider clientSecret={step.clientSecret}>
        <PaymentElementForm
          intent={step.kind === "setup" ? "setup" : "payment"}
          returnPath={RETURN_PATH}
          submitLabel={step.kind === "setup" ? `Save card, first charge ${firstCharge}` : `Pay ${step.amount}`}
          backHref="/account/billing"
          backLabel="Back to billing"
        />
      </StripeProvider>
    </div>
  );
}

/** "January 22, 2027", in UTC, the way the billing page says dates. */
function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
}
