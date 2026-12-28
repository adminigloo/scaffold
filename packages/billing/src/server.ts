import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { resolveEntitlements, type EntitlementRow, type ResolvedEntitlement } from "./entitlements.js";
import { DEFAULT_PLAN_LINE, freeGrantRows, reconcilePlans, type PlanCatalog, type PlanInterval, type PlanReconciliation } from "./plans.js";
import { companyBillingTerms, companyPrices, entitlements, plans, subscriptions } from "./schema.js";
import { combineStandings, planStanding, type PlanStanding } from "./standing.js";
import type { SubscriptionStatus } from "./status.js";

/**
 * The database half of billing 0.3: one company's standing and what its plan
 * allows, read in two queries so a checkpoint can answer "open?" and a feature
 * can answer "how many?" from the same read.
 *
 * Billing 0.5 reads it PER PRODUCT LINE: a tenant can hold Weather Pro and
 * Sports Basic at once, each with its own standing (one can lapse while the
 * other renews), and `standing` is the best of them.
 *
 * Kept off the root entry on purpose: the root is pure (no database), which is
 * what lets a browser bundle import the plan record and the standing words.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BillingDb = PgDatabase<any, any, any>;

/** The part of the plan record the reads below need: which tier is on which line. */
export type PlanLinesOf = Pick<PlanCatalog, "lines">;

export interface LoadPlanStandingInput {
  readonly tenantId: string;
  readonly now?: Date;
  /** When the company's free trial started (its creation, or the day plans were first enforced), or null for none. */
  readonly trialStartedAt: Date | null;
  readonly trialDays: number;
  /**
   * When staff set this company's trial to end (billing 0.7,
   * `companyTrialEnd`): wins over `trialStartedAt + trialDays`. Omitted or
   * null: the usual trial.
   */
  readonly trialEndsAt?: Date | null;
  /**
   * The plan record (billing 0.5), so the standing is worked out per product
   * line. Omitted: one line, read exactly as before lines existed.
   */
  readonly plans?: PlanLinesOf;
}

/** One product line's newest subscription row, as the screens and the gate need it. */
export interface LineSubscription {
  readonly status: SubscriptionStatus;
  readonly cancelAtPeriodEnd: boolean;
  readonly currentPeriodEnd: Date | null;
  readonly trialEndsAt: Date | null;
  readonly tierKey: string | null;
  readonly stripeSubscriptionId: string | null;
  readonly stripeItemId: string | null;
  /** The plan row's cadence (billing 0.7): `once` for a plan bought outright. */
  readonly interval?: PlanInterval | null;
}

/** Where a tenant stands on one product line. */
export interface LinePlan {
  readonly line: string;
  readonly standing: PlanStanding;
  /** The line's newest subscription row (what the standing was worked out from), or null when it never had one. */
  readonly subscription: LineSubscription | null;
}

export interface CompanyPlan {
  /** The best of the lines' standings (the only line's, in a one-line catalog). */
  readonly standing: PlanStanding;
  /** Every live entitlement the company holds (plan, add-ons, grants, overrides), one answer per feature. */
  readonly entitlements: ReadonlyMap<string, ResolvedEntitlement>;
  /** Billing 0.5: each product line's own standing, keyed by line, in the record's order. */
  readonly lines: ReadonlyMap<string, LinePlan>;
}

/** A plan row key is `<tier>:<interval>:<currency>`; the tier is what standing names. */
function tierOf(planKey: string | null | undefined): string | null {
  if (!planKey) return null;
  const tier = planKey.split(":")[0];
  return tier && tier.length > 0 ? tier : null;
}

/**
 * Which line a stored row is on: the line its TIER is declared in, when the
 * record says, else the line the row was written with. The tier wins because
 * a project that moves its tiers into named lines has rows written under the
 * implicit line; reading them by their tier puts them on the right card
 * before the next Stripe event re-labels them.
 */
