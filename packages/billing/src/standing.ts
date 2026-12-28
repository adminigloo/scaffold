import type { SubscriptionStatus } from "./status.js";

/**
 * Where a company stands with its plan, in the words its screens use.
 *
 * WHY THIS EXISTS (billing 0.3). Until now nothing in the suite asked whether a
 * company had paid: the estimator, the schedule, invoices, messages, alerts and
 * files all served a company that had cancelled, never subscribed, or stopped
 * paying months ago. Every company request already passes through one of three
 * checkpoints — the tRPC company rung, the feature routes' company seams and
 * the public pages' admit — so ONE answer, computed here, is asked from all
 * three, and every package is covered at once instead of package by package.
 *
 *   trial   no subscription yet, inside the free trial
 *   active  paid (or trialing at Stripe) and renewing
 *   ending  cancelled, but paid up until `until`
 *   grace   a payment failed; still open until `until` while the card is retried
 *   ended   cancelled and past its end, or the grace ran out
 *   none    never had a plan, and the trial is over
 *
 * `open` is the only field a gate reads. The rest is for the sentence.
 */
export type PlanStandingState = "trial" | "active" | "ending" | "grace" | "ended" | "none";

export interface PlanStanding {
  readonly state: PlanStandingState;
  /** May the company use its features right now? */
  readonly open: boolean;
  /** When an open standing stops by itself (trial end, period end, grace end). NULL: it doesn't. */
  readonly until: Date | null;
  /** The plan's tier key (`pro`), when the company has or had one. */
  readonly tierKey: string | null;
  /**
   * PAID ONCE, FOR GOOD (billing 0.7): the company bought the plan outright
   * (a lifetime purchase). Its state is `active` with no `until` — it never
   * renews and never ends by itself; a full refund ends it. Absent otherwise.
   */
  readonly lifetime?: true;
}

/** The company's most recent subscription row, as far as standing needs it. */
export interface StandingSubscription {
  readonly status: SubscriptionStatus;
  readonly cancelAtPeriodEnd: boolean;
  readonly currentPeriodEnd: Date | null;
  readonly tierKey: string | null;
  /** A one-time (lifetime) purchase rather than a subscription (billing 0.7). */
  readonly lifetime?: boolean;
}

