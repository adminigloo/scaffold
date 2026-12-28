import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, exists, ilike, isNull, or, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { z } from "zod";
import {
  formatMinor,
  LIVE_SUBSCRIPTION_STATUSES,
  mapStripeSubscriptionStatus,
  notOnSaleReason,
  planOnSale,
  planRowKey,
  priceFor,
  type PlanInterval,
} from "__SCOPE__/billing";
import { plans as planTable, subscriptions } from "__SCOPE__/billing/schema";
import { users } from "__SCOPE__/auth/schema";
import {
  cacheCompanyStripePrice,
  clearCompanyPrice as clearCompanyPriceRow,
  companyPriceHistory,
  companyStripeCustomer,
  companyTrialEnd,
  customPriceFor,
  lifetimePurchases,
  lineOfStoredRow,
  liveLifetimePlan,
  liveStripeLines,
  liveStripeSubscription,
  loadCompanyPlan,
  seedPlanRows,
  setCompanyPrice as setCompanyPriceRow,
  setCompanyTrialEnd as setCompanyTrialEndRow,
  type LiveStripeLine,
} from "__SCOPE__/billing/server";
import { resolveAppEnv } from "__SCOPE__/env";
import { createLogger } from "__SCOPE__/observability";
import { auditLog } from "__SCOPE__/observability/schema";
import {
  addLine as addStripeLine,
  addLineIdempotencyKey,
  advanceTestClock,
  cardOnFile as stripeCardOnFile,
  changePlan as changeStripePlan,
  checkoutReturnUrls,
  checkoutTrialEnd,
  createCheckoutSession,
  createTestClockCustomer,
  DEFAULT_PLAN_PAYMENT_METHOD_TYPES,
  describeStripeFailure,
  ensureCompanyPrice,
  ensurePlanPrice,
  hadPlanAtStripe,
  isStripeError,
  LIFETIME_PURCHASE,
  listCustomerInvoices,
  PlanChangeError,
  PlanCheckoutError,
  PLAN_PAYMENT_PURPOSES,
  prepareCompanyCheckout,
  purposeOf,
  readReturnedIntent,
  previewAddLine as previewStripeAddLine,
  previewPlanChange as previewStripePlanChange,
  repriceSubscriptionItem,
  resolveStripeCustomer,
  startCardUpdate as startStripeCardUpdate,
  startLifetimeInvoice,
  startPlanSubscription,
  stampOfReturnedPayment,
  stripeDashboardUrl,
  subscriptionSnapshot,
  testClocksAllowed,
  testClockStatus,
  type CustomerInvoice,
  type PlanPaymentStep,
} from "__SCOPE__/stripe";
import { tenants } from "__SCOPE__/tenancy/schema";
import { db } from "@/db";
import { env } from "@/env";
import { plans } from "@/plans";
import { billingOptions } from "@/server/billing-options";
import { checkoutMode } from "@/server/checkout-mode";
import { recordLifetimeFrom, saveCardFrom, syncPlanSubscription } from "@/server/plan-payments";
import { followShopSubscription } from "@/server/shop-hooks";
import { CHECKOUT_TRIAL_DAYS, forgetPlanStanding, planStandingOf } from "@/server/plan-gate";
import { stripe } from "@/server/stripe";
import { tenancy } from "@/server/tenancy";
import {
  applySubscription,
  listMirroredSubscriptions,
  mirrorStripeSubscription,
  recordBillingAction,
  resolveSubscriptionItem,
  simulatedSubscriptionRef,
  subscriptionAuditedActions,
  PLAN_METADATA_KEY,
} from "@/server/subscription";
import { isOwnPersonalWorkspace } from "@/server/stripe-customers";
import { requestContext } from "../request-context";
import { createTRPCRouter, requireStaff, requireTenant } from "../trpc";

/**
 * Starting, simulating and repairing a subscription.
 *
 * SEPARATE FROM `checkout.ts` BECAUSE THE TWO SELL DIFFERENT THINGS. That
 * router sells PRODUCTS — rows in @__SCOPE_NAME__/catalog with variants, stock
 * and grants — and it is public, because a shop nobody can browse without an
 * account is a shop nobody browses. This one sells the PLAN CATALOGUE, which is
 * a record in `src/plans.ts` rather than a table, is bought by an organisation
 * rather than by a person, and commits that organisation to a recurring charge.
 * Different subject, different tenancy, different rung.
 *
 * WHAT IS NOT HERE. Cancel and resume live on the account router beside the
 * billing portal, because they are things a customer does to their own
 * subscription on their own screen. This router is the two ends nobody else
 * owns: getting a subscription started, and putting the firm's tables back in
 * step with Stripe when a webhook was missed.
 */

const logger = createLogger({ level: env.LOG_LEVEL });

/**
 * THE STAFF KEY, and why one key covers both staff procedures.
 *
 * `resync` re-pulls Stripe's state into the firm's own tables and `syncPlans`
 * pushes the plan record's prices out to Stripe. They are the two halves of one
 * capability — reconciling this application's billing tables with Stripe — and
 * whoever may do one may do the other: both write the objects the other reads,
 * so splitting the key would produce a role that can publish a price nothing
 * can then be reconciled against.
 *
 * STAFF AND NOT TENANT, unlike everything in `billingPermissions`. Those keys
 * are the customer's own — `subscriptions.view` and `subscriptions.manage` are
 * what an owner holds over their organisation's plan. This is the FIRM
 * repairing its own records across every customer at once, which is the staff
 * ladder's whole subject, and a tenant key would have nowhere to reach from.
 */
const RESYNC_PERMISSION = "staff.billing.resync";

/**
 * THE MONEY KEY (create-app 0.48): changing what one customer is charged — a
 * price of its own, switching or ending its plan, and test clocks on a test
 * deployment. Admin only. Free months and a trial's end stay on the resync
 * key, so a support lead can make something right without touching a price.
 */
const MANAGE_PERMISSION = "staff.billing.manage";

/** Intervals a subscription can be sold on. `once` is a plan nobody subscribes to. */
const subscribableInterval = z.enum(["month", "year"]);

/** Cadences a company can be given a price of its own on: a subscription's, or buying outright (create-app 0.48). */
const pricedInterval = z.enum(["month", "year", "once"]);