export function lineOfStoredRow(catalog: PlanLinesOf | undefined, planKey: string | null | undefined, storedLine: string): string {
  const tierKey = tierOf(planKey);
  if (catalog !== undefined && tierKey !== null) {
    for (const line of catalog.lines) if (line.tiers.some((tier) => tier.key === tierKey)) return line.key;
  }
  return storedLine;
}

interface HistoryRow {
  readonly status: SubscriptionStatus;
  readonly cancelAtPeriodEnd: boolean;
  readonly currentPeriodEnd: Date | null;
  readonly stripeSubscriptionId: string | null;
  readonly planKey: string | null;
  readonly interval: string | null;
  readonly line: string;
}

/**
 * FREE MONTHS (or a simulated plan) STILL RUNNING UNDER A NEWER ROW THAT
 * ENDED (billing 0.7.1): a plan bought and refunded, or cancelled, while
 * staff-given months were still running must not close the company. An older
 * row with no Stripe subscription, not bought outright, live, and with its
 * period end still ahead, serves until that end. Null when there is none.
 */
function compStillRunning(
  history: readonly HistoryRow[],
  onLine: ((row: HistoryRow) => boolean) | null,
  latest: HistoryRow | undefined,
  now: Date,
): PlanStanding | null {
  for (const row of history) {
    if (row === latest || (onLine !== null && !onLine(row))) continue;
    if (row.stripeSubscriptionId !== null || row.interval === "once") continue;
    if (row.status !== "active" && row.status !== "trialing") continue;
    if (row.currentPeriodEnd === null || row.currentPeriodEnd.getTime() <= now.getTime()) continue;
    return planStanding({
      subscription: { status: row.status, cancelAtPeriodEnd: row.cancelAtPeriodEnd, currentPeriodEnd: row.currentPeriodEnd, tierKey: tierOf(row.planKey) },
      planRowExpiries: [row.currentPeriodEnd],
      trialStartedAt: null,
      trialDays: 0,
      now,
    });
  }
  return null;
}

export async function loadCompanyPlan(db: BillingDb, input: LoadPlanStandingInput): Promise<CompanyPlan> {
  const now = input.now ?? new Date();
  const history = await db
    .select({
      status: subscriptions.status,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      trialEndsAt: subscriptions.trialEndsAt,
      line: subscriptions.line,
      stripeSubscriptionId: subscriptions.stripeSubscriptionId,
      stripeItemId: subscriptions.stripeItemId,
      planKey: plans.key,
      interval: plans.interval,
    })
    .from(subscriptions)
    .leftJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.tenantId, input.tenantId))
    // Newest first; the id is a uuidv7, so two rows made in the same instant still order.
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
    .limit(200);

  const rows = await db
    .select({
      feature: entitlements.feature,
      limitValue: entitlements.limitValue,
      usedValue: entitlements.usedValue,
      source: entitlements.source,
      sourceRef: entitlements.sourceRef,
      expiresAt: entitlements.expiresAt,
    })
    .from(entitlements)
    .where(eq(entitlements.tenantId, input.tenantId));

  const catalog = input.plans;
  const lineKeys = catalog && catalog.lines.length > 0 ? catalog.lines.map((line) => line.key) : [DEFAULT_PLAN_LINE];
  const single = lineKeys.length <= 1;

  const lines = new Map<string, LinePlan>();
  for (const key of lineKeys) {
    // One line: the newest row whatever it says, and every plan row — byte for
    // byte what billing 0.3 read. Several: this line's newest row, and the plan
    // rows this line's tiers wrote.
    const latest = single
      ? history[0]
      : history.find((row) => lineOfStoredRow(catalog, row.planKey, row.line) === key);
    const refs = single ? null : new Set((catalog?.lines.find((line) => line.key === key)?.tiers ?? []).map((tier) => tier.key));
    const subscription: LineSubscription | null = latest
      ? {
          status: latest.status,
          cancelAtPeriodEnd: latest.cancelAtPeriodEnd,
          currentPeriodEnd: latest.currentPeriodEnd,
          trialEndsAt: latest.trialEndsAt,
          tierKey: tierOf(latest.planKey),
          stripeSubscriptionId: latest.stripeSubscriptionId,
          stripeItemId: latest.stripeItemId,
          interval: latest.interval ?? null,
        }
      : null;
    const standing = planStanding({
      subscription: subscription
        ? {
            status: subscription.status,
            cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
            currentPeriodEnd: subscription.currentPeriodEnd,
            tierKey: subscription.tierKey,
            // A one-time plan row with no Stripe subscription: bought outright (billing 0.7).
            lifetime: subscription.interval === "once" && subscription.stripeSubscriptionId === null,
          }
        : null,
      planRowExpiries: rows
        .filter((r) => r.source === "plan" && (refs === null || refs.has(r.sourceRef ?? "")))
        .map((r) => r.expiresAt),
      trialStartedAt: input.trialStartedAt,
      trialDays: input.trialDays,
      ...(input.trialEndsAt !== undefined ? { trialEndsAt: input.trialEndsAt } : {}),
      now,
    });
    const onLine = single ? null : (row: HistoryRow) => lineOfStoredRow(catalog, row.planKey, row.line) === key;
    lines.set(key, { line: key, standing: standing.open ? standing : (compStillRunning(history, onLine, latest, now) ?? standing), subscription });
  }

  const standing = single
    ? (lines.values().next().value as LinePlan).standing
    : combineStandings([...lines.values()].map((line) => line.standing));

  // THE FREE TIER (billing 0.6): a line the record gives a free tier, and on
  // which nothing paid is open right now, grants what the free tier says —
  // in memory, never written — summed with add-ons and grants like any plan
  // row. The moment a paid tier of the line is live its own rows replace it.
  const freeRows = (catalog?.lines ?? []).flatMap((line) =>
    line.free !== null && line.free !== undefined && lines.get(line.key)?.standing.open !== true ? freeGrantRows(line.free) : [],
  );

  return { standing, entitlements: resolveEntitlements([...(rows as EntitlementRow[]), ...freeRows], now), lines };
}

