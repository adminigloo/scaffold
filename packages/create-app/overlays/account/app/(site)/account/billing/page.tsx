import Link from "next/link";
import type { ReactNode } from "react";
import { formatMinor, formatPrice, priceFor } from "__SCOPE__/billing";
import { customPriceFor, liveLifetimePlan, type CompanyPrice } from "__SCOPE__/billing/server";
import { isDbConfigured } from "__SCOPE__/db";
import { planColumns, planIntervals, planLineRefs, type PlanColumn } from "__SCOPE__/billing";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Notice,
  SetupNotices,
  buttonClass,
} from "@/components/ui";
import { BillingPortalButton } from "@/components/account/BillingPortalButton";
import { PlanChooser } from "@/components/account/PlanChooser";
import { SubscriptionActions } from "@/components/account/SubscriptionActions";
import { db } from "@/db";
import { env } from "@/env";
import { HEADLINE_FEATURES, plans } from "@/plans";
import { currentPrincipal } from "@/server/auth";
import {
  describeSubscription,
  endedByDate,
  formatDay,
  metersFor,
  primaryActionFor,
  type GrantedEntitlement,
} from "@/account";
import { CHOOSER_HINT, NO_ACCOUNT, PERSONAL_ACCOUNTS, SIGNED_OUT_BILLING, onlyTheOwner, payerName } from "@/account-copy";
import {
  readLineHoldings,
  readSubscriptionsForTenant,
  type AccountSubscription,
} from "@/server/account";
// The invoice shape is declared beside the procedure that builds it, because
// the four states it can be in are that procedure's decision — "no key", "no
// customer", "Stripe did not answer" and "here they are" need four sentences
// and one shape.
import type { InvoiceList } from "@/server/routers/account";
import { billingOptions } from "@/server/billing-options";
import { checkoutMode } from "@/server/checkout-mode";
import { loadStaffPermissions, loadTenantPermissions } from "@/server/permissions";
import { readPlanEntitlements } from "@/server/subscription";
import { planStandingOf } from "@/server/plan-gate";
import { stripe } from "@/server/stripe";
import { currentTenantFor } from "@/server/tenant";
import { api } from "@/trpc/server";

/**
 * What is being charged, what it grants, and the ONE thing to do about it.
 *
 * THE ONLY TENANT-SCOPED SURFACE IN THIS OVERLAY, and the split is deliberate.
 * `/account` and `/account/orders` show one person their own purchases, and
 * ownership of the row is the authorisation — a storefront order is booked
 * under the FIRM's tenant, so the buyer is not a member of the tenant their own
 * order lives in and a permission check there would deny everybody. A
 * subscription is the opposite: `subscriptions.tenant_id` is a real customer
 * organisation, more than one person can be in it, and the renewal amount is
 * the same disclosure as an invoice. That is what a permission is for.
 *
 * THREE KEYS, AND EACH GATES A DIFFERENT THING. `subscriptions.view` gates the
 * state, `subscriptions.manage` gates cancelling, resuming and starting one,
 * and `billing.portal.open` gates the door out to Stripe. The package gives
 * view to owner and admin and the other two to the owner alone, which is the
 * right shape: seeing what the organisation pays is routine, and holding the
 * ability to stop it is not.
 *
 * *** ONE BANNER AND ONE PRIMARY ACTION, BOTH CHOSEN BY STATE. *** The five
 * columns that describe a subscription — status, the two period ends,
 * `cancel_at_period_end` and `trial_ends_at` — all modify the same sentence and
 * all bear on the same decision, and a page that renders one control per column
 * asks the reader to combine them. They combine them wrongly, because the
 * interesting combinations are the rare ones: a trialling subscription already
 * scheduled to cancel, a past-due one still inside its paid period.
 * `describeSubscription` collapses them into the sentence and
 * `primaryActionFor` into the button, both pure, both tested, both server-side
 * so no component can form a second opinion.
 *
 * DEGRADES WITH NO STRIPE KEY BY CONSTRUCTION, and now does more than degrade:
 * `checkoutMode()` is handed to the plan chooser, so a deployment with no keys
 * can start a subscription, watch the entitlements land, cancel it and resume
 * it — through the same `applySubscription` a real webhook calls. The button
 * disappears by itself the moment the keys are pasted in.
 */
export const dynamic = "force-dynamic";