export const billingRouter = createTRPCRouter({
  /**
   * The plan catalogue as a page renders it, with no database in the way.
   *
   * READ STRAIGHT OFF THE RECORD. `src/plans.ts` is the source of truth for
   * what a tier includes and costs, so a pricing page that read the `plans`
   * TABLE would render nothing at all on a fresh clone — the same failure the
   * table's own comment condemns about reading prices back out of Stripe. The
   * table exists so `subscriptions.plan_id` has something to point at and so
   * the two Stripe ids have somewhere to be cached, not so the catalogue can be
   * read from it.
   *
   * `publicProcedure` is not needed and not used: this is a `requireTenant`
   * router, and the pricing page imports the record directly rather than going
   * through tRPC for a value that is already in its own bundle. The procedure
   * exists for the ADMIN screen, which needs the record and the table side by
   * side to say which rows are missing.
   */
  catalogue: requireStaff(RESYNC_PERMISSION)
    .meta({ scope: "staff" })
    .query(async () => {
      const rows = await db
        .select({
          key: planTable.key,
          isActive: planTable.isActive,
          stripePriceId: planTable.stripePriceId,
          stripeProductId: planTable.stripeProductId,
        })
        .from(planTable);

      const stored = new Map(rows.map((row) => [row.key, row]));

      return {
        rows: plans.rows.map((row) => {
          const found = stored.get(row.key);
          return {
            key: row.key,
            tierKey: row.tierKey,
            name: row.name,
            interval: row.interval,
            currency: row.currency,
            priceMinor: row.priceMinor,
            isActive: row.isActive,
            /** FALSE means `pnpm db:seed:plans` has not been run here. */
            seeded: found !== undefined,
            /** FALSE means Stripe has never been told this plan exists. */
            published: (found?.stripePriceId ?? null) !== null,
          };
        }),
        // Rows the table holds and the record does not project. Reported rather
        // than deleted: `subscriptions.plan_id` is `on delete restrict`.
        orphaned: rows
          .filter((row) => plans.tierForRow(row.key) === undefined)
          .map((row) => ({ key: row.key, isActive: row.isActive })),
      };
    }),

  /**
   * Take an organisation to Stripe's hosted checkout for a plan.
   *
   * OPT-IN ONLY SINCE create-app 0.48 (`hostedCheckout` in
   * src/server/billing-options.ts, off by default). The default is our own
   * checkout page and `startPlanCheckout` below; the reasoning that follows is
   * why a project might still choose this.
   *
   * A HOSTED SESSION RATHER THAN A PAYMENT ELEMENT, which is the opposite of
   * what `checkout.createIntent` does for a product, and deliberately so. A
   * product sale is one amount and one card; a subscription needs tax, VAT
   * numbers, currency selection, coupons, trials and a payment method saved for
   * future invoices — every one of which Stripe's hosted page does correctly
   * and every one of which is a form this firm would otherwise restyle per
   * client. It also means there is no plan checkout PAGE to maintain: a link, a
   * redirect, and the customer comes back to `/account/billing`.
   *
   * `withTenantMetadata` — inside `createCheckoutSession` — is what makes the
   * whole mirror work. A Session's metadata does NOT propagate to the
   * Subscription it creates, so without it every `customer.subscription.*`
   * event would arrive carrying no tenant and the mirror would have nobody to
   * record it against. The tier key is stamped alongside, through
   * `subscription_data`, for the same reason.
   *
   * `subscriptions.manage` and not `plans.view`: this commits the organisation
   * to a recurring charge, which is the same capability as cancelling one.
   */
  subscribeToPlan: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .input(
      z.object({
        tierKey: z.string().min(1),
        interval: subscribableInterval,
        currency: z.string().trim().toLowerCase().min(3).max(3),
      }),
    )
    .mutation(async ({ ctx, input }): Promise<{ readonly url: string }> => {
      if (!stripe) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Payments are not configured on this deployment: STRIPE_SECRET_KEY " +
            "is not set, so there is no checkout to open. See /setup — and " +
            "note that a local deployment can exercise the whole subscription " +
            "path without keys through the simulated one.",
        });
      }
      // The account page's own predicate, asked again here because this
      // mutation is reachable directly (create-app 0.44.1). A secret key with no
      // STRIPE_WEBHOOK_SECRET is "unavailable": Stripe would take the first
      // payment and the webhook that writes the plan would refuse it.
      const mode = checkoutMode();
      if (mode.kind !== "stripe") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: mode.reason });
      }
      // STRIPE'S HOSTED PAGE ONLY WHEN THE PROJECT OPTED IN (create-app 0.48,
      // src/server/billing-options.ts). The default is our own checkout page:
      // `startPlanCheckout`, from /account/billing/checkout.
      if (!billingOptions.hostedCheckout) throw hostedOffRefusal();
      const client = stripe;

      // NEVER A SECOND SUBSCRIPTION (billing 0.3). A __TENANT_LABEL_LOWER__ that already pays
      // changes its plan in place (`previewPlanChange` / `changePlan`);
      // a new checkout here would make a second subscription and charge for both.
      // PRODUCT LINES (billing 0.5): a second line is an ITEM added to the
      // subscription this __TENANT_LABEL_LOWER__ already pays (`addLine`), never a second
      // subscription — so "already pays" is refused here whichever line it is.
      const multiLine = plans.lines.length > 1;
      const live = await liveStripeSubscription(db, ctx.tenantId);
      if (live) throw alreadyPaysRefusal(live.status, multiLine);
      // Bought outright (create-app 0.48, 4e): nothing more to pay.
      if (await liveLifetimePlan(db, ctx.tenantId)) throw ownsForGoodRefusal();
      // ...and ask STRIPE too (review H2): your copy of a new subscription
      // arrives by webhook seconds later, and in that gap (a second tab, or
      // paying and coming straight back) a check of the tables alone says "no
      // plan". This also finds or makes the __TENANT_LABEL_LOWER__'s ONE Stripe customer (a
      // returning one keeps its saved card and invoices; one the shop made for
      // this person is reused, review B5) and closes its other open checkouts,
      // so two tabs can never both be paid. A person's own customer from the
      // shop is adopted only for their OWN workspace — never a company's
      // (review: the company's invoices would go to that member's email).
      const ownWorkspace = await isOwnPersonalWorkspace(ctx.tenantId, ctx.principal.userId);
      const prepared = await prepareCompanyCheckout(client, {
        tenantId: ctx.tenantId,
        ...(ownWorkspace ? { userId: ctx.principal.userId } : {}),
        knownCustomerId: await companyStripeCustomer(db, ctx.tenantId),
        // K4 (create-app 0.48): the company's name on its Stripe customer, so
        // its invoices are billed to the company (a person's own account:
        // theirs); 0.48.1: and its billing email, so receipts reach someone.
        ...(await billingContactOf(ctx.tenantId, ctx.principal, ownWorkspace)),
      });
      if (prepared.existingSubscription) throw alreadyPaysRefusal(prepared.existingSubscription.status, multiLine);

      // A tier sold by hand only can be checked out at a price staff set for
      // this __TENANT_LABEL_LOWER__ (create-app 0.48, 4a).
      const { tier, row, priceMinor } = planRowOrThrow(input, { handSoldOk: await hasOwnPrice(ctx.tenantId, input) });

      // A FREE TRIAL AT STRIPE (billing 0.5, a personal-plans project with
      // BILLING_TRIAL_DAYS set): only for someone who has never had a
      // subscription — not here, and not on this Stripe customer — so ending
      // one and starting again is not a second free trial. The card is taken
      // up front, so the first charge on the trial's last day just happens.
      const [anyBefore] = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(eq(subscriptions.tenantId, ctx.tenantId))
        .limit(1);
      const trialDays = CHECKOUT_TRIAL_DAYS > 0 && !prepared.hadSubscription && anyBefore === undefined && priceMinor > 0n ? CHECKOUT_TRIAL_DAYS : 0;

      // The cached Stripe ids, read from the TABLE. The record projects the
      // row's name, amount and interval; only the two ids live in the database,
      // and only because Stripe minted them. A missing row means the seed has
      // never run here, and refusing is better than publishing Stripe objects
      // with nowhere to remember them: the next checkout would make a second
      // pair, and the first pair would keep billing whoever is on it.
      const [cached] = await db
        .select({
          stripeProductId: planTable.stripeProductId,
          stripePriceId: planTable.stripePriceId,
        })
        .from(planTable)
        .where(eq(planTable.key, row.key))
        .limit(1);

      if (!cached) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            `The plans table holds no row keyed "${row.key}". src/plans.ts ` +
            `projects it; \`pnpm db:seed:plans\` is what writes it. Nothing can ` +
            `be subscribed to a plan that has no row for subscriptions.plan_id ` +
            `to point at.`,
        });
      }

      // Published to Stripe on demand rather than by a separate step somebody
      // has to remember. `ensurePlanPrice` is idempotent three ways over and
      // verifies the cached id against the record before trusting it, so a
      // repricing produces a new Price here rather than charging yesterday's
      // amount.
      const published = await ensurePlanPrice(client, {
        planKey: row.key,
        tierKey: tier.key,
        name: row.name,
        description: row.description,
        interval: row.interval,
        unitAmountMinor: priceMinor,
        currency: row.currency,
        cachedProductId: cached.stripeProductId,
        cachedPriceId: cached.stripePriceId,
      });

      await cachePlanIds(row.key, published);

      // 4a (create-app 0.48): this __TENANT_LABEL_LOWER__'s own Price, when staff set one.
      const charged = await chargedPrice(client, ctx.tenantId, tier, row, published, priceMinor);

      // K3 (create-app 0.48): THE FREE DAYS LEFT CARRY TO STRIPE. Paying
      // during the app's own free trial saves the card now and first charges
      // it the day the trial would have ended (Stripe needs that more than 48
      // hours away), so choosing a plan early never costs the days left.
      const standing = trialDays > 0 ? null : await planStandingOf(ctx.tenantId);
      const trialEnd = standing?.state === "trial" ? checkoutTrialEnd(standing.until) : null;

      const returnUrls = checkoutReturnUrls(client.appUrl, {
        // Both back to the billing page. It is where the subscription appears,
        // where the banner explains what state it is in, and where somebody who
        // abandoned the checkout can try again — a cancel that lands on the site
        // root reads as "something went wrong". A success passes through
        // /account/billing/return first (create-app 0.39), which marks a FIRST
        // payment for the site's numbers and 307s on to the billing page.
        successPath: "/account/billing/return",
        cancelPath: "/account/billing",
      });

      const session = await createCheckoutSession(client, {
        tenantId: ctx.tenantId,
        params: {
          mode: "subscription",
          line_items: [{ price: charged.priceId, quantity: 1 }],
          success_url: returnUrls.success_url,
          cancel_url: returnUrls.cancel_url,
          customer: prepared.customerId,
          // A free tier is a real tier and a real subscription. Without this
          // Stripe demands a card for a £0 subscription and the checkout dead-ends.
          // A trial takes the card now, so it can be charged when the trial ends.
          payment_method_collection: trialDays > 0 || trialEnd !== null ? "always" : "if_required",
          // Promotion codes and Stripe Tax when switched on; the company's
          // name and address saved to its customer (K4).
          ...checkoutExtras(),
          subscription_data: {
            ...(trialDays > 0 ? { trial_period_days: trialDays } : {}),
            ...(trialEnd !== null ? { trial_end: trialEnd } : {}),
            metadata: {
              // THE TIER KEY, read back by `resolvePlanForSubscription` on every
              // event this subscription will ever emit.
              [PLAN_METADATA_KEY]: tier.key,
              planRowKey: row.key,
              planLine: tier.line,
              userId: ctx.principal.userId,
            },
          },
        },
        // Derived from what is being bought rather than from a random value, so
        // a double-clicked button produces one Session instead of two.
        idempotencyKey: `plan_checkout:${ctx.tenantId}:${row.key}`,
      });

      if (session.url === null) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Stripe returned a checkout session with no URL.",
        });
      }

      return { url: session.url };
    }),

  /**
   * Subscribe to a plan with no Stripe account, on the SAME code path a real
   * subscription takes.
   *
   * WHY THIS EXISTS, and it is the same argument `checkout.simulate` makes one
   * router over. Until the Stripe keys arrive, everything after "subscribe" is
   * theory: no `subscriptions` row, no entitlements, no banner, no cancel
   * button, no renewal — so the whole second half of a subscription product is
   * written blind and integrated on the day money starts moving. This closes
   * the loop early by calling `applySubscription`, which is the exact function
   * `customer.subscription.created` calls. The day the keys land, the only
   * thing that changes is who calls it, what reference it carries, and which
   * audit action it writes.
   *
   * THE FOUR PROPERTIES THAT MAKE IT SAFE are `checkout.simulate`'s, unchanged:
   *
   *  1. ONE PREDICATE. `checkoutMode()`, called first, before any database
   *     read. Not "is Stripe missing" and not "is this not production" — those
   *     are negative gates, and the storefront's own history is the standing
   *     proof of what a negative gate costs. There is no second opinion here.
   *  2. IT NEVER TOUCHES STRIPE. No customer, no subscription, no price.
   *     `applySubscription` does not import Stripe at all.
   *  3. IT GOES THROUGH THE SAME WRITER, so a simulated subscription cannot
   *     hold an entitlement a real one would not — the grants come from
   *     `grantsForPlan` either way, and the expiry window from
   *     `subscriptionEntitlementWindow`.
   *  4. IT IS LOUD. `billing.subscription.simulated` is flagged sensitive, so
   *     it lands in the compliance slice rather than the firehose, and a
   *     `logger.warn` names who was granted what and which environment allowed
   *     it.
   *
   * UNLIKE `checkout.simulate` IT IS NOT PUBLIC, and the difference is real
   * rather than an inconsistency. An order can belong to a guest —
   * `orders.user_id` is nullable by design — but `subscriptions.tenant_id` is
   * NOT NULL, because a subscription is what an ORGANISATION pays. There is no
   * such thing as a subscription with nobody on the other end of it, so the
   * tenant rung is not a restriction added here; it is the table's own shape.
   */
  simulateSubscription: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .input(
      z.object({
        tierKey: z.string().min(1),
        interval: subscribableInterval,
        currency: z.string().trim().toLowerCase().min(3).max(3),
        /**
         * Which state to put it in, so the five banners and the two actions on
         * `/account/billing` can each be seen without waiting a month or
         * cancelling a card. `active` is the default and the useful one.
         */
        status: z
          .enum(["active", "trialing", "past_due", "unpaid", "incomplete", "canceled"])
          .default("active"),
        cancelAtPeriodEnd: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Property 1, and it is the FIRST statement. Before the plan lookup,
      // because a deployment with no database would otherwise answer "cannot
      // connect" here — which reads as an outage and sends somebody looking for
      // the wrong fault entirely.
      const mode = checkoutMode();
      if (mode.kind !== "simulated") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `Simulated subscriptions are not available here. ${mode.reason}`,
        });
      }

      const { tier, row } = planRowOrThrow(input);

      const now = new Date();
      const period = input.interval === "year" ? 365 : 30;
      const reference = simulatedSubscriptionRef();

      logger.warn(
        {
          reference,
          tenantId: ctx.tenantId,
          userId: ctx.principal.userId,
          tierKey: tier.key,
          planKey: row.key,
          status: input.status,
          reason: mode.reason,
        },
        "SIMULATED SUBSCRIPTION — no money collected, no Stripe call made",
      );

      const result = await applySubscription({
        tenantId: ctx.tenantId,
        tierKey: tier.key,
        planKey: row.key,
        // NULL, never the simulated reference. That column names an object in
        // Stripe and every tool reading it believes so — the same call
        // `bookOrder` makes about `orders.stripe_payment_intent_id`. The
        // reference lives in the audit metadata instead.
        stripeSubscriptionId: null,
        stripeCustomerId: null,
        status: input.status,
        // `incomplete` has no period at Stripe either: a subscription whose
        // first payment never completed has not started one.
        currentPeriodStart: input.status === "incomplete" ? null : now,
        currentPeriodEnd:
          input.status === "incomplete"
            ? null
            : new Date(now.getTime() + period * 24 * 60 * 60 * 1000),
        cancelAtPeriodEnd: input.cancelAtPeriodEnd,
        canceledAt: input.status === "canceled" ? now : null,
        trialEndsAt:
          input.status === "trialing"
            ? new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000)
            : null,
        observedAt: now,
        observedBy: reference,
        source: "simulated",
        actorUserId: ctx.principal.userId,
      });

      logger.warn(
        {
          reference,
          subscriptionId: result.subscriptionId,
          status: result.status,
          entitlements: result.entitlements,
        },
        "SIMULATED SUBSCRIPTION — recorded and the plan's grants applied",
      );

      return result;
    }),

  /**
   * What changing plan costs, BEFORE anything changes (billing 0.3).
   *
   * THE DOUBLE-CHARGE FIX. "Change plan" used to open a fresh checkout, which
   * made a second Stripe customer and a second subscription: the business paid
   * for both plans and could cancel only one. A __TENANT_LABEL_LOWER__ that already pays now
   * changes the plan ON its one subscription. This asks Stripe what the switch
   * costs today (prorated) so the owner sees "You'll pay $12.50 today, then
   * $99.00 a month" and confirms; `changePlan` then makes exactly that change,
   * with the same proration date, so the charge is the one that was shown.
   *
   * A mutation rather than a query: it may publish the new plan's price to
   * Stripe first, as `subscribeToPlan` does.
   */
  previewPlanChange: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .input(
      z.object({
        tierKey: z.string().min(1),
        interval: subscribableInterval,
        currency: z.string().trim().toLowerCase().min(3).max(3),
      }),
    )
    // One rule for the owner and for staff (create-app 0.48), at this
    // __TENANT_LABEL_LOWER__'s own price when staff set one.
    .mutation(async ({ ctx, input }) => previewChangeFor(ctx.tenantId, input)),

  /**
   * Change the plan on the __TENANT_LABEL_LOWER__'s existing subscription — never a second one.
   *
   * `prorationDate` is the preview's, so Stripe charges what the owner agreed
   * to. If that charge fails, Stripe keeps the old plan (`applied: false`) and
   * the screen says so; nothing names the new plan until it's paid for. The
   * subscription's next webhook moves the entitlements, exactly as for any
   * other change, so the plan's limits follow within seconds.
   */
  changePlan: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .input(
      z.object({
        tierKey: z.string().min(1),
        interval: subscribableInterval,
        currency: z.string().trim().toLowerCase().min(3).max(3),
        prorationDate: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }): Promise<{ readonly applied: boolean }> => changePlanFor(ctx.tenantId, ctx.principal.userId, input)),

  /**
   * What ADDING a product line costs today (billing 0.5), before anything
   * changes: "Sports: you'll pay $2.40 today, then $5.00 a month".
   *
   * A second line is an ITEM on the subscription this __TENANT_LABEL_LOWER__ already pays —
   * one customer, one invoice, one billing date — prorated to the rest of the
   * period and charged now. Never a second checkout or a second subscription.
   * Every line on one subscription is billed on the same cadence and in the
   * same currency (Stripe's rule), so the line is added on the plan's own.
   */
  previewAddLine: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .input(
      z.object({
        tierKey: z.string().min(1),
        interval: subscribableInterval,
        currency: z.string().trim().toLowerCase().min(3).max(3),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const client = stripeOrThrow();
      const { tier, row, priceMinor } = planRowOrThrow(input);
      const paying = lineToAddTo(await liveStripeLines(db, ctx.tenantId), tier, input);
      // Stripe's own items too, read the way the mirror reads them: a line
      // whose item is still billed is on the plan, whatever our rows say.
      await assertLineNotAtStripe(client, paying.stripeSubscriptionId, tier);
      const published = await publishedPlanPrice(client, tier, row, priceMinor);
      try {
        const preview = await previewStripeAddLine(client, {
          subscriptionId: paying.stripeSubscriptionId,
          newPriceId: published.priceId,
        });
        return {
          planName: tier.name,
          lineName: lineName(tier.line),
          samePrice: preview.samePrice,
          prorationDate: preview.prorationDate,
          today: preview.dueNowMinor > 0 ? ("charge" as const) : preview.dueNowMinor < 0 ? ("credit" as const) : ("none" as const),
          dueNow: formatMinor(BigInt(Math.abs(preview.dueNowMinor)), preview.currency),
          then: formatMinor(priceMinor, row.currency),
          interval: input.interval,
        };
      } catch (error) {
        throw planChangeRefusal(error);
      }
    }),

  /**
   * Add a product line to the plan this __TENANT_LABEL_LOWER__ already pays (billing 0.5).
   *
   * MONEY RULES, the same ones a plan change keeps: the price is the record's
   * (published through `ensurePlanPrice`, never the browser's); the proration
   * date is the preview's and no older than half an hour; and the charge is
   * `pending_if_incomplete`, so a declined card adds nothing. Stripe is read
   * first, so a line added a second ago in another tab (whose webhook hasn't
   * arrived) is refused rather than added twice — and two tabs adding from
   * the same state share one idempotency key, so Stripe adds ONE item.
   *
   * THE KEY NEVER COMES ROUND AGAIN (review). It names the subscription's
   * latest invoice and the items this line held before, so adding a line
   * back after dropping it is a new request — never a replay of the first
   * add's stored answer, which added and charged nothing. And what is
   * mirrored is a FRESH READ of the subscription after the add (the package's
   * `addLine` reads it again), never the update's own answer: the line is
   * granted only if Stripe holds its new item.
   */
  addLine: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .input(
      z.object({
        tierKey: z.string().min(1),
        interval: subscribableInterval,
        currency: z.string().trim().toLowerCase().min(3).max(3),
        prorationDate: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }): Promise<{ readonly applied: boolean }> => {
      const client = stripeOrThrow();
      const { tier, row, priceMinor } = planRowOrThrow(input);
      const paying = lineToAddTo(await liveStripeLines(db, ctx.tenantId), tier, input);
      // The items this line held on this subscription before (one row per
      // subscription and line, which keeps the last item's id): every add
      // makes a new item, so a re-add after a drop gets a key of its own.
      // READ BEFORE STRIPE IS, on purpose: a second tab whose read of Stripe
      // predates the first tab's add must also predate that add's mirror, so
      // both derive ONE key and Stripe refuses the second (a different tier of
      // the same line collides instead of billing the line twice); a tab that
      // reads Stripe after the add is refused by the item it finds there.
      const before = await db
        .select({ itemId: subscriptions.stripeItemId })
        .from(subscriptions)
        .where(and(eq(subscriptions.stripeSubscriptionId, paying.stripeSubscriptionId), eq(subscriptions.line, tier.line)));
      const published = await publishedPlanPrice(client, tier, row, priceMinor);
      const current = await assertLineNotAtStripe(client, paying.stripeSubscriptionId, tier);
      try {
        const result = await addStripeLine(client, {
          subscriptionId: current.id,
          newPriceId: published.priceId,
          prorationDate: input.prorationDate,
          itemMetadata: { [PLAN_METADATA_KEY]: tier.key, planRowKey: row.key, planLine: tier.line, userId: ctx.principal.userId },
          idempotencyKey: addLineIdempotencyKey(current, tier.line, { previousItemIds: before.map((each) => each.itemId) }),
        });
        if (result.applied && result.itemId !== null) {
          // Mirrored at once from the FRESH read `addLine` made after the
          // update (never the update's own answer, which a replay can make
          // stale), so the billing page shows the new line on the reload
          // rather than after the webhook. A failure here changes nothing at
          // Stripe: logged, and the webhook mirrors it a moment later.
          try {
            await mirrorStripeSubscription(subscriptionSnapshot(result.subscription), {
              observedAt: new Date(),
              observedBy: `line-add:${ctx.principal.userId}`,
              actorUserId: ctx.principal.userId,
            });
          } catch (error) {
            logger.error({ err: error, tenantId: ctx.tenantId, planKey: row.key }, "a line was added at Stripe and couldn't be mirrored yet; the webhook will");
          }
        }
        logger.info(
          { tenantId: ctx.tenantId, userId: ctx.principal.userId, planKey: row.key, line: tier.line, applied: result.applied },
          result.applied ? "product line added to the existing subscription" : "product line held: the prorated charge didn't go through",
        );
        return { applied: result.applied };
      } catch (error) {
        if (isIdempotencyConflict(error)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Your plan was just changed from another window. Reload the page to see what it is now.",
            cause: error,
          });
        }
        throw planChangeRefusal(error);
      }
    }),

  /**
   * Every __TENANT_LABEL_LOWER__ and where it stands with its plan — for the operator console
   * (billing 0.3). In a project that doesn't sell plans, `plan` is null.
   */
  companies: requireStaff("staff.tenants.view")
    .meta({ scope: "staff" })
    .input(
      z.object({
        q: z.string().trim().max(100).optional(),
        page: z.number().int().min(1).max(1000).default(1),
      }),
    )
    .query(async ({ ctx, input }) => {
      const list = await tenancy.listCompanies({
        actorUserId: ctx.principal.userId,
        ...(input.q ? { q: input.q } : {}),
        kind: "org",
        page: input.page,
        pageSize: 25,
      });
      const rows = await Promise.all(
        list.companies.map(async (company) => {
          const plan = await planStandingOf(company.id);
          return {
            id: company.id,
            name: company.name,
            status: company.status,
            members: company.members,
            plan: plan === null
              ? null
              : {
                  state: plan.state,
                  open: plan.open,
                  tierKey: plan.tierKey,
                  until: plan.until?.toISOString() ?? null,
                  // Bought outright (create-app 0.48): "Lifetime", never "renews".
                  lifetime: "lifetime" in plan && plan.lifetime === true,
                },
          };
        }),
      );
      return { companies: rows, total: list.total, page: list.page, pageSize: list.pageSize };
    }),

  /**
   * Give a __TENANT_LABEL_LOWER__ free months of a plan — a friend, a first client, a
   * make-good (billing 0.3). Recorded like any subscription, with no Stripe
   * object and no card, ending by itself after `months`; the audit log names
   * who gave it. Refused for a __TENANT_LABEL_LOWER__ that already pays through Stripe (change
   * or cancel that first), and for a plan with no monthly price row to record
   * it against (Enterprise, as shipped).
   */
  compPlan: requireStaff(RESYNC_PERMISSION)
    .meta({ scope: "staff" })
    .input(
      z.object({
        tenantId: z.string().min(1),
        tierKey: z.string().min(1),
        months: z.number().int().min(1).max(36),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const tier = plans.tier(input.tierKey);
      if (tier === undefined) {
        throw new TRPCError({ code: "NOT_FOUND", message: `There is no plan called "${input.tierKey}".` });
      }
      // Refused where it would sit beside a paid line: on the SAME product
      // line (billing 0.5). Free months of Sports for someone paying for
      // Weather are fine; free months of Weather for someone paying for it
      // would be a second Weather.
      // A plan bought outright needs no free months (create-app 0.48).
      if (await liveLifetimePlan(db, input.tenantId)) throw ownsForGoodRefusal();
      const paidLines = await liveStripeLines(db, input.tenantId);
      if (paidLines.some((paid) => lineOfStoredRow(plans, paid.planKey, paid.line) === tier.line)) {
        throw new TRPCError({
          code: "CONFLICT",
          message: plans.lines.length > 1
            ? `This __TENANT_LABEL_LOWER__ already pays for ${lineName(tier.line)} through Stripe. Change or cancel that first.`
            : "This __TENANT_LABEL_LOWER__ already pays through Stripe. Change or cancel that plan first.",
        });
      }
      const row =
        plans.rows.find((candidate) => candidate.tierKey === tier.key && candidate.interval === "month") ??
        plans.rows.find((candidate) => candidate.tierKey === tier.key);
      if (row === undefined) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `${tier.name} has no price to record free months against. Give a plan that has one.`,
        });
      }
      const now = new Date();
      const endsAt = new Date(now.getTime() + input.months * 30 * 24 * 60 * 60 * 1000);
      const result = await applySubscription({
        tenantId: input.tenantId,
        tierKey: tier.key,
        planKey: row.key,
        stripeSubscriptionId: null,
        stripeCustomerId: null,
        status: "active",
        currentPeriodStart: now,
        currentPeriodEnd: endsAt,
        // Ends by itself: the plan's rows expire at `endsAt`, no event needed.
        cancelAtPeriodEnd: true,
        canceledAt: null,
        trialEndsAt: null,
        observedAt: now,
        observedBy: `comp:${ctx.principal.userId}`,
        source: "simulated",
        action: "billing.subscription.comped",
        actorUserId: ctx.principal.userId,
      });
      logger.warn(
        { tenantId: input.tenantId, by: ctx.principal.userId, tierKey: tier.key, months: input.months },
        "FREE MONTHS GIVEN — no money collected",
      );
      return { status: result.status, endsAt: endsAt.toISOString() };
    }),

  /**
   * WHO PAYS, AND FOR WHAT (billing 0.5): the people who signed up, each with
   * where they stand on every product line — for the Subscribers page of a
   * project whose customers are people (`--audience consumers`), and its Give
   * free months. With no search, only people who have (or had) a plan; a
   * search finds anyone by name or email, so free months can go to someone
   * who never paid.
   */
  subscribers: requireStaff("staff.tenants.view")
    .meta({ scope: "staff" })
    .input(
      z.object({
        q: z.string().trim().max(100).optional(),
        page: z.number().int().min(1).max(1000).default(1),
      }),
    )
    .query(async ({ input }) => {
      const pageSize = 25;
      const pattern = input.q && input.q.length > 0 ? `%${input.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
      const where = and(
        eq(tenants.kind, "personal"),
        isNull(tenants.deletedAt),
        pattern !== null
          ? or(ilike(users.email, pattern), ilike(users.displayName, pattern), ilike(tenants.name, pattern))
          : exists(db.select({ one: sql`1` }).from(subscriptions).where(eq(subscriptions.tenantId, tenants.id))),
      );
      const [total] = await db
        .select({ n: count() })
        .from(tenants)
        .leftJoin(users, eq(users.id, tenants.ownerUserId))
        .where(where);
      const rows = await db
        .select({ id: tenants.id, name: tenants.name, createdAt: tenants.createdAt, email: users.email, displayName: users.displayName })
        .from(tenants)
        .leftJoin(users, eq(users.id, tenants.ownerUserId))
        .where(where)
        .orderBy(desc(tenants.createdAt))
        .limit(pageSize)
        .offset((input.page - 1) * pageSize);
      const people = await Promise.all(
        rows.map(async (row) => {
          const plan = await loadCompanyPlan(db, { tenantId: row.id, trialStartedAt: null, trialDays: 0, plans });
          return {
            tenantId: row.id,
            name: row.displayName ?? row.name,
            email: row.email,
            joinedAt: row.createdAt.toISOString(),
            lines: [...plan.lines.values()].map((line) => ({
              line: line.line,
              lineName: plans.line(line.line)?.name ?? line.line,
              state: line.standing.state,
              open: line.standing.open,
              tierKey: line.standing.tierKey,
              tierName: line.standing.tierKey ? (plans.tier(line.standing.tierKey)?.name ?? line.standing.tierKey) : null,
              until: line.standing.until?.toISOString() ?? null,
              paidByCard: (line.subscription?.stripeSubscriptionId ?? null) !== null,
            })),
          };
        }),
      );
      return { people, total: Number(total?.n ?? 0), page: input.page, pageSize };
    }),

  /**
   * Publish the plan record's prices to Stripe.
   *
   * The push half of the reconciliation. `plans.stripe_product_id` and
   * `stripe_price_id` are a CACHE of objects that have to exist before Stripe
   * will bill anything, and nothing in this scaffold created them — which is
   * why a subscription checkout had a complete catalogue and nothing to charge
   * against.
   *
   * A STRIPE PRICE IS IMMUTABLE, so this never edits one. A repriced tier
   * produces a NEW Price and moves the lookup key onto it; the old Price keeps
   * billing the subscribers already on it, which is the only behaviour that
   * does not silently restate what somebody agreed to pay.
   */
  syncPlans: requireStaff(RESYNC_PERMISSION)
    .meta({ scope: "staff" })
    .mutation(async () => {
      if (!stripe) {
        return {
          status: "not_configured" as const,
          published: 0,
          created: 0,
          rows: [] as readonly { readonly key: string; readonly outcome: string }[],
        };
      }
      const client = stripe;

      // K2b (create-app 0.48): the rows first, from src/plans.ts — the deploy
      // seeds them too, and this makes the button enough on its own when a
      // deploy's seed didn't run. Upserts, never deletes, keeps the Stripe ids.
      await seedPlanRows(db, plans);

      const stored = await db
        .select({
          key: planTable.key,
          stripeProductId: planTable.stripeProductId,
          stripePriceId: planTable.stripePriceId,
        })
        .from(planTable);
      const cache = new Map(stored.map((row) => [row.key, row]));

      const outcomes: { key: string; outcome: string }[] = [];
      let created = 0;

      for (const row of plans.rows) {
        // Only rows the seed has written. A row the record projects and the
        // table does not hold has nowhere to cache the ids, so publishing it
        // would create Stripe objects nothing could ever find again.
        const cached = cache.get(row.key);
        if (!cached) {
          outcomes.push({
            key: row.key,
            outcome: "not seeded — run `pnpm db:seed:plans` first",
          });
          continue;
        }

        // A retired tier is not published. It is still readable by everything
        // that has to reason about the people on it, and creating a Price for
        // something nobody may buy would put it back on sale in the dashboard.
        if (!row.isActive) {
          outcomes.push({ key: row.key, outcome: "retired — left alone" });
          continue;
        }
        // Nor is a tier that isn't on sale (billing 0.6, review): "coming"
        // (shown with its price, never sold) or sold by hand only. The same
        // rule as checkout's, `planOnSale`, for the same reason as above.
        const tierOnSale = plans.tier(row.tierKey);
        if (tierOnSale === undefined || !planOnSale(tierOnSale)) {
          outcomes.push({ key: row.key, outcome: tierOnSale?.onSale === "coming" ? "coming soon — not published until it's on sale" : "not on sale — left alone" });
          continue;
        }

        const published = await ensurePlanPrice(client, {
          planKey: row.key,
          tierKey: row.tierKey,
          name: row.name,
          description: row.description,
          interval: row.interval,
          unitAmountMinor: row.priceMinor,
          currency: row.currency,
          cachedProductId: cached.stripeProductId,
          cachedPriceId: cached.stripePriceId,
        });

        await cachePlanIds(row.key, published);
        if (published.created) created += 1;
        outcomes.push({
          key: row.key,
          outcome: published.unchanged
            ? "already published"
            : published.created
              ? `new price ${published.priceId}`
              : `re-attached to ${published.priceId}`,
        });
      }

      return {
        status: "ok" as const,
        published: outcomes.length,
        created,
        rows: outcomes as readonly { readonly key: string; readonly outcome: string }[],
      };
    }),

  /**
   * Re-pull every subscription Stripe holds into the firm's own tables.
   *
   * *** THIS MATTERS MORE HERE THAN IT WOULD ANYWHERE ELSE. *** A kit that
   * treats Stripe as the record of what a customer pays can repair a missed
   * webhook by reading Stripe on the next page load. This firm owns
   * `subscriptions` and `entitlements`, so a missed event leaves those tables
   * AUTHORITATIVE AND WRONG, with nothing downstream to reconcile against: the
   * customer is charged and holds nothing, or has cancelled and is still
   * served, and neither is visible from inside the application. The webhook is
   * the mechanism; this is the repair, and a firm-owned billing table is not
   * safe to ship without one.
   *
   * IT WINS EVERY ORDERING CONTEST, ON PURPOSE. Each snapshot is stamped with
   * the instant it was FETCHED rather than with an event time, so it is by
   * definition newer than anything the event stream has delivered — which is
   * the correct semantics for a live read and the reason it can repair a row
   * that a stale event would be refused for. The one thing it cannot repair is
   * a subscription Stripe has forgotten, and Stripe does not forget.
   *
   * `status: "all"` and not just the live ones: a cancellation that never
   * arrived is exactly the case where the local table is wrong and still
   * serving, and asking only for live subscriptions would never see it.
   */
  resync: requireStaff(RESYNC_PERMISSION)
    .meta({ scope: "staff" })
    .input(z.object({ limit: z.number().int().min(1).max(100).default(50) }))
    .mutation(async ({ ctx, input }) => {
      if (!stripe) {
        return {
          status: "not_configured" as const,
          examined: 0,
          mirrored: 0,
          skipped: [] as readonly { readonly id: string; readonly why: string }[],
        };
      }
      const client = stripe;
      const context = await requestContext();

      const listed = await client.stripe.subscriptions.list({
        status: "all",
        limit: input.limit,
      });

      const skipped: { id: string; why: string }[] = [];
      let mirrored = 0;

      for (const subscription of listed.data) {
        const snapshot = subscriptionSnapshot(subscription);
        // Every item, one product line each (billing 0.5), through the one
        // writer — and a line whose item is gone is ended, as the webhook does.
        const outcome = await mirrorStripeSubscription(snapshot, {
          // NOW, not an event time. A live read is newer than every delivery.
          observedAt: new Date(),
          observedBy: `resync:${ctx.principal.userId}`,
          action: "billing.subscription.resynced",
          actorUserId: ctx.principal.userId,
        });

        if (outcome.kind === "product") {
          // A recurring product's grants follow its subscription (review B4);
          // nothing to follow in a project with no shop (src/server/shop-hooks.ts).
          await followShopSubscription({
            subscriptionId: snapshot.subscriptionId,
            status: mapStripeSubscriptionStatus(snapshot.status),
            cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd,
            currentPeriodEnd: snapshot.currentPeriodEnd,
            at: new Date(),
          });
          skipped.push({ id: snapshot.subscriptionId, why: outcome.why });
          continue;
        }
        if (outcome.kind === "unknown") {
          skipped.push({ id: snapshot.subscriptionId, why: outcome.why });
          continue;
        }
        if (outcome.kind === "no_tenant") {
          // Reported rather than thrown, and this is the one place the two
          // differ. In the webhook an unattributable subscription must stay in
          // Stripe's failed queue until a human fixes it; here a human IS
          // looking, and one bad subscription must not abort the repair of the
          // forty-nine beside it.
          skipped.push({
            id: snapshot.subscriptionId,
            why: "carries no tenantId, so there is nobody to record it against",
          });
          continue;
        }

        if ([...outcome.lines, ...outcome.closed].some((line) => line.result.applied)) mirrored += 1;
        else skipped.push({ id: snapshot.subscriptionId, why: outcome.lines[0]?.result.why ?? "nothing to write" });
        if (outcome.duplicates.length > 0) {
          skipped.push({
            id: snapshot.subscriptionId,
            why: `bills one product line twice (${outcome.duplicates.join(", ")}): remove the extra item in Stripe`,
          });
        }
      }

      logger.info(
        {
          actorUserId: ctx.principal.userId,
          ipAddress: context.ipAddress,
          examined: listed.data.length,
          mirrored,
          skipped: skipped.length,
        },
        "Staff re-pulled subscription state from Stripe",
      );

      return {
        status: "ok" as const,
        examined: listed.data.length,
        mirrored,
        skipped: skipped as readonly { readonly id: string; readonly why: string }[],
      };
    }),

  // -------------------------------------------------------------------------
  // create-app 0.48: one __TENANT_LABEL_LOWER__'s billing, from the operator console
  // -------------------------------------------------------------------------

  /**
   * EVERYTHING ABOUT ONE __TENANT_LABEL_LOWER__'S PLAN, for its Billing card in the operator
   * console (create-app 0.48): where it stands in words, what it is on and
   * what it ACTUALLY pays (a price of its own is marked), its renewal or end,
   * its Stripe customer with a dashboard link, its last invoices (live from
   * Stripe, never stored), and its billing history from the audit log.
   *
   * A read; the buttons are the procedures below it, each behind its own key.
   */
  companyBilling: requireStaff("staff.tenants.view")
    .meta({ scope: "staff" })
    .input(z.object({ tenantId: z.string().min(1) }))
    .query(async ({ input }) => {
      const [company] = await db
        .select({ id: tenants.id, name: tenants.name, suspendedAt: tenants.suspendedAt, deletedAt: tenants.deletedAt })
        .from(tenants)
        .where(eq(tenants.id, input.tenantId))
        .limit(1);
      if (!company) throw new TRPCError({ code: "NOT_FOUND", message: "There is no such __TENANT_LABEL_LOWER__." });

      // Read fresh, never from the plan gate's cache (create-app 0.48.1): the
      // card refetches after every action, and a cached "Paused: trial ended"
      // stayed until a reload after "Back to the usual free trial".
      forgetPlanStanding(input.tenantId);
      const standing = await planStandingOf(input.tenantId);
      const trialOverride = await companyTrialEnd(db, input.tenantId);
      // The company's own time zone (its settings), so every date on the card
      // and the dealer's banner is the same day (0.48.1). UTC when it set none.
      const timeZone = (await tenancy.companyProfile(input.tenantId))?.timeZone ?? null;
      const lifetime = await liveLifetimePlan(db, input.tenantId);
      const current = await currentRowOf(input.tenantId);
      const customPrices = await companyPriceHistory(db, input.tenantId);
      const live = customPrices.filter((row) => row.endedAt === null);

      const tierOfRow = current ? plans.tierForRow(current.planKey) : undefined;
      const rowRecord = current ? plans.rows.find((row) => row.key === current.planKey) : undefined;
      const customForRow =
        current && tierOfRow && (current.interval === "month" || current.interval === "year")
          ? live.find((row) => row.tierKey === tierOfRow.key && row.interval === current.interval && row.currency === current.currency) ?? null
          : null;

      const customerId = current?.stripeCustomerId ?? lifetime?.stripeCustomerId ?? (await companyStripeCustomer(db, input.tenantId));
      const secretKey = env.STRIPE_SECRET_KEY;
      const clocks = stripe !== null && testClocksAllowed({ secretKey, appEnv: resolveAppEnv() });

      let invoices: { readonly status: "ok" | "not_configured" | "no_customer" | "unavailable"; readonly list: readonly CustomerInvoice[] } = {
        status: stripe === null ? "not_configured" : customerId === null ? "no_customer" : "ok",
        list: [],
      };
      let testClock: string | null = null;
      let testClockState: { readonly status: string; readonly at: string } | null = null;
      if (stripe !== null && customerId !== null) {
        try {
          invoices = { status: "ok", list: await listCustomerInvoices(stripe, { customerId, limit: 6 }) };
        } catch (error) {
          logger.warn({ err: error, tenantId: input.tenantId }, "a company's invoices couldn't be read from Stripe");
          invoices = { status: "unavailable", list: [] };
        }
        if (clocks) {
          try {
            const customer = await stripe.stripe.customers.retrieve(customerId);
            const clock = "deleted" in customer && customer.deleted ? null : (customer as { test_clock?: string | { id: string } | null }).test_clock ?? null;
            testClock = clock === null ? null : typeof clock === "string" ? clock : clock.id;
            // Where the clock is, and whether Stripe is still moving it (0.48.1).
            const state = testClock === null ? null : await testClockStatus(stripe, testClock);
            testClockState = state === null ? null : { status: state.status, at: state.frozenTime.toISOString() };
          } catch {
            testClock = null;
          }
        }
      }

      const history = await db
        .select({ id: auditLog.id, action: auditLog.action, at: auditLog.createdAt, actorEmail: users.email, metadata: auditLog.metadata })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.actorUserId))
        .where(and(eq(auditLog.tenantId, input.tenantId), ilike(auditLog.action, "billing.%")))
        .orderBy(desc(auditLog.createdAt))
        .limit(20);

      return {
        company: {
          id: company.id,
          name: company.name,
          status: company.deletedAt ? "deleted" : company.suspendedAt ? "suspended" : "active",
          /** IANA time zone the card's dates are said in (0.48.1); null: UTC. */
          timeZone,
        },
        standing:
          standing === null
            ? null
            : {
                state: standing.state,
                open: standing.open,
                until: standing.until?.toISOString() ?? null,
                tierKey: standing.tierKey,
                lifetime: lifetime !== null,
              },
        /** The trial end staff set, when one is set: it wins over the usual trial. */
        trialEndsAt: trialOverride?.toISOString() ?? null,
        plan: current
          ? {
              planKey: current.planKey,
              tierKey: tierOfRow?.key ?? null,
              tierName: tierOfRow?.name ?? current.planName,
              line: current.line,
              interval: current.interval,
              currency: current.currency,
              status: current.status,
              /** What it is charged each period: Stripe's own amount when mirrored, else the list price. */
              charged: current.priceMinor !== null ? formatMinor(current.priceMinor, current.currency) : null,
              listPrice: rowRecord ? formatMinor(rowRecord.priceMinor, rowRecord.currency) : null,
              custom: customForRow !== null,
              lifetime: lifetime !== null && lifetime.subscriptionId === current.id,
              freeMonths: current.stripeSubscriptionId === null && (current.lastEventId ?? "").startsWith("comp:"),
              paidByCard: current.stripeSubscriptionId !== null,
              /** On Stripe's trial with a card saved (0.48.1): "Free trial, card on file", not "Paying". */
              trialing: current.status === "trialing",
              trialEndsAt: current.trialEndsAt?.toISOString() ?? null,
              currentPeriodStart: current.currentPeriodStart?.toISOString() ?? null,
              currentPeriodEnd: current.currentPeriodEnd?.toISOString() ?? null,
              cancelAtPeriodEnd: current.cancelAtPeriodEnd,
              stripeSubscriptionId: current.stripeSubscriptionId,
            }
          : null,
        customPrices: customPrices.map((row) => ({
          id: row.id,
          tierKey: row.tierKey,
          tierName: plans.tier(row.tierKey)?.name ?? row.tierKey,
          interval: row.interval,
          currency: row.currency,
          amount: formatMinor(row.priceMinor, row.currency),
          amountMinor: Number(row.priceMinor),
          note: row.note,
          since: row.createdAt.toISOString(),
          endedAt: row.endedAt?.toISOString() ?? null,
        })),
        stripe:
          customerId === null
            ? null
            : {
                customerId,
                customerUrl: stripeDashboardUrl(secretKey, `customers/${customerId}`),
                subscriptionUrl: current?.stripeSubscriptionId ? stripeDashboardUrl(secretKey, `subscriptions/${current.stripeSubscriptionId}`) : null,
              },
        invoices: {
          status: invoices.status,
          list: invoices.list.map((invoice) => ({
            id: invoice.id,
            number: invoice.number,
            status: invoice.statusWords,
            amount: formatMinor(invoice.status === "open" ? invoice.amountDueMinor : invoice.amountPaidMinor, invoice.currency),
            date: invoice.createdAt.toISOString(),
            hostedUrl: invoice.hostedUrl,
            pdfUrl: invoice.pdfUrl,
            dashboardUrl: invoice.id ? stripeDashboardUrl(secretKey, `invoices/${invoice.id}`) : null,
            /** A $0 invoice (a trial's start, a switch during it), shown muted or hidden (0.48.1). */
            zero: invoice.totalMinor === 0n && invoice.amountPaidMinor === 0n && invoice.amountDueMinor === 0n,
          })),
        },
        history: history.map((row) => ({
          id: String(row.id),
          action: row.action,
          label: (subscriptionAuditedActions as Record<string, { label: string }>)[row.action]?.label ?? row.action,
          at: row.at.toISOString(),
          by: row.actorEmail ?? null,
        })),
        /** What the card can offer: the tiers on each cadence, with their list prices. */
        tiers: plans.tiers
          .filter((tier) => tier.isActive)
          .map((tier) => ({
            key: tier.key,
            name: tier.name,
            prices: plans.rows
              .filter((row) => row.tierKey === tier.key && row.interval !== "once")
              .map((row) => ({ interval: row.interval as "month" | "year", currency: row.currency, list: formatMinor(row.priceMinor, row.currency) })),
            // Its price to buy outright, in the default currency (create-app 0.48): staff may set one of its own.
            once: onceListPrice(tier.key),
          }))
          .filter((tier) => tier.prices.length > 0),
        stripeReady: stripe !== null && checkoutMode().kind === "stripe",
        // 0.48.1: where the clock is (`at`) and whether Stripe is still moving it (`status`: advancing, ready).
        testClocks: clocks
          ? { allowed: true as const, clockId: testClock, status: testClockState?.status ?? null, at: testClockState?.at ?? null }
          : { allowed: false as const, clockId: null, status: null, at: null },
      };
    }),

  /**
   * A PRICE OF ITS OWN for one __TENANT_LABEL_LOWER__ (create-app 0.48, 4a): what it pays for a
   * tier on a cadence instead of the list price. Billed at Stripe as its own
   * Price on the tier's Product (never a coupon), so its invoices read like
   * everyone else's at its amount, and repricing the public plan never
   * touches it.
   *
   * Already paying on that tier and cadence: its subscription moves to the new
   * Price FROM ITS NEXT RENEWAL (nothing charged or credited today). Not yet:
   * its next checkout (or a switch to that cadence) uses it. A tier sold by
   * hand only (`onSale: false`) can be bought at its own price this way.
   */
  setCompanyPrice: requireStaff(MANAGE_PERMISSION)
    .meta({ scope: "staff" })
    .input(
      z.object({
        tenantId: z.string().min(1),
        tierKey: z.string().min(1),
        // `once` (create-app 0.48): its price to buy the plan outright.
        interval: pricedInterval,
        currency: z.string().trim().toLowerCase().length(3).optional(),
        amountMinor: z.number().int().min(0).max(99_999_999),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const currency = input.currency ?? defaultCurrency();
      const { tier, row } = pricedRowOrThrow(input.tierKey, input.interval, currency);
      await companyExistsOrThrow(input.tenantId);
      if (await liveLifetimePlan(db, input.tenantId)) throw ownsForGoodRefusal();

      const price = await setCompanyPriceRow(db, {
        tenantId: input.tenantId,
        tierKey: tier.key,
        interval: input.interval,
        currency,
        priceMinor: BigInt(input.amountMinor),
        note: input.note ?? null,
        createdBy: ctx.principal.userId,
      });

      // At Stripe now, when it can be: the Price, and a paying subscription moved onto it.
      let repriced = false;
      if (stripe !== null && checkoutMode().kind === "stripe") {
        const client = stripe;
        const published = await publishedPlanPrice(client, tier, row, row.priceMinor);
        const ensured = await ensureCompanyPrice(client, {
          tenantId: input.tenantId,
          companyName: (await companyNameOf(input.tenantId)) ?? input.tenantId,
          tierKey: tier.key,
          planKey: row.key,
          interval: input.interval,
          currency,
          unitAmountMinor: price.priceMinor,
          productId: published.productId,
        });
        await cacheCompanyStripePrice(db, price.id, ensured.priceId);
        repriced = await repriceIfPaying(client, input.tenantId, tier, row, ensured.priceId, ctx.principal.userId, `company_price:${price.id}`);
      }

      await recordBillingAction({
        action: "billing.price.set",
        actorUserId: ctx.principal.userId,
        tenantId: input.tenantId,
        resourceType: "company_price",
        resourceId: price.id,
        metadata: { tierKey: tier.key, interval: input.interval, currency, amountMinor: String(price.priceMinor), note: input.note ?? null, repriced },
      });
      logger.warn({ tenantId: input.tenantId, by: ctx.principal.userId, planKey: row.key, amountMinor: String(price.priceMinor) }, "A company's own price was set");
      return { price: formatMinor(price.priceMinor, currency), applies: repriced ? ("next_renewal" as const) : ("next_checkout" as const) };
    }),

  /** Take a __TENANT_LABEL_LOWER__'s own price away (4a): the list price applies again, from its next renewal if it pays. */
  clearCompanyPrice: requireStaff(MANAGE_PERMISSION)
    .meta({ scope: "staff" })
    .input(
      z.object({
        tenantId: z.string().min(1),
        tierKey: z.string().min(1),
        interval: pricedInterval,
        currency: z.string().trim().toLowerCase().length(3).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const currency = input.currency ?? defaultCurrency();
      const ended = await clearCompanyPriceRow(db, { tenantId: input.tenantId, tierKey: input.tierKey, interval: input.interval, currency });
      if (ended === 0) return { cleared: false as const };
      let repriced = false;
      const tier = plans.tier(input.tierKey);
      const row = tier ? plans.rows.find((candidate) => candidate.key === planRowKey(tier.key, input.interval, currency)) : undefined;
      if (tier && row && stripe !== null && checkoutMode().kind === "stripe") {
        const published = await publishedPlanPrice(stripe, tier, row, row.priceMinor);
        repriced = await repriceIfPaying(stripe, input.tenantId, tier, row, published.priceId, ctx.principal.userId, `company_price_clear:${input.tenantId}:${row.key}:${Date.now()}`);
      }
      await recordBillingAction({
        action: "billing.price.cleared",
        actorUserId: ctx.principal.userId,
        tenantId: input.tenantId,
        resourceType: "company_price",
        resourceId: `${input.tenantId}:${input.tierKey}:${input.interval}:${currency}`,
        metadata: { tierKey: input.tierKey, interval: input.interval, currency, repriced },
      });
      return { cleared: true as const, applies: repriced ? ("next_renewal" as const) : ("next_checkout" as const) };
    }),

  /**
   * WHEN THIS __TENANT_LABEL_LOWER__'S FREE TRIAL ENDS (create-app 0.48, 4b): later, to
   * give it more time, or (on a test site) yesterday, to see what a closed
   * __TENANT_LABEL_LOWER__ sees. Wins over "made + BILLING_TRIAL_DAYS". `endsOn` null goes back
   * to the usual trial. The banner keeps saying "Free trial: N days left".
   * Only matters before the __TENANT_LABEL_LOWER__ has a plan: a plan, once had, decides.
   */
  setTrialEnd: requireStaff(RESYNC_PERMISSION)
    .meta({ scope: "staff" })
    .input(
      z.object({
        tenantId: z.string().min(1),
        /** The last day of the trial (UTC), "2027-01-31"; null for the usual trial. */
        endsOn: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "a date like 2027-01-31")
          .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v, "a real date")
          .nullable(),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await companyExistsOrThrow(input.tenantId);
      // The END of that day, UTC: "ends on the 31st" is open all of the 31st.
      const endsAt = input.endsOn === null ? null : new Date(`${input.endsOn}T23:59:59Z`);
      if (endsAt !== null && endsAt.getTime() > Date.now() + 2 * 366 * 24 * 60 * 60 * 1000) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A free trial can be set at most two years ahead. Give free months instead." });
      }
      const before = await companyTrialEnd(db, input.tenantId);
      await setCompanyTrialEndRow(db, { tenantId: input.tenantId, trialEndsAt: endsAt, note: input.note ?? null, updatedBy: ctx.principal.userId });
      await recordBillingAction({
        action: "billing.trial.extended",
        actorUserId: ctx.principal.userId,
        tenantId: input.tenantId,
        resourceType: "company_billing_terms",
        resourceId: input.tenantId,
        metadata: { from: before?.toISOString() ?? null, to: endsAt?.toISOString() ?? null, note: input.note ?? null },
      });
      return { trialEndsAt: endsAt?.toISOString() ?? null };
    }),

  /**
   * What switching this __TENANT_LABEL_LOWER__'s plan costs today, before anything changes
   * (create-app 0.48, 4c): the owner's own preview, found by its live Stripe
   * subscription. Monthly to yearly, or onto another tier.
   */
  staffPreviewPlanChange: requireStaff(MANAGE_PERMISSION)
    .meta({ scope: "staff" })
    .input(
      z.object({
        tenantId: z.string().min(1),
        tierKey: z.string().min(1),
        interval: subscribableInterval,
        currency: z.string().trim().toLowerCase().length(3),
      }),
    )
    .mutation(async ({ input }) => previewChangeFor(input.tenantId, input, { handSoldOk: true })),

  /** Switch this __TENANT_LABEL_LOWER__'s plan, as previewed (4c): the owner's own change, audited as staff's. */
  staffChangePlan: requireStaff(MANAGE_PERMISSION)
    .meta({ scope: "staff" })
    .input(
      z.object({
        tenantId: z.string().min(1),
        tierKey: z.string().min(1),
        interval: subscribableInterval,
        currency: z.string().trim().toLowerCase().length(3),
        prorationDate: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const result = await changePlanFor(input.tenantId, ctx.principal.userId, input, { handSoldOk: true });
      await recordBillingAction({
        action: "billing.subscription.staff_changed",
        actorUserId: ctx.principal.userId,
        tenantId: input.tenantId,
        resourceType: "subscription",
        resourceId: input.tenantId,
        metadata: { tierKey: input.tierKey, interval: input.interval, currency: input.currency, applied: result.applied },
      });
      return result;
    }),

  /**
   * End this __TENANT_LABEL_LOWER__'s plan (create-app 0.48, 4d): at the end of the period it
   * paid for (renewing stops; nothing is cut off early), or NOW. Now stops a
   * card subscription at Stripe today with nothing refunded or credited
   * (refunds are made in Stripe's dashboard; the card links there). Free
   * months and a plan bought outright end here too. Audited as staff's.
   */
  staffCancel: requireStaff(MANAGE_PERMISSION)
    .meta({ scope: "staff" })
    .input(z.object({ tenantId: z.string().min(1), when: z.enum(["period_end", "now"]) }))
    .mutation(async ({ ctx, input }) => staffEnd(input.tenantId, ctx.principal.userId, input.when)),

  /** Undo a scheduled end (4d): the plan renews again; nothing is charged today. */
  staffResume: requireStaff(MANAGE_PERMISSION)
    .meta({ scope: "staff" })
    .input(z.object({ tenantId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => staffEnd(input.tenantId, ctx.principal.userId, "resume")),

  /**
   * A PLAN BOUGHT OUTRIGHT (create-app 0.48, 4e): one payment on Stripe's
   * hosted checkout (`mode: "payment"`) for the tier's one-time price
   * (`once:` in src/plans.ts), and the plan is the __TENANT_LABEL_LOWER__'s for good: it never
   * renews. Recorded by the webhook from `checkout.session.completed`; a full
   * refund in Stripe's dashboard ends it (`charge.refunded`).
   *
   * Refused beside a plan paid by card (cancel that first, so nobody pays
   * twice) and beside a lifetime plan already held. With no Stripe keys (a
   * laptop), it is recorded at once with nothing charged, like a simulated
   * subscription.
   */
  buyLifetime: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .input(
      z.object({
        tierKey: z.string().min(1),
        currency: z.string().trim().toLowerCase().min(3).max(3),
      }),
    )
    .mutation(async ({ ctx, input }): Promise<{ readonly url: string | null; readonly recorded: boolean }> => {
      const mode = checkoutMode();
      const tier = plans.tier(input.tierKey);
      if (tier === undefined || !tier.isActive) {
        throw new TRPCError({ code: "NOT_FOUND", message: `There is no plan called "${input.tierKey}".` });
      }
      const notSold = notOnSaleReason(tier);
      if (notSold !== null) throw new TRPCError({ code: "PRECONDITION_FAILED", message: notSold });
      const priceMinor = priceFor(tier, "once", input.currency);
      const row = plans.rows.find((candidate) => candidate.key === planRowKey(tier.key, "once", input.currency));
      if (priceMinor === undefined || row === undefined) {
        throw new TRPCError({ code: "NOT_FOUND", message: `${tier.name} can't be bought outright in ${input.currency.toUpperCase()}.` });
      }
      if (await liveLifetimePlan(db, ctx.tenantId)) throw ownsForGoodRefusal();
      const paying = await liveStripeSubscription(db, ctx.tenantId);
      if (paying) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "This __TENANT_LABEL_LOWER__ pays monthly or yearly now. Cancel that plan first, and once it has ended, buy it outright, so it's never paid for twice.",
        });
      }

      if (mode.kind === "simulated") {
        const now = new Date();
        await applySubscription({
          tenantId: ctx.tenantId,
          tierKey: tier.key,
          planKey: row.key,
          stripeSubscriptionId: null,
          stripeCustomerId: null,
          status: "active",
          currentPeriodStart: now,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          canceledAt: null,
          trialEndsAt: null,
          observedAt: now,
          observedBy: `lifetime:${simulatedSubscriptionRef()}`,
          source: "simulated",
          actorUserId: ctx.principal.userId,
        });
        logger.warn({ tenantId: ctx.tenantId, tierKey: tier.key }, "SIMULATED LIFETIME PLAN — no money collected, no Stripe call made");
        return { url: null, recorded: true };
      }
      if (mode.kind !== "stripe" || stripe === null) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: mode.reason });
      }
      // Hosted only when opted in (create-app 0.48); the default is
      // `startPlanCheckout` with `interval: "once"`, on our own page.
      if (!billingOptions.hostedCheckout) throw hostedOffRefusal();
      const client = stripe;
      const ownWorkspace = await isOwnPersonalWorkspace(ctx.tenantId, ctx.principal.userId);
      const prepared = await prepareCompanyCheckout(client, {
        tenantId: ctx.tenantId,
        ...(ownWorkspace ? { userId: ctx.principal.userId } : {}),
        knownCustomerId: await companyStripeCustomer(db, ctx.tenantId),
        ...(await billingContactOf(ctx.tenantId, ctx.principal, ownWorkspace)),
      });
      if (prepared.existingSubscription) throw alreadyPaysRefusal(prepared.existingSubscription.status);
      const published = await publishedPlanPrice(client, tier, row, priceMinor);
      const returnUrls = checkoutReturnUrls(client.appUrl, { successPath: "/account/billing/return", cancelPath: "/account/billing" });
      const stamp = { purchase: LIFETIME_PURCHASE, planKey: row.key, tierKey: tier.key, userId: ctx.principal.userId };
      const session = await createCheckoutSession(client, {
        tenantId: ctx.tenantId,
        params: {
          mode: "payment",
          line_items: [{ price: published.priceId, quantity: 1 }],
          success_url: returnUrls.success_url,
          cancel_url: returnUrls.cancel_url,
          customer: prepared.customerId,
          metadata: stamp,
          payment_intent_data: { metadata: stamp },
          // A real invoice for the purchase (number, PDF, the company's name), like every renewal has.
          invoice_creation: { enabled: true, invoice_data: { metadata: stamp } },
          ...checkoutExtras(),
        },
        // Per ten minutes: a double click opens one checkout; a try after an abandoned one opens a fresh one.
        idempotencyKey: `lifetime_checkout:${ctx.tenantId}:${row.key}:${Math.floor(Date.now() / 600_000)}`,
      });
      if (session.url === null) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Stripe returned a checkout session with no URL." });
      }
      return { url: session.url, recorded: false };
    }),

  /**
   * A STRIPE TEST CLOCK for this __TENANT_LABEL_LOWER__ (create-app 0.48, K7): a test customer
   * on a clock that can be moved forward, so a renewal (or a card failing at
   * one) can be seen today. Only with a test key and NEVER in production.
   * The __TENANT_LABEL_LOWER__'s next checkout reuses this customer (allow about a minute for
   * Stripe's search to find it). Refused if it already has a Stripe customer:
   * use a fresh test __TENANT_LABEL_LOWER__.
   */
  testClockStart: requireStaff(MANAGE_PERMISSION)
    .meta({ scope: "staff" })
    .input(z.object({ tenantId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const client = testClockClientOrThrow();
      const name = await companyNameOf(input.tenantId);
      if (name === null) throw new TRPCError({ code: "NOT_FOUND", message: "There is no such __TENANT_LABEL_LOWER__." });
      const existing = await resolveStripeCustomer(client, { tenantId: input.tenantId, knownCustomerId: await companyStripeCustomer(db, input.tenantId), email: null, create: false });
      if (existing !== null) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "This __TENANT_LABEL_LOWER__ already has a Stripe customer, and a test clock only goes on a new one. Make a fresh test __TENANT_LABEL_LOWER__ for it.",
        });
      }
      // 0.48.1: the company's billing email on it (staging: "Email not provided"), so its receipts are sent.
      const contact = await billingContactOf(input.tenantId, null, false);
      const made = await createTestClockCustomer(client, { tenantId: input.tenantId, name: contact.name ?? name, email: contact.email });
      await recordBillingAction({
        action: "billing.testclock.started",
        actorUserId: ctx.principal.userId,
        tenantId: input.tenantId,
        resourceType: "stripe_test_clock",
        resourceId: made.clockId,
        metadata: { customerId: made.customerId },
      });
      return { clockId: made.clockId, customerId: made.customerId, at: made.frozenTime.toISOString() };
    }),

  /** Move this __TENANT_LABEL_LOWER__'s test clock forward `days` (K7): Stripe renews what falls due, and the webhook hears it. */
  testClockAdvance: requireStaff(MANAGE_PERMISSION)
    .meta({ scope: "staff" })
    .input(z.object({ tenantId: z.string().min(1), days: z.number().int().min(1).max(400) }))
    .mutation(async ({ ctx, input }) => {
      const client = testClockClientOrThrow();
      const customerId = await resolveStripeCustomer(client, { tenantId: input.tenantId, knownCustomerId: await companyStripeCustomer(db, input.tenantId), email: null, create: false });
      const customer = customerId === null ? null : await client.stripe.customers.retrieve(customerId);
      const raw = customer && !("deleted" in customer && customer.deleted) ? (customer as { test_clock?: string | { id: string } | null }).test_clock ?? null : null;
      const clockId = raw === null ? null : typeof raw === "string" ? raw : raw.id;
      if (clockId === null) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "This __TENANT_LABEL_LOWER__ has no test clock. Start one first, on a fresh test __TENANT_LABEL_LOWER__." });
      }
      const clock = await client.stripe.testHelpers.testClocks.retrieve(clockId);
      const to = new Date((clock.frozen_time + input.days * 24 * 60 * 60) * 1000);
      let moved: Awaited<ReturnType<typeof advanceTestClock>>;
      try {
        moved = await advanceTestClock(client, { clockId, to });
      } catch (error) {
        // "Still moving" or "only forward": the words are for staff as they are.
        if (error instanceof RangeError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        throw error;
      }
      await recordBillingAction({
        action: "billing.testclock.advanced",
        actorUserId: ctx.principal.userId,
        tenantId: input.tenantId,
        resourceType: "stripe_test_clock",
        resourceId: clockId,
        metadata: { days: input.days, to: moved.targetTime.toISOString() },
      });
      // 0.48.1: `at` is where the clock is GOING (Stripe answers before it
      // gets there, with the old time); `status` is "advancing" until it does.
      return { clockId, status: moved.status, at: moved.targetTime.toISOString(), from: moved.frozenTime.toISOString() };
    }),

  // -------------------------------------------------------------------------
  // create-app 0.48: a plan paid for on OUR OWN PAGE (the default)
  // -------------------------------------------------------------------------

  /**
   * START PAYING FOR A PLAN, ON THIS APP'S OWN CHECKOUT PAGE
   * (`/account/billing/checkout`). No Stripe-hosted page, popup or portal:
   * the answer is a client secret the page's Payment Element confirms.
   *
   *   month / year, free trial left (48h or more): the card is SAVED
   *     (`kind: "setup"`, `confirmSetup`) and nothing is charged. No
   *     subscription is made until the card is saved (create-app 0.48.2):
   *     then the webhook or the return page starts it on the trial
   *     (`saveCardFrom`), first charged at the trial's end. Opening this page
   *     alone never signs the __TENANT_LABEL_LOWER__ up.
   *   month / year, no trial left: the subscription's first invoice is PAID
   *     now (`kind: "payment"`, `confirmPayment`).
   *   once: a real Stripe invoice with one item, paid now (`kind: "payment"`);
   *     the plan is recorded from `invoice.paid` / `payment_intent.succeeded`.
   *
   * A price staff set for this __TENANT_LABEL_LOWER__ is charged instead of the list price,
   * on all three. ONE ATTEMPT AT A TIME: a reload, a second tab or Back picks
   * up the attempt already waiting at Stripe; choosing something else cancels
   * (or voids) it first. A double click is one idempotency key, so one charge.
   */
  startPlanCheckout: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .input(
      z.object({
        tierKey: z.string().min(1),
        interval: z.enum(["month", "year", "once"]),
        currency: z.string().trim().toLowerCase().min(3).max(3),
      }),
    )
    .mutation(async ({ ctx, input }): Promise<PlanCheckoutStart> => {
      const client = stripeOrThrow();
      if (await liveLifetimePlan(db, ctx.tenantId)) throw ownsForGoodRefusal();
      const multiLine = plans.lines.length > 1;
      try {
        const ownWorkspace = await isOwnPersonalWorkspace(ctx.tenantId, ctx.principal.userId);
        const customerId = await resolveStripeCustomer(client, {
          tenantId: ctx.tenantId,
          ...(ownWorkspace ? { userId: ctx.principal.userId } : {}),
          knownCustomerId: await companyStripeCustomer(db, ctx.tenantId),
          // K4: the company's name on its customer, so its invoices are billed
          // to it; 0.48.1: its billing email too (filled on a customer made
          // without one, e.g. a test clock's), so Stripe's receipts reach it.
          ...(await billingContactOf(ctx.tenantId, ctx.principal, ownWorkspace)),
        });
        if (customerId === null) throw new Error("resolveStripeCustomer made no customer.");
        const who = { tenantId: ctx.tenantId, userId: ctx.principal.userId, customerId };
        if (input.interval === "once") return await startLifetimeFor(client, who, { tierKey: input.tierKey, currency: input.currency });
        return await startSubscriptionFor(client, who, { tierKey: input.tierKey, interval: input.interval, currency: input.currency });
      } catch (error) {
        throw checkoutRefusal(error, multiLine, ctx.tenantId);
      }
    }),

  /**
   * BACK FROM THE PAYMENT ELEMENT (create-app 0.48): the return page hands
   * over what Stripe added to its address (`payment_intent` or `setup_intent`,
   * and its client secret). The intent is read from Stripe, and only with its
   * own secret and only for this __TENANT_LABEL_LOWER__; its OWN status decides, never
   * `redirect_status`. Then the result is written AT ONCE (the webhook does
   * the same a moment later, harmlessly): the subscription mirrored, the
   * plan bought outright recorded, the new card made the default. Answers the
   * outcome in words.
   */
  finishCheckout: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .input(
      z.object({
        intentId: z.string().regex(/^(pi|seti)_[A-Za-z0-9_]{4,250}$/, "a Stripe payment or setup id"),
        clientSecret: z.string().min(10).max(500),
      }),
    )
    .mutation(async ({ ctx, input }): Promise<CheckoutOutcome> => {
      const client = stripeOrThrow();
      const returned = await readReturnedIntent(client, input);
      // A PaymentIntent is named by its own stamp, else by the invoice it paid
      // (create-app 0.48.1: the staging test came back from a PAID lifetime
      // invoice whose PaymentIntent, Stripe's own, didn't name the tenant).
      const paid = returned?.kind === "payment" ? await stampOfReturnedPayment(client, returned.intent) : null;
      const metadata = paid?.metadata ?? returned?.intent.metadata ?? {};
      if (returned === null || metadata["tenantId"] !== ctx.tenantId) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "That payment couldn't be found. Nothing here was changed. If you were charged, the receipt Stripe emailed you is the proof; contact us with it rather than paying again.",
        });
      }
      const observedBy = `return:${returned.intent.id}`;
      const purpose = purposeOf(metadata);
      try {
        if (returned.kind === "setup") return await finishSetup(client, returned.intent, purpose, observedBy);
        // The intent with its stamp (its own, or its invoice's: tenant, purchase, plan row and `lifetimeInvoiceId`).
        return await finishPayment(client, { ...returned.intent, metadata: { ...metadata } } as Stripe.PaymentIntent, purpose, observedBy);
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        // Stripe's own status decides the words, never "couldn't be found"
        // for money that moved. Whatever failed writing it here (Stripe, or
        // the webhook writing the same row at the same moment), the webhook
        // records it a moment later.
        logger.warn({ err: error, tenantId: ctx.tenantId, intentId: returned.intent.id }, "the checkout's result couldn't be written at once; the webhook will");
        return afterWriteFailed(purpose, returned.intent.status);
      } finally {
        // The banner and every plan check read the new standing at once, not after the gate's cache.
        forgetPlanStanding(ctx.tenantId);
      }
    }),

  /**
   * A NEW CARD, ON OUR OWN PAGE (`/account/billing/card`, create-app 0.48):
   * a SetupIntent for this __TENANT_LABEL_LOWER__'s Stripe customer. Once Stripe confirms it,
   * `finishCheckout` (and `setup_intent.succeeded`) make it the card the
   * customer and its live plan are charged on, and pay a failed invoice with
   * it. Nothing is charged by saving it.
   */
  startCardUpdate: requireTenant("subscriptions.manage")
    .meta({ scope: "tenant" })
    .mutation(async ({ ctx }): Promise<{ readonly clientSecret: string }> => {
      const client = stripeOrThrow();
      const customerId = await existingCustomerOf(client, ctx.tenantId, ctx.principal.userId);
      if (customerId === null) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "There's no card to change yet. Choose a plan first; its card is the one you'll change here." });
      }
      try {
        const started = await startStripeCardUpdate(client, { customerId, tenantId: ctx.tenantId, userId: ctx.principal.userId, paymentMethodTypes: planPaymentMethods() });
        return { clientSecret: started.clientSecret };
      } catch (error) {
        throw checkoutRefusal(error, false, ctx.tenantId);
      }
    }),

  /**
   * THE CARD ON FILE, as a person reads it ("Visa ending 4242, expires
   * 12/2030"), for the billing page and "Update card". Read live from Stripe,
   * never stored.
   */
  cardOnFile: requireTenant("subscriptions.view")
    .meta({ scope: "tenant" })
    .query(async ({ ctx }): Promise<CardOnFileView> => {
      if (stripe === null || checkoutMode().kind !== "stripe") return { status: "not_configured", card: null };
      try {
        const customerId = await existingCustomerOf(stripe, ctx.tenantId, ctx.principal.userId);
        if (customerId === null) return { status: "no_customer", card: null };
        const card = await stripeCardOnFile(stripe, customerId);
        return {
          status: "ok",
          card:
            card === null
              ? null
              : {
                  words:
                    `${card.brand}${card.last4 ? ` ending ${card.last4}` : ""}` +
                    (card.expMonth !== null && card.expYear !== null ? `, expires ${String(card.expMonth).padStart(2, "0")}/${card.expYear}` : ""),
                },
        };
      } catch (error) {
        logger.warn({ err: error, tenantId: ctx.tenantId }, "the card on file couldn't be read from Stripe");
        return { status: "unavailable", card: null };
      }
    }),

  /** What the firm's own tables currently say. The resync's before-picture. */
  mirrored: requireStaff(RESYNC_PERMISSION)
    .meta({ scope: "staff" })
    .query(async () => listMirroredSubscriptions()),
});

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * The tier, the projected row and the amount, or a refusal saying which of the
 * three was missing.
 *
 * ONE FUNCTION FOR BOTH PURCHASE PATHS, exactly as `purchasableOrThrow` is one
 * function for `createIntent` and `checkout.simulate`. The requirement is not
 * "simulate checks the same things today"; it is that a simulated subscription
 * can never be granted for a tier a real one would refuse, including after
 * somebody adds a fourth rule and remembers only one call site.
 */