/** Just the standing: what a plan gate's `standing(tenantId)` returns. */
export async function loadPlanStanding(db: BillingDb, input: LoadPlanStandingInput): Promise<PlanStanding> {
  return (await loadCompanyPlan(db, input)).standing;
}

/** A line of what a tenant pays through Stripe, live right now. */
export interface LiveStripeLine {
  readonly stripeSubscriptionId: string;
  readonly stripeCustomerId: string | null;
  /** NULL on a row mirrored before billing 0.5; the next event fills it in. */
  readonly stripeItemId: string | null;
  readonly planKey: string | null;
  /** The line as stored; read it through `lineOfStoredRow` to place it by its tier. */
  readonly line: string;
  readonly status: string;
}

/** Statuses at which a Stripe-billed row is still being paid (or retried). */
const PAYING: readonly string[] = ["trialing", "active", "past_due", "unpaid"];

/**
 * Every line this tenant pays for through Stripe right now, newest first —
 * one per product line, all on the tenant's ONE Stripe subscription (billing
 * 0.5).
 */
export async function liveStripeLines(db: BillingDb, tenantId: string): Promise<readonly LiveStripeLine[]> {
  const rows = await db
    .select({
      stripeSubscriptionId: subscriptions.stripeSubscriptionId,
      stripeCustomerId: subscriptions.stripeCustomerId,
      stripeItemId: subscriptions.stripeItemId,
      line: subscriptions.line,
      status: subscriptions.status,
      planKey: plans.key,
    })
    .from(subscriptions)
    .leftJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.tenantId, tenantId))
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
    .limit(200);
  const live: LiveStripeLine[] = [];
  for (const row of rows) {
    if (row.stripeSubscriptionId === null || !PAYING.includes(row.status)) continue;
    live.push({
      stripeSubscriptionId: row.stripeSubscriptionId,
      stripeCustomerId: row.stripeCustomerId,
      stripeItemId: row.stripeItemId,
      planKey: row.planKey,
      line: row.line,
      status: row.status,
    });
  }
  return live;
}

