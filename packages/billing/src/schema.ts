import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { amountMinor, createdAt, idColumn, updatedAt } from "@adminigloo/db";
import { FIRM_WIDE } from "@adminigloo/permissions";
import type { EntitlementSource } from "./entitlements.js";
import { DEFAULT_PLAN_LINE, type PlanInterval } from "./plans.js";
import type { SubscriptionStatus } from "./status.js";

/**
 * The unions above are imported as TYPES, and the dependency runs one way:
 * schema -> pure modules, never the reverse. A value import in the other
 * direction would put drizzle-orm/pg-core on the root entry's import graph,
 * which is the thing index.ts exists to prevent.
 *
 * `text` with `$type<...>()` rather than `pgEnum`, matching @adminigloo/tenancy:
 * a value added to a Postgres enum can never be removed, so a name chosen badly
 * today is permanent, and the union gives the compile-time check without the
 * one-way door.
 *
 * `PlanInterval` MOVED to plans.ts and is re-exported from here unchanged, so
 * "@adminigloo/billing/schema" still offers it. It was the one union declared in
 * this file rather than imported into it, and the plan record is now what
 * decides which cadences a tier can be sold on — leaving the declaration here
 * would have made the pure module import from the schema, the one direction this
 * package does not allow.
 */
export type { PlanInterval } from "./plans.js";

/**
 * The plan catalog. THIS is what a plan means.
 *
 * Stripe is the payment engine, not the product database. Reading names and
 * prices back out of Stripe at render time makes the pricing page a network
 * call that can fail, ties the copy on it to whatever someone last typed into a
 * dashboard, and leaves test mode and live mode describing different products
 * with no diff between them. Here the row is authoritative and
 * `stripe_product_id` / `stripe_price_id` are a CACHE, written when an admin
 * saves the plan. When the cache is wrong, checkout fails loudly at session
 * creation instead of the catalog quietly rendering someone else's prices.
 */
export const plans = pgTable(
  "plans",
  {
    id: idColumn(),
    /**
     * Which tenant may see this plan. `FIRM_WIDE` (`'*'`) means catalog-wide.
     *
     * ONE SPELLING, NOT TWO. This column used to be nullable with the sentinel
     * accepted alongside NULL, and two spellings for one idea is a trap: a
     * query filtering `tenant_id is null` alone hides every legacy-imported
     * catalog-wide plan, and the missing plans look like a pricing decision
     * rather than a bug. NOT NULL DEFAULT '*' leaves nothing to get wrong —
     * the pricing page is `tenant_id in ($tenant, FIRM_WIDE)`, always.
     *
     * The constant is imported from @adminigloo/permissions, which already
     * made this call for `role_template`. A second constant spelling the same
     * `'*'` is a second thing to change when the sentinel ever moves, and the
     * two halves of the schema would then disagree about what firm-wide means.
     */
    tenantId: text("tenant_id").notNull().default(FIRM_WIDE),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    interval: text("interval").$type<PlanInterval>().notNull(),
    /**
     * Whole-period price in minor units. A free plan is 0, never NULL — NULL
     * would propagate through every price computation and render a free plan as
     * "no price" instead of "Free".
     */
    priceMinor: amountMinor("price_minor"),
    /**
     * Per plan, not per tenant. A price without its currency is meaningless,
     * and a tenant-level currency silently misbills by the exchange rate the
     * first time a USD plan and a EUR plan sit in the same catalog.
     */
    currency: text("currency").notNull().default("usd"),
    stripeProductId: text("stripe_product_id"),
    stripePriceId: text("stripe_price_id"),
    /** Plans are retired, never deleted — subscriptions reference them. */
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /**
     * The key is the join between this catalog and everything outside the
     * database: Stripe metadata, `entitlements.source_ref`, feature checks in
     * app code. It has to resolve to exactly one row.
     *
     * Deliberately NOT scoped to the tenant. A tenant-specific plan must still
     * pick a globally unique key, because a webhook carrying `plan=pro` arrives
     * with no tenant to disambiguate it — and picking the wrong `pro` grants
     * one customer's entitlements to another.
     *
     * Indexing the key alone is also what makes two catalog-wide plans named
     * `pro` impossible: a `(tenant_id, key)` index over a NULLABLE tenant_id
     * would accept both, because Postgres treats NULLs as distinct.
     */
    uniqueIndex("plans_key_idx").on(t.key),
    /** The pricing page: this tenant's plans plus the catalog-wide ones. */
    index("plans_tenant_sort_idx").on(t.tenantId, t.sortOrder),
  ],
);