export interface PlanStandingInput {
  /** The newest subscription row for the company, or null when it has never had one. */
  readonly subscription: StandingSubscription | null;
  /**
   * The expiry of every `plan`-sourced entitlement row the company holds.
   * NULL in the list is "never". These rows are what `applySubscription`
   * already keeps in step with Stripe — including the 14-day grace after a
   * failed payment and the end of a cancelled period — so they, not the
   * status, decide `open` once a subscription exists.
   */
  readonly planRowExpiries: readonly (Date | null)[];
  /**
   * When the free trial started: the company's creation, or the day plans were
   * first enforced on an existing project, whichever is later. NULL: no trial.
   */
  readonly trialStartedAt: Date | null;
  /** Length of the free trial. 0: no trial. */
  readonly trialDays: number;
  /**
   * When the free trial ends, set by staff for this company (billing 0.7:
   * extended, or ended early on a test site). Wins over `trialStartedAt +
   * trialDays` whenever it is given; null or omitted: the usual trial.
   */
  readonly trialEndsAt?: Date | null;
  readonly now: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Statuses where a checkout was started but nothing was ever paid: the company is still "before its first plan". */
const NEVER_PAID: readonly SubscriptionStatus[] = ["incomplete"];

const GRACE_MS = 14 * DAY_MS;

/** When a subscription with no plan rows stops serving, from its status alone (null: it doesn't). */
function statusWindowEnd(sub: StandingSubscription): Date | null {
  const end = sub.currentPeriodEnd;
  switch (sub.status) {
    case "active":
    case "trialing":
      return sub.cancelAtPeriodEnd ? end ?? new Date(0) : null;
    case "past_due":
    case "unpaid":
      return end ? new Date(end.getTime() + GRACE_MS) : new Date(0);
    default:
      // Cancelled: served until the end of the period it paid for, if any.
      return end ?? new Date(0);
  }
}

/**
 * Work out the standing. Pure: the same rows and the same `now` always give
 * the same answer, which is what lets every checkpoint agree.
 */
export function planStanding(input: PlanStandingInput): PlanStanding {
  const now = input.now.getTime();
  const sub = input.subscription;

  if (sub && !NEVER_PAID.includes(sub.status)) {
    // Closed boundary, as `resolveEntitlements`: a row is dead AT its expiry.
    // A plan whose features are all options (or a host with no quota
    // features) writes NO plan rows (review M1): then the subscription's own
    // window decides — open while paid up, for the grace after a failed
    // payment, and until the end of a cancelled period.
    const rows = input.planRowExpiries.length > 0 ? input.planRowExpiries : [statusWindowEnd(sub)];
    const serving = rows.filter((at) => at === null || at.getTime() > now);
    const open = serving.length > 0;
    const until = open && serving.every((at) => at !== null)
      ? new Date(Math.min(...serving.map((at) => (at as Date).getTime())))
      : null;
    const tierKey = sub.tierKey;
    if (!open) {
      // ENDED INSIDE THE COMPANY'S OWN FREE TRIAL (billing 0.7.1): a plan
      // refunded, cancelled or ended on the day it was bought must not close
      // a company whose trial (the usual one, or the end staff set) still
      // runs. The staging test (2026-12-24) refunded a lifetime purchase made
      // on a company's first day, and it was closed with a month of trial left.
      const trialUntil = trialEnd(input, now);
      if (trialUntil !== null) return { state: "trial", open: true, until: trialUntil, tierKey };
      return { state: "ended", open: false, until: null, tierKey };
    }
    // Bought outright: open for good while the purchase stands (a refund ends it).
    if (sub.lifetime === true && (sub.status === "active" || sub.status === "trialing") && !sub.cancelAtPeriodEnd && until === null) {
      return { state: "active", open: true, until: null, tierKey, lifetime: true };
    }
    switch (sub.status) {
      case "past_due":
      case "unpaid":
        return { state: "grace", open: true, until, tierKey };
      case "canceled":
        return { state: "ending", open: true, until, tierKey };
      case "active":
      case "trialing":
        return { state: sub.cancelAtPeriodEnd ? "ending" : "active", open: true, until, tierKey };
      default:
        return { state: "active", open: true, until, tierKey };
    }
  }

  // No plan yet (or a checkout that never finished): the free trial decides.
  const tierKey = sub?.tierKey ?? null;
  const trialUntil = trialEnd(input, now);
  if (trialUntil !== null) return { state: "trial", open: true, until: trialUntil, tierKey };
  return { state: "none", open: false, until: null, tierKey };
}

/**
 * When the company's own free trial ends, if it is still running at `now`:
 * the end staff set (billing 0.7: it wins, longer or shorter), else
 * `trialStartedAt + trialDays`. Null when there is no trial or it is over.
 */
function trialEnd(input: PlanStandingInput, now: number): Date | null {
  const override = input.trialEndsAt ?? null;
  if (override !== null) return override.getTime() > now ? override : null;
  if (input.trialStartedAt !== null && input.trialDays > 0) {
    const ends = input.trialStartedAt.getTime() + input.trialDays * DAY_MS;
    if (ends > now) return new Date(ends);
  }
  return null;
}

/** How good a standing is, best first: what `combineStandings` keeps. */
const STANDING_RANK: Readonly<Record<PlanStandingState, number>> = {
  active: 0,
  grace: 1,
  ending: 2,
  trial: 3,
  ended: 4,
  none: 5,
};

/**
 * One standing for a tenant that holds several PRODUCT LINES (billing 0.5):
 * the best of them. A company paying for Weather and lapsed on Sports is open
 * (its Weather work goes on); the per-line standings say what each line
 * allows. Between two equally good ones the later `until` wins (NULL — it
 * doesn't stop by itself — is the latest). An empty list is "none".
 */
export function combineStandings(standings: readonly PlanStanding[]): PlanStanding {
  let best: PlanStanding | undefined;
  for (const standing of standings) {
    if (best === undefined) {
      best = standing;
      continue;
    }
    const rank = STANDING_RANK[standing.state];
    const bestRank = STANDING_RANK[best.state];
    if (rank < bestRank) best = standing;
    else if (rank === bestRank) {
      const later =
        standing.until === null
          ? best.until !== null
          : best.until !== null && standing.until.getTime() > best.until.getTime();
      if (later) best = standing;
    }
  }
  return best ?? { state: "none", open: false, until: null, tierKey: null };
}

/**
 * What stays usable while a company's plan is closed: everything needed to
 * see its own work and to come back. Reading (`*.view`, and a crew member's
 * `schedule.route`), its plan and billing, its team, and its company settings.
 * Everything that DOES work — new estimates, booking, sending, uploading —
 * waits until there's a plan again. Nothing is deleted.
 */
export function openWhilePlanClosed(permission: string): boolean {
  if (permission.endsWith(".view") || permission === "schedule.route") return true;
  return /^(subscriptions|plans|billing|members|tenant)\./.test(permission);
}

/** The sentence a refused action shows, for a company whose plan is closed. */
export function planClosedMessage(standing: PlanStanding, noun = "company"): string {
  if (standing.state === "none") {
    return `This ${noun}'s free trial has ended. An owner can choose a plan in Billing to keep using this.`;
  }
  return `This ${noun}'s plan has ended. An owner can choose a plan in Billing to keep using this.`;
}

/** The sentence a customer sees on a closed company's public pages. */
export function planClosedPublicMessage(companyName: string): string {
  return `${companyName} isn't taking requests online right now.`;
}

export interface PlanGate {
  /** The company's standing (memoised per gate for `cacheMs`). */
  standing(tenantId: string): Promise<PlanStanding>;
  /** May someone who holds `permission` in this company use it now, as far as the plan goes? */
  allows(tenantId: string, permission: string): Promise<boolean>;
  /** Are the company's features (and its public pages) open? */
  isOpen(tenantId: string): Promise<boolean>;
  /** The refusal sentence for this company, when its plan is closed. */
  closedMessage(tenantId: string): Promise<string>;
  /**
   * Drop this company's cached standing (billing 0.7.1), so the next ask
   * reads it again: called right after anything that changes it (a payment
   * recorded, staff moving the trial end), so the banner and the Ops badge
   * never say the old state for the rest of `cacheMs`. Optional, so a
   * hand-built gate in a test still fits.
   */
  forget?(tenantId: string): void;
}

export interface CreatePlanGateOptions {
  /** Read the company's standing (e.g. `loadPlanStanding` from `@adminigloo/billing/server`). */
  readonly standing: (tenantId: string) => Promise<PlanStanding>;
  /** What stays usable while the plan is closed. Default `openWhilePlanClosed`. */
  readonly openWhileClosed?: (permission: string) => boolean;
  /** The word for a company in sentences. Default "company". */
  readonly noun?: string;
  /**
   * How long one company's standing is reused, in ms. Default 0 (every ask
   * reads). A page that asks ten times in one render is better served by a
   * short cache; a plan change shows up when it expires.
   */
  readonly cacheMs?: number;
  /** For tests. */
  readonly now?: () => number;
}

export function createPlanGate(options: CreatePlanGateOptions): PlanGate {
  if (typeof options?.standing !== "function") {
    throw new TypeError("createPlanGate needs `standing(tenantId)`: where the company stands with its plan.");
  }
  const openWhileClosed = options.openWhileClosed ?? openWhilePlanClosed;
  const noun = options.noun ?? "company";
  const cacheMs = Math.max(0, options.cacheMs ?? 0);
  const clock = options.now ?? Date.now;
  const cache = new Map<string, { at: number; value: Promise<PlanStanding> }>();

  function standing(tenantId: string): Promise<PlanStanding> {
    if (cacheMs > 0) {
      const hit = cache.get(tenantId);
      if (hit && clock() - hit.at < cacheMs) return hit.value;
    }
    const value = options.standing(tenantId);
    if (cacheMs > 0) {
      cache.set(tenantId, { at: clock(), value });
      // A failed read must not be served from the cache for the whole window.
      value.catch(() => cache.delete(tenantId));
      if (cache.size > 5000) cache.delete(cache.keys().next().value as string);
    }
    return value;
  }

  return {
    standing,
    async allows(tenantId, permission) {
      if (openWhileClosed(permission)) return true;
      return (await standing(tenantId)).open;
    },
    async isOpen(tenantId) {
      return (await standing(tenantId)).open;
    },
    async closedMessage(tenantId) {
      return planClosedMessage(await standing(tenantId), noun);
    },
    forget(tenantId) {
      cache.delete(tenantId);
    },
  };
}

/** The shape of a permission set this needs: what `@adminigloo/permissions` resolves. */
interface PermissionSetLike {
  can(permission: string): boolean;
  canAll(permissions: readonly string[]): boolean;
  canAny(permissions: readonly string[]): boolean;
  toArray(): readonly string[];
}

/** A set that only grants what's still open while the plan is closed. Unchanged when the plan is open. */
export function gatePermissionSet<S extends PermissionSetLike>(
  set: S,
  open: boolean,
  openWhileClosed: (permission: string) => boolean = openWhilePlanClosed,
): S {
  if (open) return set;
  const allowed = (permission: string) => openWhileClosed(permission) && set.can(permission);
  return {
    ...set,
    can: allowed,
    canAll: (permissions: readonly string[]) => permissions.every(allowed),
    canAny: (permissions: readonly string[]) => permissions.some(allowed),
    toArray: () => set.toArray().filter(allowed),
  };
}

/**
 * Wrap an app's permission loaders so the tRPC company rung, the page gates and
 * anything else that reads `loadTenantPermissions` sees a plan-closed company's
 * permissions trimmed to `openWhilePlanClosed`. Staff permissions are untouched:
 * the platform owner is never locked out by a customer's plan.
 */
export function gatePermissionLoaders<
  L extends {
    loadTenantPermissions(input: { readonly principal: { readonly userId: string }; readonly tenantId: string }): Promise<PermissionSetLike | null>;
  },
>(loaders: L, gate: Pick<PlanGate, "isOpen">, openWhileClosed: (permission: string) => boolean = openWhilePlanClosed): L {
  return {
    ...loaders,
    async loadTenantPermissions(input: { readonly principal: { readonly userId: string }; readonly tenantId: string }) {
      const set = await loaders.loadTenantPermissions(input);
      if (set === null) return null;
      return gatePermissionSet(set, await gate.isOpen(input.tenantId), openWhileClosed);
    },
  } as L;
}