export default async function AccountBillingPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly plan?: string | string[] }>;
}) {
  // The plan someone chose on the pricing page (?plan=<tier>), carried here
  // through sign-up: marked on its card, so the next click is the checkout.
  const askedPlan = (await searchParams).plan;
  const picked = typeof askedPlan === "string" && plans.tier(askedPlan)?.onSale === true ? askedPlan : null;
  const principal = await currentPrincipal();
  if (!principal) {
    const back = picked === null ? "/account/billing" : `/account/billing?plan=${picked}`;
    return (
      <Notice tone="info" title="Sign in to see billing">
        {SIGNED_OUT_BILLING}{" "}
        <Link href={`/sign-in?redirect_url=${encodeURIComponent(back)}`} className="text-accent underline underline-offset-2">
          Sign in
        </Link>
        .
      </Notice>
    );
  }

  if (!isDbConfigured(db)) {
    return (
      <Notice tone="info" title="Billing isn't available on this site yet">
        Nothing is being charged.
      </Notice>
    );
  }

  const tenant = await currentTenantFor(principal.userId);
  if (!tenant) {
    return (
      <Notice tone="info" title={NO_ACCOUNT.title}>
        {NO_ACCOUNT.body}
      </Notice>
    );
  }

  const permissions = await loadTenantPermissions({ principal, tenantId: tenant.id });
  const canView = permissions?.can("subscriptions.view") ?? false;
  const canManage = permissions?.can("subscriptions.manage") ?? false;
  const canOpenPortal = permissions?.can("billing.portal.open") ?? false;
  const canSeeInvoices = permissions?.can("billing.invoices.view") ?? false;

  if (!canView) {
    return (
      <Notice tone="info" title="Only the owner and admins see billing">
        <p>
          What <strong className="font-medium text-ink">{tenant.name}</strong> pays, and when it renews, is shown to its owner and
          admins. Ask them if you need it.
        </p>
        <p className="mt-2">
          Anything you bought yourself is on{" "}
          <Link href="/account" className="text-accent underline underline-offset-2">
            your overview
          </Link>
          .
        </p>
      </Notice>
    );
  }

  // ONE CARD PER PRODUCT LINE (billing 0.5). A one-line catalog has one, and
  // reads exactly as before; with Weather and Sports, each line has its own
  // plan, its own meters and its own chooser — and they stack on one bill.
  const byLine = await readSubscriptionsForTenant(tenant.id);
  // WHAT THE ACCOUNT IS ON, per line, as the plan check reads it (review):
  // the tier marked as yours, and whether Free is. Never the row's status —
  // free months that ended, or a plan that never started, are not "on Pro".
  const holdings = await readLineHoldings(tenant.id);
  const multiLine = plans.lines.length > 1;
  // A first payment never finished (`incomplete`) is not a plan paid for: its
  // line is still chosen on our own checkout page, which picks the attempt up.
  const paid = [...byLine.values()].filter((row) => row.live && row.stripeSubscriptionId !== null && row.status !== "incomplete");
  // The cadence everything on the bill shares (Stripe's rule): a line added or
  // changed beside others is priced on it.
  const sharedCadence = paid[0] ? { interval: paid[0].interval as "month" | "year", currency: paid[0].planCurrency } : null;
  // create-app 0.48: a plan bought outright (it never renews), and the prices
  // staff set for this account, which it pays instead of the list prices.
  const lifetime = await liveLifetimePlan(db, tenant.id);
  const ownPrices = await ownPricesOf(tenant.id);

  const lineViews = await Promise.all(
    plans.lines.map(async (line) => {
      const subscription = byLine.get(line.key) ?? null;
      // The rows the plan actually wrote. Rendered because "you are on Pro" and
      // "Pro's grants reached your account" are different claims, and only the
      // second one is what the product enforces — this is the screen where a
      // mirror that half-worked becomes visible instead of staying a support call.
      const granted = await readPlanEntitlements(tenant.id, planLineRefs(plans, line.key));
      const meters = metersFor(
        granted.map(
          (row): GrantedEntitlement => ({
            feature: row.feature,
            limitValue: row.limitValue,
            usedValue: row.usedValue,
            source: "plan",
            expiresAt: row.expiresAt,
            // `source_ref` on a plan row is the TIER key rather than a fulfilment
            // reference. Carried through so the shape matches; nothing on this
            // screen reads it, because the tier is already known from the row.
            reference: row.sourceRef ?? "",
          }),
        ),
      );
      const linePaid = subscription?.live === true && subscription.stripeSubscriptionId !== null && subscription.status !== "incomplete";
      // Other lines live on the same Stripe subscription: stopping this one ends it now (credited).
      const sharesBill =
        linePaid && paid.some((other) => other.line !== line.key && other.stripeSubscriptionId === subscription?.stripeSubscriptionId);
      // Bought outright, on this line (create-app 0.48).
      const ownedForGood = lifetime !== null && subscription !== null && subscription.id === lifetime.subscriptionId;
      return { line, subscription, meters, linePaid, sharesBill, ownedForGood };
    }),
  );

  // Through `api()` rather than a direct Stripe call, so the read runs the same
  // middleware chain a browser request would — the same rung, the same
  // permission, the same rate limit. Only asked for when the viewer holds the
  // key, because the procedure would otherwise throw and take the page with it.
  const invoices: InvoiceList = canSeeInvoices
    ? await (await api()).account.invoices({ tenantId: tenant.id, limit: 6 })
    : { status: "no_customer", invoices: [] };

  const mode = checkoutMode();
  const staff = (await loadStaffPermissions({ principal })) !== null;
  // THE CARD ON FILE (create-app 0.48), read live from Stripe for the "Card"
  // card below; only on our own pages (the opted-in portal shows it there).
  const card =
    !billingOptions.customerPortal && stripe && mode.kind === "stripe"
      ? await (await api()).billing.cardOnFile({ tenantId: tenant.id })
      : null;
  // "Talk to us" on a plan with no price: the site's own support address.
  const contact = env.SUPPORT_EMAIL ?? env.BOOTSTRAP_ADMIN_EMAIL ?? null;
  // ON THE FREE TRIAL (create-app 0.48.1): everything is already on, so "choose
  // a plan and it switches on" reads wrong; say the trial is on, and when it ends.
  const standing = await planStandingOf(tenant.id).catch(() => null);
  const trialUntil = standing !== null && standing.state === "trial" ? standing.until : null;
  // Is anything still to be charged to a card? A plan bought outright with
  // nothing else live: no (create-app 0.48.1, the card box says so).
  const nothingToCharge = lifetime !== null && paid.length === 0;
  // An open invoice is finished IN THE APP (create-app 0.48.1): a first
  // payment on its own checkout page, a failed renewal by "Update card".
  // Stripe's hosted invoice page only where the project opted in to Stripe's pages.
  const firstUnfinished = [...byLine.values()].map(finishHrefFor).find((href) => href !== null) ?? null;
  const failedRenewal = [...byLine.values()].some((row) => row.stripeSubscriptionId !== null && (row.status === "past_due" || row.status === "unpaid"));
  const finishInvoiceHref = canManage ? (firstUnfinished ?? (failedRenewal && !billingOptions.customerPortal ? "/account/billing/card" : null)) : null;
  const stripePages = billingOptions.customerPortal || billingOptions.hostedCheckout;

  return (
    <div className="flex flex-col gap-6">
      {lineViews.map(({ line, subscription, meters, linePaid, sharesBill, ownedForGood }) => {
        const holding = holdings.get(line.key);
        // The tier the plan check serves on this line right now (none on Free).
        const currentTierKey = holding?.tierKey ?? null;
        // Adding this line to a plan already paid: one subscription, one bill.
        const addsToPlan = multiLine && !linePaid && paid.length > 0;
        return (
          <section key={line.key} className="flex flex-col gap-6" aria-label={multiLine ? line.name : undefined}>
            {multiLine ? <h2 className="text-xl font-semibold tracking-tight text-ink">{line.name}</h2> : null}
            {subscription === null ? (
              <NoSubscription
                payer={payerName(tenant.name)}
                lineName={multiLine ? line.name : null}
                freeName={line.free?.name ?? null}
                trialUntil={trialUntil}
              />
            ) : ownedForGood ? (
              <LifetimeCard subscription={subscription} tenantName={tenant.name} />
            ) : subscription.interval === "once" ? (
              // A plan bought outright that has ended (refunded): never "billed every once".
              <EndedLifetimeCard subscription={subscription} trialUntil={trialUntil} />
            ) : (
              <SubscriptionCard
                subscription={subscription}
                tenantId={tenant.id}
                tenantName={tenant.name}
                canManage={canManage}
                freeMonths={subscription.freeMonths === true}
                line={multiLine ? line.key : null}
                sharesBill={sharesBill}
                ownPrice={ownPriceFor(ownPrices, subscription)}
                inApp={billingOptions.customerPortal ? null : { cardHref: "/account/billing/card", finishHref: finishHrefFor(subscription) }}
              />
            )}

            {meters.length > 0 && (
              <Card>
                <CardHeader title={multiLine ? `What ${line.name} includes` : "What your plan includes"} hint="And how much of each you've used." />
                <CardBody className="flex flex-col gap-1">
                  {meters.map((meter) => (
                    <Detail key={meter.feature} label={featureName(meter.feature)}>
                      {meter.resolved.unlimited
                        ? "Unlimited"
                        : `${meter.resolved.used} of ${meter.resolved.limit} used`}
                    </Detail>
                  ))}
                </CardBody>
              </Card>
            )}

            {/* The chooser is rendered whenever there is no live subscription — which
                covers "never subscribed", "cancelled" and "lapsed" — and beside an
                existing one so a change of plan is a click rather than a support
                request. The mutation refuses the tier they are already on. Not
                for a plan bought outright: there is nothing more to choose. */}
            {ownedForGood ? null : (
            <Card>
              <CardHeader
                title={
                  currentTierKey !== null
                    ? multiLine ? `Change your ${line.name} plan` : "Change plan"
                    : addsToPlan
                      ? `Add ${line.name}`
                      : multiLine ? `Choose a ${line.name} plan` : "Choose a plan"
                }
                hint={
                  addsToPlan
                    ? "Added to the plan you already pay for: one bill, one date. You pay for the rest of this period today."
                    : multiLine
                      ? (line.description ?? CHOOSER_HINT)
                      : CHOOSER_HINT
                }
              />
              <CardBody>
                <PlanChooser
                  tenantId={tenant.id}
                  columns={withOwnPrices(columnsFor(line.key), ownPrices)}
                  intervals={planIntervals(plans)}
                  currencies={plans.currencies}
                  // On the line's free tier: the record declares one, and the plan
                  // check serves nothing paid on the line — the same answer that
                  // grants the free tier's features (review).
                  onFree={holding?.onFree ?? false}
                  pickedTierKey={picked !== null && plans.tier(picked)?.line === line.key ? picked : null}
                  mode={mode}
                  canManage={canManage}
                  contactHref={contact ? `mailto:${contact}` : null}
                  staff={staff}
                  ownerOnly={onlyTheOwner(tenant.name)}
                  currentTierKey={currentTierKey}
                  // A __TENANT_LABEL_LOWER__ that already pays through Stripe changes its plan in
                  // place (billing 0.3), never through a second checkout.
                  hasPaidPlan={linePaid}
                  addsToPlan={addsToPlan}
                  // Everything on one bill shares a cadence: fixed when other lines are on it.
                  cadence={multiLine && sharedCadence !== null && (addsToPlan || sharesBill) ? sharedCadence : null}
                  // create-app 0.48: buy a plan outright (its one-time price, or its own), by currency.
                  lifetime={linePaid ? {} : lifetimeOffersFor(line.key, ownPrices)}
                  // create-app 0.48: "Choose" opens OUR OWN checkout page unless the
                  // project opted in to Stripe's hosted one.
                  inAppCheckout={!billingOptions.hostedCheckout}
                />
              </CardBody>
            </Card>
            )}
          </section>
        );
      })}

      {/* THE CARD, ON THIS PAGE (create-app 0.48, the default): the card on
          file and "Update card", which saves a new one on our own page. */}
      {!billingOptions.customerPortal && card !== null && card.status !== "not_configured" ? (
        <CardOnFile
          words={card.card?.words ?? null}
          status={card.status}
          canManage={canManage}
          nothingToCharge={nothingToCharge}
          ownerOnly={PERSONAL_ACCOUNTS ? "The card can only be changed from the account it belongs to." : `Only the owner of ${tenant.name} can change the card. Ask them, or have them give you access.`}
        />
      ) : null}

      {/* No Stripe keys: there is nothing for a customer to manage, so the card
          (and its "not switched on" note, the operator's to fix) is staff only.
          Stripe's own portal only in a project that opted in to it. */}
      {(!stripe && !staff) || (stripe && !billingOptions.customerPortal) ? null : (
      <Card>
        <CardHeader title="Card, invoices and canceling" hint="On Stripe's secure billing page, where your card details live." />
        <CardBody className="flex flex-col gap-3">
          <p className="max-w-[62ch] text-sm text-ink-muted">
            Change your card, download a past invoice or update your billing address there. This site never sees your card
            number.
          </p>

          {/* Three states, and each says something different. No Stripe key is
              an operator problem; no permission is a role problem; a button is
              the ordinary case. Collapsing any two of them into one message
              would send somebody to fix the wrong thing. */}
          {!stripe ? (
            // The operator's job: one plain sentence for the owner, the
            // technical reason for staff only.
            <SetupNotices
              staff={staff}
              items={[
                {
                  key: "stripe-billing",
                  operator: true,
                  text: "Card billing isn't switched on for this site yet, so there's nothing to manage and nothing has been charged.",
                  detail: "STRIPE_SECRET_KEY isn't set on this deployment. The setup page lists what is outstanding.",
                },
              ]}
            />
          ) : canOpenPortal ? (
            <BillingPortalButton tenantId={tenant.id} />
          ) : (
            <div className="flex flex-col gap-2">
              {/* Rendered and disabled rather than absent. Somebody who cannot
                  cancel should be able to see that cancelling is possible and
                  who to ask, instead of concluding the product has no way out. */}
              <button
                type="button"
                disabled
                className={buttonClass("primary", "self-start")}
              >
                Manage billing
              </button>
              <p className="max-w-[62ch] text-sm text-ink-muted">
                {PERSONAL_ACCOUNTS
                  ? "Billing can't be opened from this account."
                  : `Only the owner of ${tenant.name} can open billing. Ask them, or have them give you access.`}
              </p>
            </div>
          )}
        </CardBody>
      </Card>
      )}

      <Invoices list={invoices} canSee={canSeeInvoices} finishHref={finishInvoiceHref} stripePages={stripePages} />
    </div>
  );
}