/**
 * What a tenant is currently paying for.
 *
 * At most one LIVE row per tenant and product line, enforced by the partial unique index below
 * rather than by a check in the code that creates them — the check that matters
 * runs during a double-clicked checkout, from two instances, in the same
 * millisecond.
 */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: idColumn(),
    tenantId: text("tenant_id").notNull(),
    /**
     * `restrict`, not `cascade`: deleting a plan somebody is subscribed to
     * would take the subscription row with it and leave the tenant still paying
     * Stripe for a subscription this database has no record of. Retire plans
     * with `is_active = false` instead.
     *
     * notNull, because a subscription whose plan is NULL claims the tenant pays
     * for nothing: `status` still reads `active`, entitlements resolve empty,
     * and a paying customer gets the free tier. The webhook must resolve the
     * Stripe price to a local plan before writing the row, or fail loudly.
     */
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "restrict" }),
    /**
     * THE PRODUCT LINE this row is about (billing 0.5). A row is one line of
     * what a tenant pays: Weather Pro and Sports Basic on one Stripe
     * subscription are TWO rows sharing `stripe_subscription_id`, each with
     * its own item, status watermark and period. Written by the mirror from
     * the tier (`plans.tier(key).line`), never taken from a caller.
     *
     * Defaults to the implicit line, so every row written before lines
     * existed already names the line a one-line catalog resolves to.
     */
    line: text("line").notNull().default(DEFAULT_PLAN_LINE),
    stripeSubscriptionId: text("stripe_subscription_id"),
    /**
     * The Stripe subscription ITEM that bills this line (`si_…`), so a plan
     * change swaps exactly that item and a line's cancellation removes exactly
     * that item. NULL on a row with no Stripe object, and on a row mirrored
     * before 0.5 (the next event fills it in).
     */
    stripeItemId: text("stripe_item_id"),
    /**
     * WHAT THIS LINE IS ACTUALLY CHARGED each period (billing 0.6), in minor
     * units of the plan row's currency: Stripe's own price for the item, times
     * its quantity, written by the mirror. Not the plan row's `price_minor` —
     * that is what the record sells the tier at TODAY, and a repricing changes
     * it for new subscribers only: everyone already on the old Price keeps
     * paying it, which is what MRR has to count (review).
     *
     * NULL on a row with no Stripe object (free months, simulated) — nobody is
     * charged — and on a row mirrored before 0.6, until its next event.
     */
    priceMinor: bigint("price_minor", { mode: "bigint" }),
    stripeCustomerId: text("stripe_customer_id"),
    /**
     * A PLAN BOUGHT OUTRIGHT (billing 0.7): the PaymentIntent that paid it
     * (`pi_…`) and the Stripe invoice that is its receipt (`in_…`). A refund
     * ends the plan only when the refunded PaymentIntent is THIS one, and a
     * late or repeated "paid" event for an invoice already recorded writes
     * nothing. NULL on every other row.
     */
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    stripeInvoiceId: text("stripe_invoice_id"),
    /**
     * Written only by `mapStripeSubscriptionStatus`, never copied out of a
     * webhook payload — see status.ts for what an unmapped status does to the
     * live-set predicate below.
     */
    status: text("status").$type<SubscriptionStatus>().notNull(),
    /**
     * Nullable: a `once` purchase has no period at all, and Stripe omits both
     * on a subscription that has not completed its first payment. Proration
     * treats a missing period as "nothing to prorate" rather than guessing.
     */
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    /**
     * Distinct from `canceled_at` on purpose. "Will cancel when the period ends"
     * and "is cancelled" are different states, and collapsing them into one
     * status is how a customer who scheduled a cancellation gets locked out
     * immediately, mid-period, having already paid for the rest of it.
     */
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    /**
     * THE WATERMARK. When the state in the columns above was observed at
     * Stripe — `event.created`, not the instant the row was written.
     *
     * Without it the mirror has nowhere to record which observation it has
     * already applied, and "which of these two events is newer" becomes
     * "which arrived second" — which is the one answer that is definitely
     * wrong. Stripe delivers out of order and redelivers for three days, so a
     * `customer.subscription.updated` from ten seconds ago routinely lands
     * after the one that superseded it. `decideSubscriptionWrite` compares
     * against this column and makes the stale delivery a no-op.
     *
     * `updated_at` cannot serve: it is stamped by OUR clock when the row is
     * written, so a redelivery of an ancient event looks like the newest thing
     * that ever happened to the subscription.
     *
     * Nullable, because a row an admin comped by hand was never observed at
     * Stripe at all — and a NULL watermark reads as "nothing applied yet",
     * which is exactly right: the first real observation wins.
     */
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    /**
     * The delivery that carried it, so an operator staring at a wrong row can
     * find it in `stripe_events` and read the payload. Not a foreign key: the
     * ledger is prunable and a subscription outlives it.
     */
    lastEventId: text("last_event_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /**
     * One row per Stripe subscription AND LINE (billing 0.5: lines stack as
     * items of one subscription, one row each). Nullable because a comped subscription
     * an admin granted has no Stripe object, and Postgres treats NULLs as
     * distinct in a unique index — so those rows do not collide with each
     * other, which is exactly the behaviour wanted.
     */
    uniqueIndex("subscriptions_stripe_subscription_line_idx").on(t.stripeSubscriptionId, t.line),
    /**
     * AT MOST ONE LIVE SUBSCRIPTION PER TENANT, PER PRODUCT LINE (billing 0.5:
     * Weather and Sports may both be live; two Weathers may not). A one-line
     * catalog has one line, so this is "one per tenant" exactly as before.
     *
     * Raw SQL because Drizzle has no builder for a partial index over an IN
     * list, and both alternatives are worse: `status <> 'canceled'` would
     * silently enrol any status added to the union later, and four OR'd
     * equality tests are the same list with more places to mistype it.
     *
     * The list is everything except `canceled`, INCLUDING `incomplete`. A
     * checkout that has not collected its first payment still has to block a
     * second one, or a double-clicked upgrade creates two Stripe subscriptions
     * for one tenant, bills the customer twice, and leaves two webhook streams
     * racing to set the status. `canceled` is excluded so a tenant can
     * resubscribe, and so the history survives.
     *
     * Keep in step with `LIVE_SUBSCRIPTION_STATUSES` in status.ts: the query
     * that loads "the current subscription" must select the same set the
     * database protects, or the invariant is enforced on one list and read
     * through another.
     */
    uniqueIndex("subscriptions_tenant_line_live_idx")
      .on(t.tenantId, t.line)
      .where(sql`${t.status} in ('trialing', 'active', 'past_due', 'unpaid', 'incomplete')`),
    /**
     * Billing history reads every row for a tenant, cancelled ones included,
     * which the partial index above cannot serve.
     */
    index("subscriptions_tenant_idx").on(t.tenantId, t.createdAt),
  ],
);