function planRowOrThrow(
  input: {
    readonly tierKey: string;
    readonly interval: "month" | "year";
    readonly currency: string;
  },
  /**
   * create-app 0.48: a tier not on sale may still be bought when staff set
   * this __TENANT_LABEL_LOWER__ a price for it, or when staff switch it there themselves.
   */
  options: { readonly handSoldOk?: boolean } = {},
): {
  readonly tier: NonNullable<ReturnType<typeof plans.tier>>;
  readonly row: (typeof plans.rows)[number];
  readonly priceMinor: bigint;
} {
  const tier = plans.tier(input.tierKey);
  if (tier === undefined) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `There is no plan called "${input.tierKey}".`,
    });
  }

  if (!tier.isActive) {
    // Same message a missing tier gets. A retired tier is closed to new
    // subscriptions and the difference between "retired" and "never existed" is
    // information about the firm's pricing history.
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `There is no plan called "${input.tierKey}".`,
    });
  }

  // ON SALE (billing 0.6): a plan marked "coming" is shown with its price and
  // never sold; one marked onSale: false is put on by hand only (free months,
  // from the Subscribers page). Every way in — a new checkout, a simulated
  // one, a change of plan, an added line — comes through here.
  const notSold = notOnSaleReason(tier);
  if (notSold !== null && options.handSoldOk !== true) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: notSold });
  }

  const interval: PlanInterval = input.interval;
  const priceMinor = priceFor(tier, interval, input.currency);
  if (priceMinor === undefined) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message:
        `${tier.name} is not sold ${input.interval}ly in ` +
        `${input.currency.toUpperCase()}. A tier with no price on an interval is ` +
        `a real decision — "talk to us" is a plan — so this is a refusal rather ` +
        `than a zero.`,
    });
  }

  const key = planRowKey(tier.key, interval, input.currency);
  const row = plans.rows.find((candidate) => candidate.key === key);
  if (row === undefined) {
    // Unreachable while `priceFor` and the projection agree, which is what
    // `definePlans` enforces at construction. Loud rather than absent, because
    // the alternative is a checkout that charges an amount no row describes.
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message:
        `${tier.name} has a price for ${key} and the record projects no row for ` +
        `it. definePlans should have refused that catalog.`,
    });
  }

  return { tier, row, priceMinor };
}

