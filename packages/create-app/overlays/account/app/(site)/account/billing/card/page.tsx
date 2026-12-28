import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { isDbConfigured } from "__SCOPE__/db";
import { Card, CardBody, CardHeader, Notice, buttonClass } from "@/components/ui";
import { CardUpdateForm } from "@/components/account/CardUpdateForm";
import { db } from "@/db";
import { env } from "@/env";
import { currentPrincipal } from "@/server/auth";
import { checkoutMode } from "@/server/checkout-mode";
import { loadTenantPermissions } from "@/server/permissions";
import { currentTenantFor } from "@/server/tenant";
import { api } from "@/trpc/server";

/**
 * "UPDATE CARD", ON THIS SITE (create-app 0.48): the card on file, and a new
 * one typed into Stripe's Payment Element (the shared form). Once saved it is
 * the card the plan is charged on, and a payment that failed is paid with it.
 * Never Stripe's portal by default (src/server/billing-options.ts).
 */
export const dynamic = "force-dynamic";

export default async function UpdateCardPage() {
  const principal = await currentPrincipal();
  if (!principal) redirect(`/sign-in?redirect_url=${encodeURIComponent("/account/billing/card")}`);
  if (!isDbConfigured(db)) return <Unavailable title="Billing isn't available on this site yet">Nothing is being charged.</Unavailable>;

  const tenant = await currentTenantFor(principal.userId);
  if (!tenant) return <Unavailable title="There's no account here yet">Finish setting up your account first.</Unavailable>;
  const permissions = await loadTenantPermissions({ principal, tenantId: tenant.id });
  if (!(permissions?.can("subscriptions.manage") ?? false)) {
    return (
      <Unavailable title="Only the owner can change the card">
        The card {tenant.name} pays with is changed by its owner. Ask them, or have them give you access.
      </Unavailable>
    );
  }
  if (checkoutMode().kind !== "stripe" || !env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
    return <Unavailable title="Card payments aren't switched on for this site yet">There&apos;s no card to change.</Unavailable>;
  }

  const onFile = await (await api()).billing.cardOnFile({ tenantId: tenant.id });
  if (onFile.status === "no_customer") {
    return <Unavailable title="No card yet">You add a card when you choose a plan.</Unavailable>;
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader title="Your card now" />
        <CardBody>
          <p className="text-sm text-ink">
            {onFile.status === "unavailable" ? "It couldn't be loaded just now." : (onFile.card?.words ?? "No card on file yet.")}
          </p>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="New card" hint="Saved for your plan's next charges. Nothing is charged by saving it." />
        <CardBody>
          <CardUpdateForm tenantId={tenant.id} />
        </CardBody>
      </Card>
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