/**
 * Does the company hold a live Stripe subscription? (What a second checkout
 * must never start beside.) Any line counts: with product lines a second line
 * is an ITEM added to this subscription, never a second subscription.
 */
export async function liveStripeSubscription(
  db: BillingDb,
  tenantId: string,
): Promise<{ readonly stripeSubscriptionId: string; readonly stripeCustomerId: string | null; readonly planKey: string | null; readonly status: string } | null> {
  const [first] = await liveStripeLines(db, tenantId);
  if (!first) return null;
  return { stripeSubscriptionId: first.stripeSubscriptionId, stripeCustomerId: first.stripeCustomerId, planKey: first.planKey, status: first.status };
}

/** The Stripe customer this company has paid with before, if any, so a new checkout reuses it instead of making a second. */
export async function companyStripeCustomer(db: BillingDb, tenantId: string): Promise<string | null> {
  const rows = await db
    .select({ customer: subscriptions.stripeCustomerId })
    .from(subscriptions)
    .where(eq(subscriptions.tenantId, tenantId))
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
    .limit(20);
  return rows.find((r) => r.customer !== null)?.customer ?? null;
}

// Delete a company (create-app 0.37): every row of one company, and whether it is still paying.
export { forgetTenant, livePaidSubscription } from "./forget.js";

// ---------------------------------------------------------------------------
// Billing 0.7: the plan rows on every deploy, a price for one company, a
// trial end set by staff, and a plan bought outright.
// ---------------------------------------------------------------------------

/**
 * PUT THE PLAN RECORD INTO THE `plans` TABLE: the projection `pnpm
 * db:seed:plans` writes, as one function, so a deploy job (create-app's
 * `scripts/seed-deploy.ts`) and the staff "Publish prices" button can run it
 * too, with no `.env.local` and no app environment: a database handle only.
 *
 * Upserts on `plans.key`; NEVER deletes (`subscriptions.plan_id` is on delete
 * restrict) and NEVER touches the cached Stripe ids (a Stripe Price is
 * immutable, so nulling them would orphan every live subscription's price).
 * Rows the record no longer projects come back as `orphaned`, for the caller
 * to report. Idempotent.
 */
export async function seedPlanRows(db: BillingDb, catalog: PlanCatalog): Promise<PlanReconciliation> {
  const existing = await db.select({ key: plans.key, isActive: plans.isActive }).from(plans);
  const reconciliation = reconcilePlans(catalog, existing);
  for (const row of reconciliation.upsert) {
    const fields = {
      name: row.name,
      description: row.description,
      interval: row.interval,
      priceMinor: row.priceMinor,
      currency: row.currency,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
    };
    // `tenant_id` is left to its FIRM_WIDE default: the record is code, so
    // every row it projects is catalogue-wide.
    await db
      .insert(plans)
      .values({ key: row.key, ...fields })
      .onConflictDoUpdate({ target: plans.key, set: { ...fields, updatedAt: new Date() } });
  }
  return reconciliation;
}

/** A price staff set for one company (billing 0.7), as `company_prices` holds it. */
export interface CompanyPrice {
  readonly id: string;
  readonly tenantId: string;
  readonly tierKey: string;
  /** `once` (billing 0.7, in-app checkout): the company's own price to buy the plan outright. */
  readonly interval: "month" | "year" | "once";
  readonly currency: string;
  readonly priceMinor: bigint;
  readonly stripePriceId: string | null;
  readonly note: string | null;
  readonly createdBy: string | null;
  readonly createdAt: Date;
  readonly endedAt: Date | null;
}

/** Which price: one company, one tier, one cadence, one currency. */
export interface CompanyPriceKey {
  readonly tenantId: string;
  readonly tierKey: string;
  readonly interval: "month" | "year" | "once";
  readonly currency: string;
}