function SubscriptionCard({
  subscription,
  tenantId,
  tenantName,
  canManage,
  freeMonths,
  line,
  sharesBill,
  ownPrice,
  inApp,
}: {
  /** On our own pages (create-app 0.48): where "Update card" and "Finish paying" go. Null with Stripe's portal. */
  readonly inApp?: { readonly cardHref: string; readonly finishHref: string | null } | null;
  readonly subscription: AccountSubscription;
  /** The price staff set for this account on this plan (create-app 0.48): shown instead of the list price. */
  readonly ownPrice?: CompanyPrice | null;
  /** The product line this card is (billing 0.5), or null in a one-line catalog. */
  readonly line: string | null;
  /** Other lines are on the same subscription, so stopping this one ends it now (credited). */
  readonly sharesBill: boolean;
  /** Free months an operator gave: they end on their own date (billing 0.3). */
  readonly freeMonths: boolean;
  /**
   * Threaded down rather than read off the subscription row, because the
   * mutation behind the button NAMES its tenant in the input and that is what
   * the permission ladder resolves against. Passing the id the page already
   * proved membership of keeps the check and the render about the same tenant.
   */
  readonly tenantId: string;
  readonly tenantName: string;
  readonly canManage: boolean;
}) {
  const banner = describeSubscription(subscription);
  const action = primaryActionFor(subscription, new Date(), { freeMonths });
  // Free months past their date are over, whatever the row's status says.
  const ended = endedByDate(subscription);

  return (
    <div className="flex flex-col gap-3">
      {/* ONE banner, chosen by state. `describeSubscription` picks it from the
          five columns that all modify the same sentence, in an order where
          "ends on the 3rd" always beats "renews on the 3rd". */}
      <Notice tone={banner.tone} title={banner.title}>
        {banner.body}
      </Notice>

      <Card>
        <CardHeader
          title={subscription.planName}
          hint={PERSONAL_ACCOUNTS ? billedWords(subscription.interval, true) : `${tenantName} · ${billedWords(subscription.interval, false)}`}
          actions={
            <Badge tone={subscription.live && !ended ? "accent" : "neutral"}>
              {ended ? "Ended" : (STATUS_WORDS[subscription.status] ?? subscription.status)}
            </Badge>
          }
        />
        <CardBody className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            {ownPrice ? (
              <Detail label="Your price">
                {formatMinor(ownPrice.priceMinor, ownPrice.currency)} {perWords(subscription.interval)}
              </Detail>
            ) : (
              <Detail label="Amount">
                {formatMinor(subscription.planPriceMinor, subscription.planCurrency)} {perWords(subscription.interval)}
              </Detail>
            )}
            {subscription.currentPeriodStart !== null &&
              subscription.currentPeriodEnd !== null && (
                <Detail label="Current period">
                  {formatDay(subscription.currentPeriodStart)} to{" "}
                  {formatDay(subscription.currentPeriodEnd)}
                </Detail>
              )}
            {subscription.trialEndsAt !== null && (
              <Detail label="Trial ends">{formatDay(subscription.trialEndsAt)}</Detail>
            )}
            {subscription.canceledAt !== null && (
              <Detail label="Canceled">{formatDay(subscription.canceledAt)}</Detail>
            )}
            {subscription.stripeSubscriptionId === null && (
              <Detail label="Stripe">
                {/* Honest rather than hidden. A subscription with no Stripe
                    object is either simulated or comped, and a screen that did
                    not say so would let a demo be mistaken for a paying
                    customer. */}
                Not charged to a card
              </Detail>
            )}
          </div>

          {/* ONE primary action, chosen by the same state the banner was. */}
          <SubscriptionActions
            tenantId={tenantId}
            action={action}
            canManage={canManage}
            line={line}
            {...(inApp ? { inApp } : {})}
            {...(sharesBill && action.kind === "cancel"
              ? {
                  hint:
                    "This stops now. The unused part of this period is kept as credit on your account, and comes off your next bill. Everything else on your plan carries on as it is.",
                }
              : {})}
          />
        </CardBody>
      </Card>
    </div>
  );
}

