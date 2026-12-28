import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { formatMinor, priceFor } from "__SCOPE__/billing";
import { customPriceFor, liveLifetimePlan } from "__SCOPE__/billing/server";
import { isDbConfigured } from "__SCOPE__/db";
import { checkoutTrialEnd } from "__SCOPE__/stripe";
import { Card, CardBody, CardHeader, Notice, buttonClass } from "@/components/ui";
import { PlanCheckoutForm } from "@/components/account/PlanCheckoutForm";
import { db } from "@/db";
import { env } from "@/env";
import { plans } from "@/plans";
import { currentPrincipal } from "@/server/auth";
import { checkoutMode } from "@/server/checkout-mode";
import { loadTenantPermissions } from "@/server/permissions";
import { CHECKOUT_TRIAL_DAYS, planStandingOf } from "@/server/plan-gate";
import { currentTenantFor } from "@/server/tenant";

/**
 * A PLAN'S CHECKOUT, ON THIS SITE (create-app 0.48):
 * `/account/billing/checkout?plan=<tier>&interval=month|year|once&currency=usd`.
 *
 * No Stripe-hosted page, popup or portal: the summary is rendered here, on
 * the server, from src/plans.ts and this account's own price, and the card is
 * typed into Stripe's Payment Element below it (`PlanCheckoutForm`, the same
 * form the shop uses). During the free trial it says "First charge on <date>"
 * and nothing is charged today.
 *
 * Every number on the page comes from the server; the browser only collects
 * the card, directly with Stripe. The procedure behind the form re-checks
 * everything this page checks, because it is reachable without the page.
 */
export const dynamic = "force-dynamic";

interface CheckoutParams {
  readonly plan?: string;
  readonly interval?: string;
  readonly currency?: string;
}

export default async function PlanCheckoutPage({ searchParams }: { readonly searchParams: Promise<CheckoutParams> }) {
  const params = await searchParams;
  const interval = params.interval === "year" || params.interval === "once" ? params.interval : "month";
  const currency = (params.currency ?? (plans.currencies.includes("usd") ? "usd" : (plans.currencies[0] ?? "usd"))).toLowerCase();
  const tier = params.plan ? plans.tier(params.plan) : undefined;
  const back = `/account/billing/checkout?${new URLSearchParams({ plan: params.plan ?? "", interval, currency }).toString()}`;

  const principal = await currentPrincipal();
  if (!principal) redirect(`/sign-in?redirect_url=${encodeURIComponent(back)}`);

  if (!isDbConfigured(db)) {
    return <Unavailable title="Billing isn't available on this site yet">Nothing is being charged.</Unavailable>;
  }
  const tenant = await currentTenantFor(principal.userId);
  if (!tenant) return <Unavailable title="There's no account to pay for yet">Finish setting up your account first.</Unavailable>;

  const permissions = await loadTenantPermissions({ principal, tenantId: tenant.id });
  if (!(permissions?.can("subscriptions.manage") ?? false)) {
    return (
      <Unavailable title="Only the owner can choose a plan">
        Choosing what {tenant.name} pays is for its owner. Ask them, or have them give you access.
      </Unavailable>
    );
  }

  if (tier === undefined || !tier.isActive) {
    return <Unavailable title="That plan isn't available">Pick a plan on the billing page.</Unavailable>;
  }
  const listMinor = priceFor(tier, interval, currency);
  const own = await customPriceFor(db, { tenantId: tenant.id, tierKey: tier.key, interval, currency });
  if (listMinor === undefined || (tier.onSale !== true && own === null)) {
    return (
      <Unavailable title={`${tier.name} isn't sold ${interval === "once" ? "outright" : interval === "year" ? "yearly" : "monthly"} here`}>
        Pick another plan on the billing page, or talk to us about this one.
      </Unavailable>
    );
  }
  if (await liveLifetimePlan(db, tenant.id)) {
    return <Unavailable title="Yours for good">You bought your plan outright, so there&apos;s nothing more to pay.</Unavailable>;
  }

  const mode = checkoutMode();
  if (mode.kind !== "stripe" || !env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
    return (
      <Unavailable title="Card payments aren't switched on for this site yet">
        {mode.kind === "simulated"
          ? "Plans are started from the billing page here, with nothing charged."
          : "Nothing has been charged. Please check back soon."}
      </Unavailable>
    );
  }

  // THE PRICE THIS ACCOUNT PAYS: its own when staff set one ("Your price").
  const amountMinor = own?.priceMinor ?? listMinor;
  const amount = formatMinor(amountMinor, currency);
  // During the app's free trial (48 hours or more left), the card is saved and
  // first charged when the trial ends (K3). A project with a Stripe-side trial
  // (CHECKOUT_TRIAL_DAYS) says its date in the form, once Stripe has it.
  const standing = interval === "once" || CHECKOUT_TRIAL_DAYS > 0 ? null : await planStandingOf(tenant.id);
  const trialEnd = standing?.state === "trial" ? checkoutTrialEnd(standing.until) : null;
  const firstCharge = trialEnd === null ? null : formatDay(new Date(trialEnd * 1000));

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title={tier.name}
          hint={interval === "once" ? "Paid once. It never renews." : interval === "year" ? "Billed every year" : "Billed every month"}
          actions={<span className="text-sm font-semibold tabular-nums">{amount}</span>}
        />
        <CardBody className="flex flex-col gap-1">
          <Detail label={own ? "Your price" : "Price"}>
            {amount}
            {interval === "once" ? ", once" : interval === "year" ? " a year" : " a month"}
          </Detail>
          {firstCharge !== null ? <Detail label="First charge on">{firstCharge}</Detail> : null}
          {firstCharge !== null ? <Detail label="Today">Nothing is charged</Detail> : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={firstCharge !== null ? "Your card" : "Pay"} hint="Card details go straight to Stripe from your browser. This site never sees the number." />
        <CardBody>
          <PlanCheckoutForm tenantId={tenant.id} tierKey={tier.key} interval={interval} currency={currency} />
        </CardBody>
      </Card>
    </div>
  );
}

function Detail({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <span className="text-sm text-ink-muted">{label}</span>
      <span className="text-sm tabular-nums">{children}</span>
    </div>
  );
}

function Unavailable({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="info" title={title}>
        {children}
      </Notice>
      <p>
        <Link href="/account/billing" className={buttonClass("secondary")}>
          Back to billing
        </Link>
      </p>
    </div>
  );
}

function formatDay(date: Date): string {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}