const companyPriceColumns = {
  id: companyPrices.id,
  tenantId: companyPrices.tenantId,
  tierKey: companyPrices.tierKey,
  interval: companyPrices.interval,
  currency: companyPrices.currency,
  priceMinor: companyPrices.priceMinor,
  stripePriceId: companyPrices.stripePriceId,
  note: companyPrices.note,
  createdBy: companyPrices.createdBy,
  createdAt: companyPrices.createdAt,
  endedAt: companyPrices.endedAt,
};

function liveKey(key: CompanyPriceKey) {
  return and(
    eq(companyPrices.tenantId, key.tenantId),
    eq(companyPrices.tierKey, key.tierKey),
    eq(companyPrices.interval, key.interval),
    eq(companyPrices.currency, key.currency.toLowerCase()),
    isNull(companyPrices.endedAt),
  );
}

/**
 * The price this company pays for a tier on a cadence, when staff set one:
 * what checkout, a plan change and the billing page ask BEFORE the list
 * price. Null: the list price applies.
 */
export async function customPriceFor(db: BillingDb, key: CompanyPriceKey): Promise<CompanyPrice | null> {
  const [row] = await db.select(companyPriceColumns).from(companyPrices).where(liveKey(key)).limit(1);
  return (row as CompanyPrice | undefined) ?? null;
}

/** Every price staff ever set for this company, newest first (live and ended), for the operator's card. */
export async function companyPriceHistory(db: BillingDb, tenantId: string, limit = 20): Promise<readonly CompanyPrice[]> {
  return (await db
    .select(companyPriceColumns)
    .from(companyPrices)
    .where(eq(companyPrices.tenantId, tenantId))
    .orderBy(desc(companyPrices.createdAt), desc(companyPrices.id))
    .limit(limit)) as CompanyPrice[];
}

export interface SetCompanyPriceInput extends CompanyPriceKey {
  readonly priceMinor: bigint;
  readonly note?: string | null;
  readonly createdBy?: string | null;
  readonly now?: Date;
}

/**
 * Set this company's price for a tier on a cadence: ends the live one (if
 * any) and records the new one in one transaction, so there is never a
 * moment with two or none. Refuses a negative amount. The Stripe Price is
 * made separately (`ensureCompanyPrice` in @adminigloo/stripe) and remembered
 * with `cacheCompanyStripePrice`.
 */
export async function setCompanyPrice(db: BillingDb, input: SetCompanyPriceInput): Promise<CompanyPrice> {
  if (input.priceMinor < 0n) throw new RangeError("A company's price can't be negative.");
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    await tx.update(companyPrices).set({ endedAt: now }).where(liveKey(input));
    const [row] = await tx
      .insert(companyPrices)
      .values({
        tenantId: input.tenantId,
        tierKey: input.tierKey,
        interval: input.interval,
        currency: input.currency.toLowerCase(),
        priceMinor: input.priceMinor,
        note: input.note ?? null,
        createdBy: input.createdBy ?? null,
        createdAt: now,
      })
      .returning(companyPriceColumns);
    if (!row) throw new Error("setCompanyPrice: the insert returned no row.");
    return row as CompanyPrice;
  });
}

/** Stop a company's own price, so the list price applies again. How many rows ended: 0 when there was none. */
export async function clearCompanyPrice(db: BillingDb, key: CompanyPriceKey, now: Date = new Date()): Promise<number> {
  return (await db.update(companyPrices).set({ endedAt: now }).where(liveKey(key)).returning({ id: companyPrices.id })).length;
}

/** Remember the Stripe Price made for one company price row. */
export async function cacheCompanyStripePrice(db: BillingDb, id: string, stripePriceId: string): Promise<void> {
  await db.update(companyPrices).set({ stripePriceId }).where(eq(companyPrices.id, id));
}

/** When staff set this company's free trial to end, or null for the usual trial (billing 0.7). */
export async function companyTrialEnd(db: BillingDb, tenantId: string): Promise<Date | null> {
  const [row] = await db
    .select({ trialEndsAt: companyBillingTerms.trialEndsAt })
    .from(companyBillingTerms)
    .where(eq(companyBillingTerms.tenantId, tenantId))
    .limit(1);
  return row?.trialEndsAt ?? null;
}