/**
 * Remember what Stripe was told, on the row the record projected.
 *
 * A cache write, never a catalogue write: the amount, the name and the interval
 * are the record's and are not touched here. Only the two ids move, and they
 * move in one direction — Stripe told us what it created, and the next checkout
 * must find the same objects rather than making a second set.
 */
async function cachePlanIds(
  planKey: string,
  published: { readonly productId: string; readonly priceId: string },
): Promise<void> {
  await db
    .update(planTable)
    .set({
      stripeProductId: published.productId,
      stripePriceId: published.priceId,
      updatedAt: new Date(),
    })
    .where(eq(planTable.key, planKey));
}

/**
 * The Stripe client, or the plain refusal a deployment that can't take a
 * payment gives. `checkoutMode()` decides, as it does for the account page
 * (create-app 0.44.1): with a secret key but no STRIPE_WEBHOOK_SECRET a plan
 * change or a new line would be charged at Stripe, and only the webhook writes
 * the change here, so it is refused too.
 */
function stripeOrThrow(): NonNullable<typeof stripe> {
  if (!stripe || checkoutMode().kind !== "stripe") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      // The owner's words; the operator's (STRIPE_SECRET_KEY, /setup) are on /setup.
      message: "Paying for a plan isn't switched on for this site yet. Please try again later.",
    });
  }
  return stripe;
}