function Detail({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <span className="text-sm text-ink-muted">{label}</span>
      <span className="text-sm tabular-nums">{children}</span>
    </div>
  );
}

/**
 * Past invoices, or the honest reason there are none.
 *
 * FROM STRIPE, NEVER FROM A LOCAL TABLE. A mirrored invoice table is a second
 * set of financial records that has to be right and is wrong the first time a
 * webhook is missed — at which point the customer is reading a receipt list
 * that disagrees with their bank statement.
 */
function Invoices({
  list,
  canSee,
  finishHref = null,
  stripePages = false,
}: {
  readonly list: InvoiceList;
  readonly canSee: boolean;
  /** Where an open invoice is paid IN THE APP ("Finish paying"), for someone who can; null: no link. */
  readonly finishHref?: string | null;
  /** The project opted in to Stripe's own pages: Stripe's invoice page is linked too. */
  readonly stripePages?: boolean;
}) {
  if (!canSee) return null;

  return (
    <Card>
      <CardHeader
        title="Invoices"
        hint={
          stripePages
            ? "Your latest invoices, each with a PDF for your records and Stripe's own page to pay or download it."
            : "Your latest invoices, each with a PDF for your records. One still to pay says Finish paying."
        }
      />
      <CardBody className="flex flex-col gap-2">
        {list.invoices.length === 0 ? (
          <p className="max-w-[62ch] text-sm text-ink-muted">
            {list.status === "unavailable"
              ? "Your invoices couldn't be loaded just now. Your plan above is unaffected; try again in a moment."
              : "No invoices yet."}
          </p>
        ) : (
          list.invoices.map((invoice) => (
            <div
              key={invoice.id}
              className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line pb-2 last:border-0"
            >
              <span className="text-sm text-ink">
                {formatDay(invoice.createdAt)}
                {invoice.number !== null && (
                  <span className="text-ink-muted"> · {invoice.number}</span>
                )}
              </span>
              <span className="flex flex-wrap items-baseline gap-3 text-sm tabular-nums">
                {/* What was paid, or (an open one) what is still due. */}
                {formatMinor(invoice.status === "open" ? invoice.amountDueMinor : invoice.amountPaidMinor, invoice.currency)}
                <Badge tone={invoice.status === "paid" ? "accent" : invoice.status === "open" ? "warn" : "neutral"}>
                  {invoice.statusWords}
                </Badge>
                {invoice.pdfUrl !== null && (
                  <a
                    href={invoice.pdfUrl}
                    className="text-accent underline underline-offset-2"
                  >
                    PDF
                  </a>
                )}
                {/* An open one is finished here, in the app (create-app 0.48.1). */}
                {invoice.status === "open" && finishHref !== null && (
                  <Link href={finishHref} className="text-accent underline underline-offset-2">
                    Finish paying
                  </Link>
                )}
                {/* Stripe's own page only where the project opted in to Stripe's pages. */}
                {stripePages && invoice.hostedUrl !== null && (
                  <a
                    href={invoice.hostedUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent underline underline-offset-2"
                  >
                    {invoice.status === "open" ? "Pay online" : "View online"}
                  </a>
                )}
              </span>
            </div>
          ))
        )}
      </CardBody>
    </Card>
  );
}

/**
 * No row in `subscriptions` for this __TENANT_LABEL_LOWER__.
 *
 * Which is the honest state for a customer who has never subscribed — and, now
 * that `customer.subscription.*` is mirrored, no longer the state a developer
 * lands in after buying one. The plan chooser below is the action.
 */
function NoSubscription({
  payer,
  lineName,
  freeName,
  trialUntil = null,
}: {
  readonly payer: string;
  readonly lineName: string | null;
  /** The line's free tier (billing 0.6), when the record declares one: that's what this account is on. */
  readonly freeName: string | null;
  /** On the free trial until then (create-app 0.48.1): everything is already on. */
  readonly trialUntil?: Date | null;
}) {
  if (trialUntil !== null && freeName === null) {
    return (
      <EmptyState title={lineName ? `Your free trial of ${lineName} is on` : "Your free trial is on"}>
        Everything is switched on until {formatDay(trialUntil)}. Choose a plan any time; nothing is charged until the trial
        ends.
      </EmptyState>
    );
  }
  if (freeName !== null) {
    return (
      <EmptyState title={lineName ? `You're on ${lineName} ${freeName}` : `You're on ${freeName}`}>
        Nothing is being charged to {payer}. Choose a plan below for more; it switches on straight away.
      </EmptyState>
    );
  }
  return (
    <EmptyState title={lineName ? `You're not on ${lineName} yet` : "You're not on a plan yet"}>
      Nothing is being charged to {payer}{lineName ? ` for ${lineName}` : ""}. Choose a plan below and everything it includes switches on straight away.
    </EmptyState>
  );
}

// ---------------------------------------------------------------------------
// The plan record, rendered
// ---------------------------------------------------------------------------

/**
 * Every plan card this line shows, for each cadence and currency the chooser
 * can switch to, keyed `<interval>:<currency>` — the same `planColumns` the
 * pricing page draws (@__SCOPE_NAME__/billing), so the two never disagree.
 * Worked out HERE, on the server: prices are bigint minor units, and
 * formatting them in the browser is how ¥1,000 becomes ¥10.
 */
function columnsFor(line: string): Readonly<Record<string, readonly PlanColumn[]>> {
  const out: Record<string, readonly PlanColumn[]> = {};
  for (const interval of planIntervals(plans)) {
    for (const currency of plans.currencies) {
      out[`${interval}:${currency}`] = planColumns(plans, { line, interval, currency, headline: HEADLINE_FEATURES });
    }
  }
  return out;
}

/** A subscription's status, as an owner says it. */
const STATUS_WORDS: Readonly<Record<string, string>> = {
  trialing: "Free trial",
  active: "Active",
  past_due: "Payment due",
  unpaid: "Unpaid",
  canceled: "Ended",
  incomplete: "Not started",
  incomplete_expired: "Not started",
  paused: "Paused",
};

/** A feature key ("seats") as the plan record names it ("team members"). */
function featureName(key: string): string {
  for (const tier of plans.tiers) {
    const feature = tier.features[key];
    if (feature && feature.label) return feature.label.charAt(0).toUpperCase() + feature.label.slice(1);
  }
  return key;
}

// ---------------------------------------------------------------------------
// create-app 0.48: a price of its own, and a plan bought outright
// ---------------------------------------------------------------------------

/** Every live price staff set for this account, keyed `<tier>:<interval>:<currency>` (buying outright included). */
async function ownPricesOf(tenantId: string): Promise<ReadonlyMap<string, CompanyPrice>> {
  const out = new Map<string, CompanyPrice>();
  for (const tier of plans.tiers) {
    for (const interval of ["month", "year", "once"] as const) {
      for (const currency of plans.currencies) {
        if (priceFor(tier, interval, currency) === undefined) continue;
        const own = await customPriceFor(db, { tenantId, tierKey: tier.key, interval, currency });
        if (own !== null) out.set(`${tier.key}:${interval}:${currency}`, own);
      }
    }
  }
  return out;
}

/** The price of its own for this subscription's plan row, if staff set one. */
function ownPriceFor(own: ReadonlyMap<string, CompanyPrice>, subscription: AccountSubscription): CompanyPrice | null {
  return own.get(subscription.planKey) ?? null;
}

/**
 * The plan cards with this account's own prices in place of the list prices
 * ("Your price"), so the chooser never shows a price it won't be charged. A
 * plan sold by hand only isn't on the cards; its own price is checked out
 * from the Change plan step staff arrange.
 */
function withOwnPrices(
  columns: Readonly<Record<string, readonly PlanColumn[]>>,
  own: ReadonlyMap<string, CompanyPrice>,
): Readonly<Record<string, readonly PlanColumn[]>> {
  if (own.size === 0) return columns;
  const out: Record<string, readonly PlanColumn[]> = {};
  for (const [key, list] of Object.entries(columns)) {
    const [interval, currency] = key.split(":") as [string, string];
    out[key] = list.map((column) => {
      const price = own.get(`${column.key}:${interval}:${currency}`);
      if (!price || column.price.kind !== "amount") return column;
      return { ...column, price: { ...column.price, label: formatPrice(price.priceMinor, price.currency), note: "Your price" } };
    });
  }
  return out;
}

/**
 * The plans on this line that can be bought outright (a `once:` price), by
 * currency — at this account's own price when staff set one ("your price").
 */
function lifetimeOffersFor(
  line: string,
  own: ReadonlyMap<string, CompanyPrice> = new Map(),
): Readonly<Record<string, readonly { readonly tierKey: string; readonly name: string; readonly price: string }[]>> {
  const out: Record<string, { tierKey: string; name: string; price: string }[]> = {};
  for (const tier of plans.tiers) {
    if (tier.line !== line || !tier.isActive) continue;
    for (const currency of plans.currencies) {
      const amount = priceFor(tier, "once", currency);
      if (amount === undefined) continue;
      const mine = own.get(`${tier.key}:once:${currency}`);
      if (tier.onSale !== true && !mine) continue;
      (out[currency] ??= []).push({
        tierKey: tier.key,
        name: tier.name,
        price: mine ? `${formatPrice(mine.priceMinor, currency)} (your price)` : formatPrice(amount, currency),
      });
    }
  }
  return out;
}

/** Where "Finish paying" goes for a first payment that never finished: that plan's own checkout page. */
function finishHrefFor(subscription: AccountSubscription): string | null {
  if (subscription.status !== "incomplete") return null;
  const tier = plans.tierForRow(subscription.planKey);
  const row = plans.rows.find((candidate) => candidate.key === subscription.planKey);
  if (!tier || !row || row.interval === "once") return null;
  const query = new URLSearchParams({ plan: tier.key, interval: row.interval, currency: row.currency });
  return `/account/billing/checkout?${query.toString()}`;
}

/** The card on file and "Update card" (create-app 0.48): on this page, never Stripe's portal by default. */
function CardOnFile({
  words,
  status,
  canManage,
  ownerOnly,
  nothingToCharge = false,
}: {
  readonly words: string | null;
  readonly status: "ok" | "no_customer" | "unavailable" | "not_configured";
  readonly canManage: boolean;
  readonly ownerOnly: string;
  /** Bought outright and nothing else live (create-app 0.48.1): no card is needed. */
  readonly nothingToCharge?: boolean;
}) {
  if (nothingToCharge) {
    // A plan bought outright: nothing renews, so no card box asking for one.
    // A card already on file is still said, so it isn't a surprise.
    return words ? (
      <Card>
        <CardHeader title="Card" hint="Nothing more is charged: your plan is paid for good." />
        <CardBody>
          <p className="text-sm text-ink">{words}, kept on file. Nothing more is charged to it for your plan.</p>
        </CardBody>
      </Card>
    ) : null;
  }
  return (
    <Card>
      <CardHeader title="Card" hint="The card your plan is charged to. Card details go straight to Stripe; this site never sees the number." />
      <CardBody className="flex flex-col gap-3">
        <p className="text-sm text-ink">
          {status === "unavailable"
            ? "Your card couldn't be loaded just now. Your plan is unaffected; try again in a moment."
            : status === "no_customer"
              ? "No card yet. You add one when you choose a plan."
              : (words ?? "No card on file yet.")}
        </p>
        {status === "no_customer" ? null : canManage ? (
          <Link href="/account/billing/card" className={buttonClass("secondary", "self-start")}>
            Update card
          </Link>
        ) : (
          <p className="max-w-[62ch] text-sm text-ink-muted">{ownerOnly}</p>
        )}
      </CardBody>
    </Card>
  );
}

/** "billed every month", "billed every year", "paid once" (create-app 0.48.1: never "every once"). */
function billedWords(interval: string, sentence: boolean): string {
  const words = interval === "once" ? "paid once" : interval === "month" || interval === "year" ? `billed every ${interval}` : `billed ${interval}`;
  return sentence ? words.charAt(0).toUpperCase() + words.slice(1) : words;
}

/** "per month", "per year", "once" (create-app 0.48.1: never "per once"). */
function perWords(interval: string): string {
  return interval === "once" ? "once" : `per ${interval}`;
}

/**
 * A plan bought outright that has ended (create-app 0.48.1): refunded in
 * full, in plain words. Never a subscription's card ("billed every once",
 * "Current period December 24 to December 24", "starting again begins a new
 * billing period").
 */
function EndedLifetimeCard({
  subscription,
  trialUntil,
}: {
  readonly subscription: AccountSubscription;
  readonly trialUntil: Date | null;
}) {
  const on = subscription.canceledAt ?? subscription.currentPeriodEnd;
  const when = on ? ` on ${formatDay(on)}` : "";
  const title = subscription.refunded
    ? `Your lifetime purchase of ${subscription.planName} was refunded${when}.`
    : `Your lifetime purchase of ${subscription.planName} ended${when}.`;
  return (
    <Notice tone="info" title={title}>
      {trialUntil !== null
        ? `Nothing more is charged. Your free trial carries on until ${formatDay(trialUntil)}; choose a plan below any time.`
        : "Nothing more is charged. Choose a plan below to carry on."}
    </Notice>
  );
}

/** A plan bought outright: what it is, since when, and that it never renews. */
function LifetimeCard({ subscription, tenantName }: { readonly subscription: AccountSubscription; readonly tenantName: string }) {
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="info" title="Yours for good">
        {PERSONAL_ACCOUNTS ? "You" : tenantName} bought this plan outright. It never renews and nothing more is charged.
      </Notice>
      <Card>
        <CardHeader
          title={subscription.planName}
          hint={PERSONAL_ACCOUNTS ? "Paid once" : `${tenantName} · paid once`}
          actions={<Badge tone="accent">Lifetime</Badge>}
        />
        <CardBody className="flex flex-col gap-1">
          <Detail label="Paid">{formatMinor(subscription.planPriceMinor, subscription.planCurrency)}, once</Detail>
          {subscription.currentPeriodStart !== null && <Detail label="Since">{formatDay(subscription.currentPeriodStart)}</Detail>}
        </CardBody>
      </Card>
    </div>
  );
}