export interface SetCompanyTrialEndInput {
  readonly tenantId: string;
  /** When the trial ends. Null: back to the usual trial. */
  readonly trialEndsAt: Date | null;
  readonly note?: string | null;
  readonly updatedBy?: string | null;
}

/** Set (or clear, with null) when this company's free trial ends. One row per company, upserted. */
export async function setCompanyTrialEnd(db: BillingDb, input: SetCompanyTrialEndInput): Promise<void> {
  const fields = {
    trialEndsAt: input.trialEndsAt,
    note: input.note ?? null,
    updatedBy: input.updatedBy ?? null,
    updatedAt: new Date(),
  };
  await db
    .insert(companyBillingTerms)
    .values({ tenantId: input.tenantId, ...fields })
    .onConflictDoUpdate({ target: companyBillingTerms.tenantId, set: fields });
}

/** A plan this company bought outright (billing 0.7), while it stands. */
export interface LifetimePlan {
  readonly subscriptionId: string;
  readonly planKey: string;
  readonly line: string;
  readonly stripeCustomerId: string | null;
  readonly since: Date | null;
  /** The PaymentIntent that paid it (`pi_…`): the only one whose refund ends it. Null on a row from before. */
  readonly stripePaymentIntentId: string | null;
  /** The Stripe invoice that is its receipt (`in_…`), or null. */
  readonly stripeInvoiceId: string | null;
}

/**
 * The plan this company bought OUTRIGHT and still holds, or null: a live
 * subscription row on a one-time (`once`) plan row with no Stripe
 * subscription behind it. What a new checkout, free months and a second
 * lifetime purchase are refused beside.
 */
export async function liveLifetimePlan(db: BillingDb, tenantId: string): Promise<LifetimePlan | null> {
  const [row] = await db
    .select({
      subscriptionId: subscriptions.id,
      planKey: plans.key,
      line: subscriptions.line,
      stripeCustomerId: subscriptions.stripeCustomerId,
      since: subscriptions.currentPeriodStart,
      stripePaymentIntentId: subscriptions.stripePaymentIntentId,
      stripeInvoiceId: subscriptions.stripeInvoiceId,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(
      and(
        eq(subscriptions.tenantId, tenantId),
        isNull(subscriptions.stripeSubscriptionId),
        eq(plans.interval, "once"),
        inArray(subscriptions.status, ["active", "trialing"]),
      ),
    )
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
    .limit(1);
  return row ?? null;
}

/** One purchase of a plan outright, live or ended (billing 0.7, in-app checkout). */
export interface LifetimePurchaseRow {
  readonly subscriptionId: string;
  readonly planKey: string;
  readonly status: SubscriptionStatus;
  readonly stripePaymentIntentId: string | null;
  readonly stripeInvoiceId: string | null;
}

/**
 * EVERY PLAN THIS COMPANY BOUGHT OUTRIGHT, live and ended, newest first, with
 * the PaymentIntent and invoice that paid each. What the in-app checkout reads
 * to tell "paid and recorded" from "paid, and Stripe's event hasn't landed
 * yet" (refused, so nobody pays twice), and what the webhook reads so a late
 * or repeated "paid" event for a purchase already recorded (or refunded)
 * writes nothing.
 */
export async function lifetimePurchases(db: BillingDb, tenantId: string): Promise<readonly LifetimePurchaseRow[]> {
  return (await db
    .select({
      subscriptionId: subscriptions.id,
      planKey: plans.key,
      status: subscriptions.status,
      stripePaymentIntentId: subscriptions.stripePaymentIntentId,
      stripeInvoiceId: subscriptions.stripeInvoiceId,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(and(eq(subscriptions.tenantId, tenantId), isNull(subscriptions.stripeSubscriptionId), eq(plans.interval, "once")))
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
    .limit(50)) as LifetimePurchaseRow[];
}