/**
 * The plan's price, published to Stripe if it isn't yet — the same steps
 * `subscribeToPlan` takes, shared so a plan change can never charge a price
 * a new subscription wouldn't.
 */
async function publishedPlanPrice(
  client: NonNullable<typeof stripe>,
  tier: NonNullable<ReturnType<typeof plans.tier>>,
  row: (typeof plans.rows)[number],
  priceMinor: bigint,
): Promise<{ readonly productId: string; readonly priceId: string }> {
  const [cached] = await db
    .select({ stripeProductId: planTable.stripeProductId, stripePriceId: planTable.stripePriceId })
    .from(planTable)
    .where(eq(planTable.key, row.key))
    .limit(1);
  if (!cached) {
    logger.error({ planKey: row.key }, "plans table has no row for this plan: run pnpm db:seed:plans");
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      // The owner's words; the fix (pnpm db:seed:plans) is in the log line above.
      message: "This plan isn't ready to buy yet. Please try again later.",
    });
  }
  const published = await ensurePlanPrice(client, {
    planKey: row.key,
    tierKey: tier.key,
    name: row.name,
    description: row.description,
    interval: row.interval,
    unitAmountMinor: priceMinor,
    currency: row.currency,
    cachedProductId: cached.stripeProductId,
    cachedPriceId: cached.stripePriceId,
  });
  await cachePlanIds(row.key, published);
  return published;
}