/**
 * What a tenant is allowed to do, one row per source of the allowance.
 *
 * Rows rather than one computed number per feature, because the sources are
 * additive and outlive each other: a plan grants 5 seats, an add-on grants 3
 * more, support grants 2 for a month. Collapsed into a single integer, "why do
 * I have 10 seats" is unanswerable and removing the add-on becomes a
 * subtraction that has to guess which part it owned.
 *
 * `used_value` lives on the row beside its limit, which is what makes an
 * upgrade an UPDATE rather than a delete-and-insert — see `planGrantDiff`.
 */
export const entitlements = pgTable(
  "entitlements",
  {
    id: idColumn(),
    tenantId: text("tenant_id").notNull(),
    feature: text("feature").notNull(),
    /**
     * NULL is unlimited — not unknown, and not zero. A limit of 0 is a real
     * thing (a feature explicitly withheld while the row stays for the audit
     * trail), so the two cannot share a spelling.
     */
    limitValue: integer("limit_value"),
    usedValue: integer("used_value").notNull().default(0),
    source: text("source").$type<EntitlementSource>().notNull(),
    /** Which plan, add-on or grant produced the row. `plans.key` for a plan. */
    sourceRef: text("source_ref"),
    /** NULL never expires. A time-boxed support grant sets it. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /**
     * One row per (tenant, feature, source, ref). This is what makes applying a
     * plan's grants idempotent: the writer upserts on this index, so a webhook
     * redelivered three times leaves one row with its `used_value` intact.
     *
     * `source_ref` is wrapped in COALESCE because it is nullable and Postgres
     * treats NULLs as DISTINCT in a unique index. Indexing the bare column
     * would exempt exactly the rows that have no ref — a hand-made admin grant,
     * typically — so re-running the same admin action inserts a second row and
     * doubles the limit, silently, because both rows sum. The empty string is
     * safe as the sentinel: a real ref is a plan key or a Stripe id and is
     * never empty, which `grantsForPlan` enforces on the way in. (Drizzle's
     * `nullsNotDistinct()` would say this more directly, but it exists on
     * `unique()` table constraints, not on `uniqueIndex()`.)
     */
    uniqueIndex("entitlements_tenant_feature_source_ref_idx").on(
      t.tenantId,
      t.feature,
      t.source,
      sql`coalesce(${t.sourceRef}, '')`,
    ),
    /**
     * The read path. `resolveEntitlements` takes every row for a tenant in one
     * query and resolves all features at once, precisely so a page with twelve
     * gated components does not issue twelve round trips.
     */
    index("entitlements_tenant_idx").on(t.tenantId),
  ],
);

