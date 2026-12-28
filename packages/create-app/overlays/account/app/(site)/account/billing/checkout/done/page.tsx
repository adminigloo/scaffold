import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { TRPCError } from "@trpc/server";
import { isDbConfigured } from "__SCOPE__/db";
import { RefreshAfterCheckout } from "@/components/account/RefreshAfterCheckout";
import { Notice, buttonClass } from "@/components/ui";
import { db } from "@/db";
import { currentPrincipal } from "@/server/auth";
import type { CheckoutOutcome } from "@/server/routers/billing";
import { currentTenantFor } from "@/server/tenant";
import { api } from "@/trpc/server";

/**
 * WHERE STRIPE'S PAYMENT ELEMENT SENDS SOMEONE BACK (create-app 0.48): a
 * plan's checkout, a plan bought outright, or "Update card". Stripe adds the
 * intent's id, its client secret and `redirect_status` to this address.
 *
 * THE RESULT IS WRITTEN NOW, not only when the webhook lands:
 * `billing.finishCheckout` reads the intent from Stripe (with its own client
 * secret, for this account only), mirrors the subscription, records a plan
 * bought outright, or makes the new card the default. So the billing page is
 * right the moment the person goes back to it. The webhook does the same a
 * moment later and finds nothing left to do.
 *
 * `redirect_status` IS NEVER BELIEVED: it is a value in an address anyone can
 * edit, so "succeeded" typed into it changes nothing. The intent's own status
 * decides what this page says.
 */
export const dynamic = "force-dynamic";

interface DoneParams {
  readonly payment_intent?: string;
  readonly payment_intent_client_secret?: string;
  readonly setup_intent?: string;
  readonly setup_intent_client_secret?: string;
  readonly redirect_status?: string;
}

export default async function CheckoutDonePage({ searchParams }: { readonly searchParams: Promise<DoneParams> }) {
  const params = await searchParams;
  const intentId = params.payment_intent ?? params.setup_intent ?? null;
  const clientSecret = params.payment_intent_client_secret ?? params.setup_intent_client_secret ?? null;

  const principal = await currentPrincipal();
  if (!principal) redirect(`/sign-in?redirect_url=${encodeURIComponent("/account/billing")}`);

  if (intentId === null || clientSecret === null || !isDbConfigured(db)) {
    return (
      <Done tone="info" title="There's nothing to show here">
        This page is where you land after paying or saving a card, and it was opened without one. Your billing page shows
        where your plan stands.
      </Done>
    );
  }

  const tenant = await currentTenantFor(principal.userId);
  if (!tenant) {
    return (
      <Done tone="info" title="There's no account here yet">
        Finish setting up your account first.
      </Done>
    );
  }

  let outcome: CheckoutOutcome;
  try {
    outcome = await (await api()).billing.finishCheckout({ tenantId: tenant.id, intentId, clientSecret });
  } catch (error) {
    // NOT FOUND is our own refusal (a wrong secret, another account's payment).
    // Anything else is a moment where we couldn't confirm it, never "couldn't
    // be found" for a payment that may well have gone through (create-app 0.48.1).
    if (error instanceof TRPCError && error.code === "NOT_FOUND") {
      return (
        <Done tone="danger" title="That payment couldn't be found">
          {error.message}
        </Done>
      );
    }
    return (
      <Done tone="warn" title="We couldn't confirm it just now">
        {error instanceof TRPCError && error.code !== "INTERNAL_SERVER_ERROR"
          ? error.message
          : "If you paid, Stripe has it and your billing page shows it within a minute. Please don't pay again; the receipt Stripe emailed you is the proof if anything looks wrong."}
      </Done>
    );
  }

  const tone = outcome.state === "done" ? "info" : outcome.state === "failed" ? "danger" : "warn";
  return (
    <>
      {/* The plan banner above this page was drawn beside this render: one
          refresh, so it says the new standing at once (create-app 0.48.1). */}
      {outcome.state === "done" ? <RefreshAfterCheckout /> : null}
      <Done tone={tone} title={outcome.title} retry={outcome.state === "failed" || outcome.state === "action" ? (outcome.for === "card" ? "/account/billing/card" : "/account/billing") : null}>
        {outcome.body}
      </Done>
    </>
  );
}

function Done({
  tone,
  title,
  children,
  retry = null,
}: {
  readonly tone: "info" | "warn" | "danger";
  readonly title: string;
  readonly children: ReactNode;
  readonly retry?: string | null;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Notice tone={tone} title={title} role={tone === "danger" ? "alert" : "status"}>
        {children}
      </Notice>
      <p className="flex flex-wrap gap-2">
        {retry !== null ? (
          <Link href={retry} className={buttonClass("primary")}>
            Try again
          </Link>
        ) : null}
        <Link href="/account/billing" className={buttonClass(retry !== null ? "secondary" : "primary")}>
          Back to billing
        </Link>
      </p>
    </div>
  );
}