/** A plan change Stripe can't make, in words: a cancelled subscription, or one edited by hand in Stripe. */
function planChangeRefusal(error: unknown): unknown {
  if (error instanceof PlanChangeError) {
    return new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        error.code === "not_changeable"
          ? "This plan can't be changed right now because the subscription isn't active. Choose a plan to start a new one."
          : error.code === "stale_preview"
            ? error.message
            : error.code === "no_such_item"
              ? "Your plan was just changed somewhere else. Reload the page and try again."
              : error.code === "already_on_price"
                ? "That's already on your plan."
                : error.code === "not_added"
                  ? "Nothing was added or charged. Reload the page and try again."
                  : "This plan can't be switched here. Contact support and we'll change it for you.",
      cause: error,
    });
  }
  return error;
}

/**
 * "You already have a plan", in words that say what to do (review M7): a
 * plan whose payment failed is fixed by updating the card, not by a second
 * checkout or a plan change.
 */
function alreadyPaysRefusal(status: string, multiLine = false): TRPCError {
  if (status === "past_due" || status === "unpaid") {
    return new TRPCError({
      code: "CONFLICT",
      message: "The last payment for this plan didn't go through. Update the card under Payment methods to keep it running.",
    });
  }
  if (status === "incomplete") {
    return new TRPCError({
      code: "CONFLICT",
      message: "A checkout for this plan was started but not finished. Finish it, or wait a few minutes and try again.",
    });
  }
  if (multiLine) {
    // PRODUCT LINES (billing 0.5): another line is added to the plan already
    // paid for — one subscription, one bill — never a second checkout.
    return new TRPCError({
      code: "CONFLICT",
      message: "This __TENANT_LABEL_LOWER__ already pays for a plan here. Add this one to it (or use Change plan on the same line), so it's one bill and never charged twice.",
    });
  }
  return new TRPCError({
    code: "CONFLICT",
    message: "This __TENANT_LABEL_LOWER__ already pays for a plan. Use Change plan, so it's never charged twice.",
  });
}

// ---------------------------------------------------------------------------
// Product lines (billing 0.5)
// ---------------------------------------------------------------------------

/** A product line's name ("Weather"); "this plan" for the one line of a catalog without lines. */
function lineName(key: string): string {
  const line = plans.line(key);
  return line !== undefined && !line.implicit ? line.name : "this plan";
}

/** The cadence and currency a live line is billed on, read off its `plans.key`. */
function cadenceOf(planKey: string | null): { readonly interval: string; readonly currency: string } | null {
  const row = planKey === null ? undefined : plans.rows.find((candidate) => candidate.key === planKey);
  return row ? { interval: row.interval, currency: row.currency } : null;
}

/**
 * Everything on one Stripe subscription is billed together: one cadence, one
 * currency (Stripe refuses a monthly and a yearly item side by side). So with
 * other lines on the plan, a line is added or changed on the plan's own.
 */
function assertSameCadence(lines: readonly LiveStripeLine[], input: { readonly interval: string; readonly currency: string }): void {
  const cadence = cadenceOf(lines[0]?.planKey ?? null);
  if (cadence === null) return;
  if (cadence.interval !== input.interval || cadence.currency !== input.currency.toLowerCase()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        `Your plan is billed ${cadence.interval === "year" ? "yearly" : "monthly"} in ${cadence.currency.toUpperCase()}, ` +
        `and everything on it is billed together. Choose the ${cadence.interval === "year" ? "yearly" : "monthly"} ${cadence.currency.toUpperCase()} price.`,
    });
  }
}

/**
 * The live line a change of tier swaps: the one ON THE TIER'S OWN LINE. A
 * __TENANT_LABEL_LOWER__ paying for another line only is told to add this one instead.
 */
function lineToChange(
  lines: readonly LiveStripeLine[],
  tier: NonNullable<ReturnType<typeof plans.tier>>,
  input: { readonly interval: string; readonly currency: string },
): LiveStripeLine {
  const mine = lines.find((paid) => lineOfStoredRow(plans, paid.planKey, paid.line) === tier.line);
  if (mine === undefined) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        lines.length > 0
          ? `${tier.name} isn't on your plan yet. Add it, so it's on the same bill.`
          : "This __TENANT_LABEL_LOWER__ has no paid plan to change yet. Choose a plan to subscribe.",
    });
  }
  const others = lines.filter((paid) => paid !== mine);
  if (others.length > 0) assertSameCadence(others, input);
  return mine;
}

/** The paid subscription a new line is added to, refused in words when it can't be. */
function lineToAddTo(
  lines: readonly LiveStripeLine[],
  tier: NonNullable<ReturnType<typeof plans.tier>>,
  input: { readonly interval: string; readonly currency: string },
): LiveStripeLine {
  const first = lines[0];
  if (first === undefined) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "There's no paid plan to add this to yet. Choose a plan to subscribe.",
    });
  }
  if (lines.some((paid) => lineOfStoredRow(plans, paid.planKey, paid.line) === tier.line)) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `${lineName(tier.line)} is already on your plan. Use Change plan to move to ${tier.name}.`,
    });
  }
  if (first.status === "past_due" || first.status === "unpaid") {
    throw new TRPCError({
      code: "CONFLICT",
      message: "The last payment for your plan didn't go through. Update the card under Payment methods first, then add this.",
    });
  }
  assertSameCadence(lines, input);
  return first;
}

/**
 * Refuse to add `tier`'s line when Stripe already bills it on this
 * subscription — read item by item the way the MIRROR reads them
 * (`resolveSubscriptionItem`: the cached price, the Price's own stamp, the
 * item's metadata, our own row for the item). Not the cached price alone
 * (review): an item still on a Price from before a repricing isn't the cached
 * one, and reading it as "not a plan" let the same line be added — and billed
 * — twice. Answers the subscription it read.
 */
async function assertLineNotAtStripe(
  client: NonNullable<typeof stripe>,
  subscriptionId: string,
  tier: NonNullable<ReturnType<typeof plans.tier>>,
) {
  const current = await client.stripe.subscriptions.retrieve(subscriptionId);
  const snapshot = subscriptionSnapshot(current);
  for (const item of snapshot.items) {
    const resolution = await resolveSubscriptionItem(snapshot, item);
    if (resolution.kind === "plan" && plans.tier(resolution.tierKey)?.line === tier.line) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `${lineName(tier.line)} is already on your plan. Use Change plan to move to ${tier.name}.`,
      });
    }
  }
  return current;
}

/** Stripe's answer to one idempotency key reused with different parameters — another tab got there first. */
function isIdempotencyConflict(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { type?: unknown }).type === "idempotency_error";
}

// ---------------------------------------------------------------------------
// create-app 0.48: one __TENANT_LABEL_LOWER__'s billing
// ---------------------------------------------------------------------------

/** The currency staff mean when they don't say: US dollars when the plans are priced in them. */
function defaultCurrency(): string {
  return plans.currencies.includes("usd") ? "usd" : (plans.currencies[0] ?? "usd");
}

/**
 * A tier and its plan row on a cadence, for STAFF: the tier must exist and be
 * active, and have a list price on that cadence (the row a subscription points
 * at) — but it may be sold by hand only (`onSale: false`), since a price of
 * its own is how a hand-sold tier is sold.
 */
function pricedRowOrThrow(tierKey: string, interval: "month" | "year" | "once", currency: string) {
  const tier = plans.tier(tierKey);
  if (tier === undefined || !tier.isActive) {
    throw new TRPCError({ code: "NOT_FOUND", message: `There is no plan called "${tierKey}".` });
  }
  const row = plans.rows.find((candidate) => candidate.key === planRowKey(tier.key, interval, currency));
  if (row === undefined) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        `${tier.name} has no ${interval === "year" ? "yearly" : interval === "once" ? "one-time (once:)" : "monthly"} price in ${currency.toUpperCase()} in src/plans.ts. ` +
        `Give it one there first (it can stay off sale): its subscription row needs a plan row to point at.`,
    });
  }
  return { tier, row };
}

async function companyNameOf(tenantId: string): Promise<string | null> {
  const [row] = await db.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  return row?.name ?? null;
}

async function companyExistsOrThrow(tenantId: string): Promise<void> {
  if ((await companyNameOf(tenantId)) === null) {
    throw new TRPCError({ code: "NOT_FOUND", message: "There is no such __TENANT_LABEL_LOWER__." });
  }
}

/** "It's yours for good": a plan bought outright needs nothing more (4e). */
function ownsForGoodRefusal(): TRPCError {
  return new TRPCError({
    code: "CONFLICT",
    message: "This __TENANT_LABEL_LOWER__ bought its plan outright, so there's nothing more to pay. (Refunding that purchase in Stripe ends it.)",
  });
}

/**
 * The two switches on a plan's checkout, both off unless set (create-app
 * 0.48): promotion codes made in Stripe's dashboard, and Stripe Tax. And the
 * company's name and address saved from the checkout to its Stripe customer
 * (K4), so its invoices are billed to the company.
 */
