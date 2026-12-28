"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { PaymentElementForm } from "@/components/checkout/PaymentElementForm";
import { StripeProvider } from "@/components/checkout/StripeProvider";
import { Notice, buttonClass } from "@/components/ui";
import { api } from "@/trpc/client";

/**
 * "UPDATE CARD", ON OUR OWN PAGE (create-app 0.48): a SetupIntent from
 * `billing.startCardUpdate`, confirmed in the shared Payment Element form.
 * Nothing is charged by saving it; once Stripe confirms, the return page (and
 * the webhook) make it the card the plan is charged on, and pay a failed
 * invoice with it.
 */
export function CardUpdateForm({ tenantId }: { readonly tenantId: string }) {
  const start = api.billing.startCardUpdate.useMutation();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start.mutate({ tenantId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (start.error) {
    return (
      <div className="flex flex-col gap-3">
        <Notice tone="danger" role="alert" title="The card can't be changed right now">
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
  if (!start.data) return <p className="text-sm text-ink-muted">Preparing a secure form…</p>;

  return (
    <StripeProvider clientSecret={start.data.clientSecret}>
      <PaymentElementForm
        intent="setup"
        returnPath="/account/billing/checkout/done"
        submitLabel="Save card"
        backHref="/account/billing"
        backLabel="Back to billing"
        footnote="Nothing is charged by saving a card. Card details go straight to Stripe; this site never sees the number."
      />
    </StripeProvider>
  );
}