/**
 * A PRICE FOR ONE COMPANY (billing 0.7): what staff agreed to charge one
 * tenant for a tier on one cadence, instead of the list price.
 *
 * A row per agreement rather than a column on `subscriptions`, because the
 * agreement outlives any one subscription: a company priced at $39 before it
 * ever checks out still pays $39 when it does, and the history ("who set this
 * price, when, and why") is what a support call about an invoice starts from.
 *
 * Billed at Stripe as that company's OWN Price on the tier's Product
 * (`ensureCompanyPrice` in @adminigloo/stripe), never as a coupon: the invoice
 * then reads "Green Acres, monthly: $39.00", and repricing the public plan never
 * touches the company. `stripe_price_id` caches that Price, as `plans` caches
 * its own.
 *
 * ENDED, NEVER DELETED: clearing a custom price stamps `ended_at`, so the
 * history stays readable. At most one live row per (tenant, tier, cadence,
 * currency), enforced by the partial unique index below.
 */
export const companyPrices = pgTable(
  "company_prices",
  {
    id: idColumn(),
    tenantId: text("tenant_id").notNull(),
    /** The tier from the plan record (`pro`), never a plan row key. */
    tierKey: text("tier_key").notNull(),
    /**
     * `month`, `year`, or `once`: what the company pays to buy the plan
     * outright instead of the tier's one-time list price.
     */
    interval: text("interval").$type<"month" | "year" | "once">().notNull(),
    currency: text("currency").notNull().default("usd"),
    /** What the company pays each period, in minor units. */
    priceMinor: amountMinor("price_minor"),
    /** The company's own Stripe Price, once one has been made. */
    stripePriceId: text("stripe_price_id"),
    /** Why: "first dealer", "agreed on the phone". Shown to staff only. */
    note: text("note"),
    /** Who set it (our users.id), when a person did. */
    createdBy: text("created_by"),
    createdAt: createdAt(),
    /** When it stopped applying. NULL: it applies now. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("company_prices_live_idx")
      .on(t.tenantId, t.tierKey, t.interval, t.currency)
      .where(sql`${t.endedAt} is null`),
    index("company_prices_tenant_idx").on(t.tenantId, t.createdAt),
  ],
);

/**
 * ONE COMPANY'S BILLING TERMS (billing 0.7): what staff changed about how the
 * plan check treats it. Today one thing: when its free trial ends, which wins
 * over "created + BILLING_TRIAL_DAYS" — an extended trial, or (on a test
 * deployment) a trial ended yesterday to see what a closed company sees.
 *
 * One row per tenant, upserted; the audit log keeps the history.
 */
export const companyBillingTerms = pgTable("company_billing_terms", {
  tenantId: text("tenant_id").primaryKey(),
  /** When the free trial ends. NULL: the usual trial applies. */
  trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
  note: text("note"),
  /** Who changed it last (our users.id). */
  updatedBy: text("updated_by"),
  updatedAt: updatedAt(),
});

export const billingSchema = { plans, subscriptions, entitlements, companyPrices, companyBillingTerms };