function checkoutExtras(): Pick<
  Stripe.Checkout.SessionCreateParams,
  "allow_promotion_codes" | "automatic_tax" | "customer_update" | "billing_address_collection"
> {
  return {
    ...(env.CHECKOUT_PROMOTION_CODES === "true" ? { allow_promotion_codes: true } : {}),
    ...(env.CHECKOUT_AUTOMATIC_TAX === "true" ? { automatic_tax: { enabled: true } } : {}),
    customer_update: { name: "auto", address: "auto" },
    billing_address_collection: "auto",
  };
}

/**
 * WHAT THIS __TENANT_LABEL_LOWER__ IS CHARGED for a plan row: its own Price when staff set
 * one (4a: `company_prices`, published to Stripe as that company's Price on
 * the tier's Product), else the list Price. A one-time row is always the
 * list price.
 */
async function chargedPrice(
  client: NonNullable<typeof stripe>,
  tenantId: string,
  tier: NonNullable<ReturnType<typeof plans.tier>>,
  row: (typeof plans.rows)[number],
  published: { readonly productId: string; readonly priceId: string },
  listMinor: bigint,
): Promise<{ readonly priceId: string; readonly amountMinor: bigint; readonly custom: boolean }> {
  // A price of its own on any cadence, buying outright included (create-app 0.48).
  const custom = await customPriceFor(db, { tenantId, tierKey: tier.key, interval: row.interval, currency: row.currency });
  if (custom === null) return { priceId: published.priceId, amountMinor: listMinor, custom: false };
  const ensured = await ensureCompanyPrice(client, {
    tenantId,
    companyName: (await companyNameOf(tenantId)) ?? tenantId,
    tierKey: tier.key,
    planKey: row.key,
    interval: row.interval,
    currency: row.currency,
    unitAmountMinor: custom.priceMinor,
    productId: published.productId,
  });
  if (custom.stripePriceId !== ensured.priceId) await cacheCompanyStripePrice(db, custom.id, ensured.priceId);
  return { priceId: ensured.priceId, amountMinor: custom.priceMinor, custom: true };
}

/** Is there a price of its own for this __TENANT_LABEL_LOWER__ on this tier and cadence? Then a hand-sold tier may be bought. */
async function hasOwnPrice(tenantId: string, input: { readonly tierKey: string; readonly interval: "month" | "year"; readonly currency: string }): Promise<boolean> {
  return (await customPriceFor(db, { tenantId, tierKey: input.tierKey, interval: input.interval, currency: input.currency })) !== null;
}

/**
 * Move a __TENANT_LABEL_LOWER__ that already pays for this tier on this cadence onto `priceId`,
 * from its next renewal (nothing charged or credited today), and mirror it.
 * False when it doesn't pay on that tier and cadence (its next checkout or
 * switch uses the price instead).
 */
async function repriceIfPaying(
  client: NonNullable<typeof stripe>,
  tenantId: string,
  tier: NonNullable<ReturnType<typeof plans.tier>>,
  row: (typeof plans.rows)[number],
  priceId: string,
  actorUserId: string,
  idempotencyKey: string,
): Promise<boolean> {
  const lines = await liveStripeLines(db, tenantId);
  const paying = lines.find((paid) => lineOfStoredRow(plans, paid.planKey, paid.line) === tier.line && paid.planKey === row.key);
  if (paying === undefined) return false;
  const updated = await repriceSubscriptionItem(client, {
    subscriptionId: paying.stripeSubscriptionId,
    ...(paying.stripeItemId !== null ? { itemId: paying.stripeItemId } : {}),
    newPriceId: priceId,
    idempotencyKey,
  });
  await mirrorStripeSubscription(subscriptionSnapshot(updated), {
    observedAt: new Date(),
    observedBy: `staff:${actorUserId}`,
    actorUserId,
  });
  return true;
}

/** The plan-change preview, for the owner's own screen and for staff (one rule for both). */
async function previewChangeFor(
  tenantId: string,
  input: { readonly tierKey: string; readonly interval: "month" | "year"; readonly currency: string },
  options: { readonly handSoldOk?: boolean } = {},
) {
  const client = stripeOrThrow();
  const handSoldOk = options.handSoldOk === true || (await hasOwnPrice(tenantId, input));
  const { tier, row, priceMinor } = planRowOrThrow(input, { handSoldOk });
  // The LINE's own item (billing 0.5): a change to Weather never touches Sports.
  const live = lineToChange(await liveStripeLines(db, tenantId), tier, input);
  const published = await publishedPlanPrice(client, tier, row, priceMinor);
  const charged = await chargedPrice(client, tenantId, tier, row, published, priceMinor);
  try {
    const preview = await previewStripePlanChange(client, {
      subscriptionId: live.stripeSubscriptionId,
      ...(live.stripeItemId !== null ? { itemId: live.stripeItemId } : {}),
      newPriceId: charged.priceId,
    });
    return {
      planName: tier.name,
      samePrice: preview.samePrice,
      prorationDate: preview.prorationDate,
      /** "charge": pay `dueNow` today. "credit": `dueNow` comes off the next bills. "none": nothing today. */
      today: preview.dueNowMinor > 0 ? ("charge" as const) : preview.dueNowMinor < 0 ? ("credit" as const) : ("none" as const),
      dueNow: formatMinor(BigInt(Math.abs(preview.dueNowMinor)), preview.currency),
      then: formatMinor(charged.amountMinor, row.currency),
      interval: input.interval,
      /** The __TENANT_LABEL_LOWER__'s own price, not the list price (create-app 0.48). */
      custom: charged.custom,
    };
  } catch (error) {
    throw planChangeRefusal(error);
  }
}

/** The plan change itself, as previewed: the owner's, or staff's on the owner's behalf. */
async function changePlanFor(
  tenantId: string,
  actorUserId: string,
  input: { readonly tierKey: string; readonly interval: "month" | "year"; readonly currency: string; readonly prorationDate: number },
  options: { readonly handSoldOk?: boolean } = {},
): Promise<{ readonly applied: boolean }> {
  const client = stripeOrThrow();
  const handSoldOk = options.handSoldOk === true || (await hasOwnPrice(tenantId, input));
  const { tier, row, priceMinor } = planRowOrThrow(input, { handSoldOk });
  const live = lineToChange(await liveStripeLines(db, tenantId), tier, input);
  const published = await publishedPlanPrice(client, tier, row, priceMinor);
  const charged = await chargedPrice(client, tenantId, tier, row, published, priceMinor);
  try {
    const result = await changeStripePlan(client, {
      subscriptionId: live.stripeSubscriptionId,
      ...(live.stripeItemId !== null ? { itemId: live.stripeItemId } : {}),
      newPriceId: charged.priceId,
      prorationDate: input.prorationDate,
      metadata: { [PLAN_METADATA_KEY]: tier.key, planRowKey: row.key, planLine: tier.line, userId: actorUserId },
      // One change per plan per preview: a double click changes the plan once.
      idempotencyKey: `plan_change:${tenantId}:${row.key}:${input.prorationDate}`,
    });
    logger.info(
      { tenantId, userId: actorUserId, planKey: row.key, applied: result.applied, custom: charged.custom },
      result.applied ? "plan changed on the existing subscription" : "plan change held: the prorated charge didn't go through",
    );
    return { applied: result.applied };
  } catch (error) {
    throw planChangeRefusal(error);
  }
}

/** The __TENANT_LABEL_LOWER__'s current subscription row: the live one if any, else the newest. */
async function currentRowOf(tenantId: string) {
  const rows = await db
    .select({
      id: subscriptions.id,
      status: subscriptions.status,
      line: subscriptions.line,
      planKey: planTable.key,
      planName: planTable.name,
      interval: planTable.interval,
      currency: planTable.currency,
      priceMinor: subscriptions.priceMinor,
      stripeCustomerId: subscriptions.stripeCustomerId,
      stripeSubscriptionId: subscriptions.stripeSubscriptionId,
      stripeItemId: subscriptions.stripeItemId,
      currentPeriodStart: subscriptions.currentPeriodStart,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
      trialEndsAt: subscriptions.trialEndsAt,
      lastEventId: subscriptions.lastEventId,
    })
    .from(subscriptions)
    .innerJoin(planTable, eq(planTable.id, subscriptions.planId))
    .where(eq(subscriptions.tenantId, tenantId))
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
    .limit(50);
  const live: readonly string[] = LIVE_SUBSCRIPTION_STATUSES;
  return rows.find((row) => live.includes(row.status)) ?? rows[0] ?? null;
}

/**
 * Staff end, or un-end, a __TENANT_LABEL_LOWER__'s plan (4d), through the same writer as
 * everything else. A card subscription: Stripe first, its answer mirrored. Free
 * months and a plan bought outright: recorded here (no Stripe object).
 */
async function staffEnd(
  tenantId: string,
  actorUserId: string,
  when: "period_end" | "now" | "resume",
): Promise<{ readonly changed: boolean; readonly status: string; readonly cancelAtPeriodEnd: boolean }> {
  const current = await currentRowOf(tenantId);
  const live: readonly string[] = LIVE_SUBSCRIPTION_STATUSES;
  if (current === null || !live.includes(current.status)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "This __TENANT_LABEL_LOWER__ has no plan running to end or keep." });
  }
  const tier = plans.tierForRow(current.planKey);
  if (tier === undefined) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: `This plan row ("${current.planKey}") is not in src/plans.ts any more.` });
  }
  const now = new Date();
  const freeMonths = current.stripeSubscriptionId === null && (current.lastEventId ?? "").startsWith("comp:");
  const lifetime = current.stripeSubscriptionId === null && current.interval === "once";
  const cancelAction = when === "now" ? "billing.subscription.cancelled_now" : when === "resume" ? "billing.subscription.resumed" : "billing.subscription.cancelled";

  if (when === "resume" && (freeMonths || lifetime)) {
    throw new TRPCError({
      code: "CONFLICT",
      message: freeMonths ? "Free months end on their own date. Give more free months instead." : "A plan bought outright doesn't end on a date, so there's nothing to keep.",
    });
  }
  if (when === "period_end" && lifetime) {
    throw new TRPCError({ code: "CONFLICT", message: "A plan bought outright has no period to end. End it now, or refund it in Stripe." });
  }

  if (current.stripeSubscriptionId !== null) {
    const client = stripeOrThrow();
    let updated: Stripe.Subscription;
    if (when === "now") {
      // Ends today at Stripe; nothing refunded or credited (refunds are made in Stripe's dashboard).
      updated = await client.stripe.subscriptions.cancel(current.stripeSubscriptionId);
    } else {
      if (current.cancelAtPeriodEnd === (when === "period_end")) {
        return { changed: false, status: current.status, cancelAtPeriodEnd: current.cancelAtPeriodEnd };
      }
      updated = await client.stripe.subscriptions.update(current.stripeSubscriptionId, { cancel_at_period_end: when === "period_end" });
    }
    const snapshot = subscriptionSnapshot(updated);
    await mirrorStripeSubscription(snapshot, { observedAt: now, observedBy: `staff:${actorUserId}`, action: cancelAction, actorUserId });
    return { changed: true, status: snapshot.status, cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd };
  }

  if (when === "period_end" && current.cancelAtPeriodEnd) {
    return { changed: false, status: current.status, cancelAtPeriodEnd: true };
  }
  const ending = when === "now";
  await applySubscription({
    tenantId,
    tierKey: tier.key,
    planKey: current.planKey,
    stripeSubscriptionId: null,
    stripeCustomerId: current.stripeCustomerId,
    status: ending ? "canceled" : current.status,
    currentPeriodStart: current.currentPeriodStart,
    currentPeriodEnd: ending ? now : current.currentPeriodEnd,
    cancelAtPeriodEnd: when === "period_end",
    canceledAt: ending || when === "period_end" ? now : null,
    trialEndsAt: current.trialEndsAt,
    observedAt: now,
    observedBy: `staff:${actorUserId}`,
    source: lifetime ? "lifetime" : "simulated",
    action: cancelAction,
    actorUserId,
  });
  return { changed: true, status: ending ? "canceled" : current.status, cancelAtPeriodEnd: when === "period_end" };
}

/** The Stripe client, when this deployment may use test clocks (a test key, never production). */
function testClockClientOrThrow(): NonNullable<typeof stripe> {
  if (stripe === null || !testClocksAllowed({ secretKey: env.STRIPE_SECRET_KEY, appEnv: resolveAppEnv() })) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Test clocks are for test deployments only: a Stripe TEST key, and never production.",
    });
  }
  return stripe;
}

// ---------------------------------------------------------------------------
// create-app 0.48: a plan paid for on our own page
// ---------------------------------------------------------------------------

/** What `startPlanCheckout` hands the page: the next step for its Payment Element, amounts already in words. */
export type PlanCheckoutStart =
  | {
      readonly kind: "setup";
      readonly clientSecret: string;
      /** When the saved card is first charged (the trial's end), ISO. */
      readonly firstChargeOn: string;
      /** What it is charged then, and every period: "$49.00". */
      readonly amount: string;
      readonly reused: boolean;
    }
  | { readonly kind: "payment"; readonly clientSecret: string; readonly amount: string; readonly reused: boolean }
  | { readonly kind: "nothing_due"; readonly reused: boolean };

/** What the return page shows. */
export interface CheckoutOutcome {
  readonly for: "plan" | "lifetime" | "card";
  /** done: it worked. processing: the bank is still deciding. action: the person must finish a step. failed: nothing was charged or saved. */
  readonly state: "done" | "processing" | "action" | "failed";
  readonly title: string;
  readonly body: string;
}

export interface CardOnFileView {
  readonly status: "ok" | "not_configured" | "no_customer" | "unavailable";
  readonly card: { readonly words: string } | null;
}

/** "Plans are bought on our own page", for a hosted-only procedure when the project hasn't opted in. */
function hostedOffRefusal(): TRPCError {
  return new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "Plans are paid for on this site's own checkout page. Choose your plan on the billing page.",
  });
}

/** A tier's one-time list price in the default currency, in words, or null. */
function onceListPrice(tierKey: string): string | null {
  const once = plans.rows.find((row) => row.tierKey === tierKey && row.interval === "once" && row.currency === defaultCurrency());
  return once ? formatMinor(once.priceMinor, once.currency) : null;
}

/** This __TENANT_LABEL_LOWER__'s Stripe customer, never made here (a card update needs one that exists). */
async function existingCustomerOf(client: NonNullable<typeof stripe>, tenantId: string, userId: string): Promise<string | null> {
  const ownWorkspace = await isOwnPersonalWorkspace(tenantId, userId);
  return resolveStripeCustomer(client, {
    tenantId,
    ...(ownWorkspace ? { userId } : {}),
    knownCustomerId: await companyStripeCustomer(db, tenantId),
    email: null,
    create: false,
  });
}

/**
 * Anything `startPlanCheckout` or `startCardUpdate` can throw, in words: our
 * own refusals as they are, Stripe's "you already pay" as the page's own
 * sentence, and anything Stripe said in the owner's words
 * (`describeStripeFailure`), with Stripe's own detail in the log.
 */
function checkoutRefusal(error: unknown, multiLine: boolean, tenantId: string): unknown {
  if (error instanceof TRPCError) return error;
  if (error instanceof PlanCheckoutError) {
    return error.code === "already_paying"
      ? alreadyPaysRefusal(error.status ?? "active", multiLine)
      : new TRPCError({ code: "CONFLICT", message: error.message, cause: error });
  }
  if (isStripeError(error)) {
    const failure = describeStripeFailure(error);
    logger.error({ tenantId, stripe: failure.detail, stripeMessage: failure.stripeMessage }, "Stripe refused a plan checkout");
    return new TRPCError({ code: failure.kind === "setup" ? "PRECONDITION_FAILED" : "INTERNAL_SERVER_ERROR", message: failure.ownerMessage, cause: error });
  }
  return error;
}

/**
 * WHEN THE FIRST CHARGE IS (unix seconds), or null to charge now:
 *   - a project with CHECKOUT_TRIAL_DAYS (a Stripe trial for people who never
 *     had a plan): the end of that many days from today (UTC), stable all
 *     day so a retry reuses the same attempt;
 *   - otherwise the app's own free trial carried to Stripe (K3), when the
 *     plan check says this __TENANT_LABEL_LOWER__ is on it with more than 48 hours left.
 */
async function trialEndFor(client: NonNullable<typeof stripe>, tenantId: string, customerId: string, amountMinor: bigint): Promise<number | null> {
  if (CHECKOUT_TRIAL_DAYS > 0) {
    if (amountMinor <= 0n) return null;
    // Free months or a simulated plan before: not a first plan.
    const [before] = await db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(and(eq(subscriptions.tenantId, tenantId), isNull(subscriptions.stripeSubscriptionId)))
      .limit(1);
    if (before !== undefined || (await hadPlanAtStripe(client, { customerId, tenantId }))) return null;
    const end = new Date();
    end.setUTCDate(end.getUTCDate() + CHECKOUT_TRIAL_DAYS);
    end.setUTCHours(23, 59, 59, 0);
    return Math.floor(end.getTime() / 1000);
  }
  const standing = await planStandingOf(tenantId);
  return standing?.state === "trial" ? checkoutTrialEnd(standing.until) : null;
}

interface CheckoutWho {
  readonly tenantId: string;
  readonly userId: string;
  readonly customerId: string;
}

/** Month or year, on our own page. */
async function startSubscriptionFor(
  client: NonNullable<typeof stripe>,
  who: CheckoutWho,
  input: { readonly tierKey: string; readonly interval: "month" | "year"; readonly currency: string },
): Promise<PlanCheckoutStart> {
  const multiLine = plans.lines.length > 1;
  // Your own tables first (a plan paid and mirrored): refused before Stripe is
  // asked. An attempt still waiting (incomplete, or a trial waiting for its
  // card) is Stripe's to decide: it is reused or replaced there.
  const live = await liveStripeSubscription(db, who.tenantId);
  if (live && live.status !== "incomplete" && live.status !== "trialing") throw alreadyPaysRefusal(live.status, multiLine);

  const { tier, row, priceMinor } = planRowOrThrow(input, { handSoldOk: await hasOwnPrice(who.tenantId, input) });
  const published = await publishedPlanPrice(client, tier, row, priceMinor);
  const charged = await chargedPrice(client, who.tenantId, tier, row, published, priceMinor);
  const trialEnd = await trialEndFor(client, who.tenantId, who.customerId, charged.amountMinor);

  const step = await startPlanSubscription(client, {
    customerId: who.customerId,
    tenantId: who.tenantId,
    priceId: charged.priceId,
    metadata: {
      // THE TIER KEY, read back by `resolvePlanForSubscription` on every event.
      [PLAN_METADATA_KEY]: tier.key,
      planRowKey: row.key,
      planLine: tier.line,
      userId: who.userId,
    },
    trialEnd,
    automaticTax: env.CHECKOUT_AUTOMATIC_TAX === "true",
    paymentMethodTypes: planPaymentMethods(),
  });
  logger.info({ tenantId: who.tenantId, planKey: row.key, kind: step.kind, reused: step.reused, custom: charged.custom }, "plan checkout started on our own page");
  // Nothing to collect (a price of 0): it is live now; written at once.
  if (step.kind === "nothing_due" && step.subscriptionId !== null) {
    await syncPlanSubscription(client, step.subscriptionId, `checkout:${who.userId}`);
  }
  return wireStep(step, formatMinor(charged.amountMinor, row.currency));
}

/** Once: a plan bought outright, on a real invoice, on our own page. */
async function startLifetimeFor(
  client: NonNullable<typeof stripe>,
  who: CheckoutWho,
  input: { readonly tierKey: string; readonly currency: string },
): Promise<PlanCheckoutStart> {
  const tier = plans.tier(input.tierKey);
  if (tier === undefined || !tier.isActive) {
    throw new TRPCError({ code: "NOT_FOUND", message: `There is no plan called "${input.tierKey}".` });
  }
  const ownOnce = await customPriceFor(db, { tenantId: who.tenantId, tierKey: tier.key, interval: "once", currency: input.currency });
  const notSold = notOnSaleReason(tier);
  if (notSold !== null && ownOnce === null) throw new TRPCError({ code: "PRECONDITION_FAILED", message: notSold });
  const listMinor = priceFor(tier, "once", input.currency);
  const row = plans.rows.find((candidate) => candidate.key === planRowKey(tier.key, "once", input.currency));
  if (listMinor === undefined || row === undefined) {
    throw new TRPCError({ code: "NOT_FOUND", message: `${tier.name} can't be bought outright in ${input.currency.toUpperCase()}.` });
  }
  const paying = await liveStripeSubscription(db, who.tenantId);
  if (paying && paying.status !== "incomplete") {
    throw new TRPCError({
      code: "CONFLICT",
      message: "This __TENANT_LABEL_LOWER__ pays monthly or yearly now. Cancel that plan first, and once it has ended, buy it outright, so it's never paid for twice.",
    });
  }
  const published = await publishedPlanPrice(client, tier, row, listMinor);
  const charged = await chargedPrice(client, who.tenantId, tier, row, published, listMinor);
  const recorded = (await lifetimePurchases(db, who.tenantId))
    .map((purchase) => purchase.stripeInvoiceId)
    .filter((id): id is string => id !== null);
  const step = await startLifetimeInvoice(client, {
    customerId: who.customerId,
    tenantId: who.tenantId,
    priceId: charged.priceId,
    amountMinor: charged.amountMinor,
    currency: row.currency,
    planKey: row.key,
    tierKey: tier.key,
    userId: who.userId,
    description: `${tier.name}, paid once. It never renews.`,
    recordedInvoiceIds: recorded,
    automaticTax: env.CHECKOUT_AUTOMATIC_TAX === "true",
    paymentMethodTypes: planPaymentMethods(),
  });
  logger.info({ tenantId: who.tenantId, planKey: row.key, kind: step.kind, reused: step.reused, custom: charged.custom }, "lifetime checkout started on our own page");
  if (step.kind === "nothing_due" && step.invoiceId !== null) {
    // A price of 0: Stripe marked the invoice paid when it was finalized.
    await recordLifetimeFrom(client, { invoice: await client.stripe.invoices.retrieve(step.invoiceId, { expand: ["payments"] }) }, new Date());
  }
  return wireStep(step, formatMinor(charged.amountMinor, row.currency));
}

/**
 * How a plan may be paid (create-app 0.48.1): `planPaymentMethods` in
 * src/server/billing-options.ts, card only by default. Read through a cast so
 * a billing-options.ts edited before 0.48.1 (kept by `upgrade`) still builds.
 */
function planPaymentMethods(): readonly string[] {
  const chosen = (billingOptions as { readonly planPaymentMethods?: readonly string[] }).planPaymentMethods;
  return chosen && chosen.length > 0 ? chosen : DEFAULT_PLAN_PAYMENT_METHOD_TYPES;
}

/**
 * WHO A __TENANT_LABEL_LOWER__'S STRIPE CUSTOMER BILLS TO (create-app 0.48.1): its name, and
 * its billing email: the contact email it set in its settings, else its
 * owner's sign-in email (else the person checking out). A person's own
 * account: their email and no company name. The staging test found customers
 * with "Email not provided", so Stripe sent no receipts or invoices.
 */
async function billingContactOf(
  tenantId: string,
  person: { readonly email?: string | null } | null,
  ownWorkspace: boolean,
): Promise<{ readonly email: string | null; readonly name: string | null }> {
  if (ownWorkspace) return { email: person?.email ?? null, name: null };
  const profile = await tenancy.companyProfile(tenantId);
  return {
    email: profile?.replyTo ?? person?.email ?? null,
    name: profile?.name ?? (await companyNameOf(tenantId)),
  };
}

/**
 * The return page's answer when Stripe has the payment but writing it here
 * failed (create-app 0.48.1): Stripe's own status decides, never "couldn't be
 * found". The webhook writes it a moment later.
 */
function afterWriteFailed(purpose: string | null, status: string): CheckoutOutcome {
  const forWhat = purpose === PLAN_PAYMENT_PURPOSES.card ? "card" : purpose === PLAN_PAYMENT_PURPOSES.lifetime ? "lifetime" : "plan";
  if (status === "succeeded" && forWhat === "lifetime") {
    return {
      for: "lifetime",
      state: "done",
      title: "Your payment went through",
      body: "You paid once; it never renews. Your billing page shows it within a minute, and your receipt is in your email.",
    };
  }
  if (status === "succeeded") {
    return {
      for: forWhat,
      state: "done",
      title: forWhat === "card" ? "Your card is saved" : "Your payment went through",
      body: "Your billing page shows it within a minute, and your receipt is in your email.",
    };
  }
  return { for: forWhat, state: "processing", title: "Almost done", body: "Stripe has your payment details. Your billing page shows the result within a minute." };
}

/** The Payment Element's next step, with the amount in words. */
function wireStep(step: PlanPaymentStep, amount: string): PlanCheckoutStart {
  if (step.kind === "setup") {
    return { kind: "setup", clientSecret: step.clientSecret, firstChargeOn: step.firstChargeAt.toISOString(), amount, reused: step.reused };
  }
  if (step.kind === "payment") {
    // What Stripe says is due (tax included, when Stripe Tax is on).
    return { kind: "payment", clientSecret: step.clientSecret, amount: formatMinor(step.amountDueMinor, step.currency), reused: step.reused };
  }
  return { kind: "nothing_due", reused: step.reused };
}

/** The plan a subscription is on, in words, from its own stamp. */
function planNameOf(metadata: Readonly<Record<string, string>> | null | undefined): string {
  const rowKey = metadata?.["planRowKey"] ?? "";
  const tier = plans.tierForRow(rowKey) ?? plans.tier(metadata?.[PLAN_METADATA_KEY] ?? "");
  return tier?.name ?? "your plan";
}

function dayWords(at: Date): string {
  return at.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/**
 * A SetupIntent came back: a trial's card, or a new card. A trial's card
 * starts the plan only now (create-app 0.48.2): `saveCardFrom` makes its
 * subscription (`planSubscriptionId`), or finds there already is a plan.
 */
async function finishSetup(
  client: NonNullable<typeof stripe>,
  intent: Stripe.SetupIntent,
  purpose: string | null,
  observedBy: string,
): Promise<CheckoutOutcome> {
  const forWhat = purpose === PLAN_PAYMENT_PURPOSES.trialCard ? ("plan" as const) : ("card" as const);
  if (intent.status === "succeeded") {
    const applied = await saveCardFrom(client, intent, observedBy);
    if (forWhat === "plan") {
      if (applied?.alreadyPaying) {
        return {
          for: "plan",
          state: "done",
          title: "Your card is saved",
          body: "This __TENANT_LABEL_LOWER__ already has a plan, so no second one was started. Renewals are charged to this card from now on.",
        };
      }
      // The plan's subscription: the one this card just started, or (a trial
      // checkout opened before 0.48.2) the one its SetupIntent was made for.
      const subscriptionId = intent.metadata?.["subscriptionId"] || applied?.planSubscriptionId || "";
      const subscription = subscriptionId ? await client.stripe.subscriptions.retrieve(subscriptionId) : null;
      if (subscription !== null) {
        await mirrorStripeSubscription(subscriptionSnapshot(subscription), { observedAt: new Date(), observedBy });
      }
      if (subscription?.status === "active" || subscription?.status === "incomplete") {
        // The free trial ran out while the page was open: the plan started with no trial, charged to this card now.
        const paid = subscription.status === "active";
        return {
          for: "plan",
          state: paid ? "done" : "failed",
          title: paid ? `You're on ${planNameOf(subscription.metadata)}` : "Your card is saved, but the first payment didn't go through",
          body: paid
            ? "Your free trial had ended, so the first payment was charged to this card today. Your receipt is on the billing page and in your email."
            : "Your free trial had ended, so the first payment was tried on this card and didn't go through. Choose the plan again to pay with another card.",
        };
      }
      const firstCharge = subscription?.trial_end ? dayWords(new Date(subscription.trial_end * 1000)) : null;
      return {
        for: "plan",
        state: "done",
        title: `You're on ${planNameOf(subscription?.metadata)}`,
        body:
          `Your card is saved and nothing was charged today.` +
          (firstCharge ? ` The first charge is on ${firstCharge}, when your free trial ends.` : "") +
          " You can cancel before then and pay nothing.",
      };
    }
    const declined = applied?.invoicesDeclined ?? [];
    return {
      for: "card",
      state: declined.length > 0 ? "failed" : "done",
      title: declined.length > 0 ? "Your card is saved, but the payment that failed was declined again" : "Your card is saved",
      body:
        declined.length > 0
          ? `${declined[0]} Try another card; your plan keeps running while the payment is retried.`
          : (applied?.invoicesPaid ?? 0) > 0
            ? "The payment that didn't go through has now been paid with it, and your plan is back in good standing. Renewals are charged to this card from now on."
            : "Renewals are charged to this card from now on. Nothing was charged today.",
    };
  }
  return intentStateOutcome(forWhat, intent.status, intent.last_setup_error?.message ?? null, true);
}

/**
 * A PaymentIntent came back: a plan's first invoice, or a plan bought
 * outright. `intent.metadata` is its stamp: its own, or (create-app 0.48.1)
 * its invoice's, with `lifetimeInvoiceId`, so a purchase is recorded with
 * both the PaymentIntent (what a refund names) and the invoice.
 */
async function finishPayment(
  client: NonNullable<typeof stripe>,
  intent: Stripe.PaymentIntent,
  purpose: string | null,
  observedBy: string,
): Promise<CheckoutOutcome> {
  const forWhat = purpose === PLAN_PAYMENT_PURPOSES.lifetime ? ("lifetime" as const) : ("plan" as const);
  if (intent.status === "succeeded") {
    const paid = formatMinor(BigInt(intent.amount_received ?? intent.amount), intent.currency);
    if (forWhat === "lifetime") {
      const { bought } = await recordLifetimeFrom(client, { intent }, new Date());
      return {
        for: "lifetime",
        state: "done",
        title: "It's yours for good",
        body: `You paid ${paid}, once${bought ? ` for ${plans.tier(bought.tierKey)?.name ?? "your plan"}` : ""}. It never renews. Your receipt is on the billing page and in your email.`,
      };
    }
    const subscriptionId = intent.metadata?.["subscriptionId"] ?? "";
    let name = "your plan";
    if (subscriptionId) {
      const subscription = await client.stripe.subscriptions.retrieve(subscriptionId);
      await mirrorStripeSubscription(subscriptionSnapshot(subscription), { observedAt: new Date(), observedBy });
      name = planNameOf(subscription.metadata);
    }
    return { for: "plan", state: "done", title: `You're on ${name}`, body: `You paid ${paid}. Your receipt is on the billing page and in your email.` };
  }
  return intentStateOutcome(forWhat, intent.status, intent.last_payment_error?.message ?? null, false);
}

/** Any state but success, in words. */
function intentStateOutcome(forWhat: CheckoutOutcome["for"], status: string, stripeMessage: string | null, setup: boolean): CheckoutOutcome {
  if (status === "processing") {
    return {
      for: forWhat,
      state: "processing",
      title: setup ? "Your bank is confirming the card" : "Your payment is processing",
      body: "Bank payments can take a few days to clear. Your billing page shows the result as soon as Stripe has it; there's nothing more to do.",
    };
  }
  if (status === "requires_action" || status === "requires_confirmation") {
    return {
      for: forWhat,
      state: "action",
      title: "One more step is needed",
      body: "Your bank asked you to confirm, and that didn't finish. Try again and complete the step your bank shows. Nothing has been charged.",
    };
  }
  return {
    for: forWhat,
    state: "failed",
    title: setup ? "Your card wasn't saved" : "Your payment didn't go through",
    body: `${stripeMessage ? `${stripeMessage} ` : ""}Nothing has been charged. Try again, or use another card.`,
  };
}
