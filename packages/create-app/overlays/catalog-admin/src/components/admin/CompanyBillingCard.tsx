"use client";

import { useState, type ReactNode } from "react";
import { Badge, Button, Card, CardBody, CardHeader, Input, Notice, Select } from "@/components/ui";
import { planDay, planWords } from "@/components/admin/CompanyPlans";
import { api } from "@/trpc/client";

/**
 * ONE __TENANT_LABEL_LOWER__'S BILLING, for the operator (create-app 0.48). Mounted
 * below its people on /admin/companies/[id] (src/components/admin/CompanyPanels.tsx).
 *
 * WHAT IT SHOWS, from `billing.companyBilling` (staff.tenants.view): where it
 * stands in words, its plan, what it ACTUALLY pays (its own price is marked
 * "custom", beside the list price), when it renews or ends, its Stripe
 * customer (a dashboard link, test or live), its last invoices (live from
 * Stripe), and what staff did (the audit log's `billing.*` rows).
 *
 * WHAT IT DOES, each behind its own key and checked again on the server, each
 * behind a confirm step:
 *   staff.billing.resync   give free months, move the trial's end
 *   staff.billing.manage   set or clear its own price, switch monthly/yearly
 *                          (with the preview amount), cancel at period end,
 *                          cancel now, resume; test clocks off production
 * Refunds are made in Stripe's dashboard (the card links there).
 *
 * create-app 0.48.1 (the staging test): every date in the __TENANT_LABEL_LOWER__'s own time
 * zone (the badge and the rows were a day apart); the standing read fresh
 * after every action; "Free trial, card on file" rather than "Paying" while
 * Stripe's trial runs; $0 invoices muted behind "Show $0 invoices"; the test
 * clock says where it is going and whether Stripe is still moving it; and a
 * sign-in that lapsed while the page sat idle is retried once before the card
 * says it couldn't load, with "Try again".
 */
export interface CompanyBillingCardProps {
  readonly tenantId: string;
  /** Holds staff.billing.resync: free months, the trial's end. */
  readonly canComp: boolean;
  /** Holds staff.billing.manage: prices, switching, cancelling, test clocks. */
  readonly canManage: boolean;
}

type Pending =
  | { readonly kind: "comp"; readonly tierKey: string; readonly months: number }
  | { readonly kind: "trial"; readonly endsOn: string | null }
  | { readonly kind: "price"; readonly tierKey: string; readonly interval: "month" | "year" | "once"; readonly amount: string; readonly note: string }
  | { readonly kind: "clear"; readonly tierKey: string; readonly interval: "month" | "year" | "once"; readonly currency: string }
  | { readonly kind: "cancel"; readonly when: "period_end" | "now" }
  | { readonly kind: "resume" }
  | null;

/** Is this tRPC error a lapsed sign-in (401)? Its token is refreshed in the background; one retry is enough. */
function signInLapsed(error: unknown): boolean {
  const data = (error as { data?: { code?: string; httpStatus?: number } } | null)?.data;
  return data?.code === "UNAUTHORIZED" || data?.httpStatus === 401;
}

/** "39" or "39.50" in a box → minor units, or null when it isn't an amount. */
function toMinor(text: string): number | null {
  const clean = text.trim().replace(/^\$/, "");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, cents = ""] = clean.split(".");
  return Number(whole) * 100 + Number(cents.padEnd(2, "0"));
}

export function CompanyBillingCard(props: CompanyBillingCardProps) {
  const card = api.billing.companyBilling.useQuery(
    { tenantId: props.tenantId },
    {
      // After the page sat idle the session token can be stale: Clerk
      // refreshes it in the background, so ONE retry a moment later (a 401
      // only) loads the card instead of "Sign-in required" until a reload.
      retry: (failures, error) => failures < 1 && signInLapsed(error),
      retryDelay: 1500,
    },
  );
  const [pending, setPending] = useState<Pending>(null);
  const [note, setNote] = useState<string | null>(null);
  const [showZero, setShowZero] = useState(false);
  // Every date in the __TENANT_LABEL_LOWER__'s own zone (UTC when it set none): one day, everywhere.
  const zone = card.data?.company.timeZone ?? null;
  const day = (iso: string | null) => (iso === null ? "—" : planDay(iso, zone));
  const [preview, setPreview] = useState<{ readonly tierKey: string; readonly interval: "month" | "year"; readonly currency: string; readonly prorationDate: number; readonly sentence: string } | null>(null);

  const done = (sentence: string) => {
    setPending(null);
    setPreview(null);
    setNote(sentence);
    void card.refetch();
  };
  const comp = api.billing.compPlan.useMutation({ onSuccess: (r) => done(`Free months given, until ${day(r.endsAt)}.`) });
  const trial = api.billing.setTrialEnd.useMutation({ onSuccess: (r) => done(r.trialEndsAt ? `The free trial now ends ${day(r.trialEndsAt)}.` : "Back to the usual free trial.") });
  const price = api.billing.setCompanyPrice.useMutation({
    onSuccess: (r) => done(r.applies === "next_renewal" ? `Its price is now ${r.price}, from its next renewal. Nothing was charged today.` : `Its price is now ${r.price}. Its next checkout uses it.`),
  });
  const clear = api.billing.clearCompanyPrice.useMutation({ onSuccess: () => done("Its own price is gone: the list price applies again.") });
  const previewChange = api.billing.staffPreviewPlanChange.useMutation({
    onSuccess: (r, v) =>
      setPreview({
        tierKey: v.tierKey,
        interval: v.interval,
        currency: v.currency,
        prorationDate: r.prorationDate,
        sentence: r.samePrice
          ? "It's already on that plan."
          : r.today === "charge"
            ? `It pays ${r.dueNow} today, then ${r.then} a ${r.interval}.`
            : r.today === "credit"
              ? `${r.dueNow} comes off its next bills, then ${r.then} a ${r.interval}.`
              : `Nothing to pay today, then ${r.then} a ${r.interval}.`,
      }),
  });
  const change = api.billing.staffChangePlan.useMutation({
    onSuccess: (r) => done(r.applied ? "Switched. The card shows it within a few seconds." : "The payment for the switch didn't go through, so it stays on its plan."),
  });
  const cancel = api.billing.staffCancel.useMutation({ onSuccess: (r) => done(r.status === "canceled" ? "Its plan has ended." : r.cancelAtPeriodEnd ? "Its plan ends at the end of the period it paid for." : "Nothing changed.") });
  const resume = api.billing.staffResume.useMutation({ onSuccess: () => done("Its plan renews again.") });
  const clockStart = api.billing.testClockStart.useMutation({ onSuccess: (r) => done(`Test clock ${r.clockId} started. Its next checkout uses this test customer (give Stripe about a minute).`) });
  // Stripe answers before it has moved (status "advancing", the OLD time): say where it is going.
  const clockAdvance = api.billing.testClockAdvance.useMutation({
    onSuccess: (r) =>
      done(
        r.status === "advancing"
          ? `Moving the test clock to ${day(r.at)}; Stripe finishes in a minute or two, then sends what fell due to the webhook. Check again to see it.`
          : `The test clock is at ${day(r.at)}. Stripe sends what fell due to the webhook.`,
      ),
  });

  const busy = [comp, trial, price, clear, previewChange, change, cancel, resume, clockStart, clockAdvance].some((m) => m.isPending);
  const failure = card.error ?? comp.error ?? trial.error ?? price.error ?? clear.error ?? previewChange.error ?? change.error ?? cancel.error ?? resume.error ?? clockStart.error ?? clockAdvance.error;
  const data = card.data;

  if (card.isLoading) {
    return (
      <Card>
        <CardHeader title="Billing" />
        <CardBody>
          <p className="text-sm text-ink-muted">Loading…</p>
        </CardBody>
      </Card>
    );
  }
  if (!data) {
    return (
      <Card>
        <CardHeader title="Billing" />
        <CardBody className="flex flex-col gap-3">
          <Notice tone="danger" title="Billing couldn't be loaded">
            {card.error && signInLapsed(card.error)
              ? "Your sign-in needs refreshing. Try again; if it still says this, reload the page."
              : (card.error?.message ?? "Try again in a moment.")}
          </Notice>
          <Button variant="secondary" className="self-start" disabled={card.isFetching} onClick={() => void card.refetch()}>
            {card.isFetching ? "Trying…" : "Try again"}
          </Button>
        </CardBody>
      </Card>
    );
  }

  const words = planWords(data.standing === null ? null : { ...data.standing }, Object.fromEntries(data.tiers.map((tier) => [tier.key, tier.name])), {
    timeZone: zone,
    // Stripe's trial with a card saved: "Free trial, card on file", not "Paying" (0.48.1).
    trialing: data.plan?.trialing === true && data.plan.paidByCard,
    trialEndsAt: data.plan?.trialEndsAt ?? null,
  });
  // $0 invoices (a trial's start, a switch during it): muted, and only on request (0.48.1).
  const zeroCount = data.invoices.list.filter((invoice) => invoice.zero).length;
  const shownInvoices = showZero ? data.invoices.list : data.invoices.list.filter((invoice) => !invoice.zero);
  const plan = data.plan;
  const live = plan !== null && ["trialing", "active", "past_due", "unpaid", "incomplete"].includes(plan.status);
  const ownPrices = data.customPrices.filter((row) => row.endedAt === null);
  const firstTier = data.tiers[0];

  return (
    <Card>
      <CardHeader
        title="Billing"
        hint={data.company.name}
        actions={<Badge tone={data.standing?.lifetime ? "accent" : words.tone}>{data.standing?.lifetime ? "Lifetime" : words.text}</Badge>}
      />
      <CardBody className="flex flex-col gap-4">
        {note && (
          <Notice tone="info" title="Done" role="status">
            {note}
          </Notice>
        )}
        {failure && (
          <Notice tone="danger" title="That didn't work" role="alert">
            {failure.message}
          </Notice>
        )}

        {/* What it is on, and what it pays. */}
        <div className="flex flex-col gap-1">
          <Row label="Plan">
            {plan === null
              ? "No plan yet"
              : `${plan.tierName}${plan.lifetime ? ", bought outright" : plan.interval === "year" ? ", yearly" : plan.interval === "month" ? ", monthly" : ""}${plan.freeMonths ? " (free months)" : ""}`}
          </Row>
          {plan !== null && !plan.lifetime && (
            <Row label="Pays">
              {plan.freeMonths || !plan.paidByCard ? (
                "Nothing (not charged to a card)"
              ) : (
                <>
                  {plan.charged ?? plan.listPrice ?? "—"} a {plan.interval}
                  {plan.custom ? (
                    <span className="ml-2">
                      <Badge tone="warn">custom</Badge> <span className="text-ink-muted">list {plan.listPrice}</span>
                    </span>
                  ) : null}
                </>
              )}
            </Row>
          )}
          {plan?.lifetime && <Row label="Paid">{plan.listPrice} once. It never renews.</Row>}
          {plan !== null && plan.currentPeriodStart && <Row label="Started">{day(plan.currentPeriodStart)}</Row>}
          {plan !== null && plan.currentPeriodEnd && live && (
            <Row label={plan.cancelAtPeriodEnd ? "Ends" : "Renews"}>{day(plan.currentPeriodEnd)}</Row>
          )}
          {data.standing?.state === "trial" && <Row label="Free trial ends">{day(data.standing.until)}</Row>}
          {data.plan?.trialing && data.plan.paidByCard && data.plan.trialEndsAt && (
            <Row label="Card first charged">{day(data.plan.trialEndsAt)}</Row>
          )}
          {data.trialEndsAt && <Row label="Trial end set by staff">{day(data.trialEndsAt)}</Row>}
          {ownPrices.map((row) => (
            <Row key={row.id} label={`Own price, ${row.tierName} ${row.interval === "year" ? "yearly" : row.interval === "once" ? "paid once" : "monthly"}`}>
              {row.amount}
              {row.note ? <span className="text-ink-muted"> · {row.note}</span> : null}
              {props.canManage && (
                <Button className="ml-2" variant="secondary" disabled={busy} onClick={() => setPending({ kind: "clear", tierKey: row.tierKey, interval: row.interval, currency: row.currency })}>
                  Clear
                </Button>
              )}
            </Row>
          ))}
          {data.stripe ? (
            <Row label="Stripe">
              <a href={data.stripe.customerUrl} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">
                Open in Stripe
              </a>
              {data.stripe.subscriptionUrl && (
                <a href={data.stripe.subscriptionUrl} target="_blank" rel="noreferrer" className="ml-3 text-accent underline underline-offset-2">
                  Subscription
                </a>
              )}
              <span className="ml-3 text-ink-muted">Refunds are made there.</span>
            </Row>
          ) : (
            <Row label="Stripe">No Stripe customer yet</Row>
          )}
        </div>

        {/* The buttons. */}
        <div className="flex flex-wrap gap-2">
          {props.canComp && firstTier && !plan?.paidByCard && !plan?.lifetime && (
            <Button variant="secondary" disabled={busy} onClick={() => setPending({ kind: "comp", tierKey: firstTier.key, months: 3 })}>
              Give free months
            </Button>
          )}
          {props.canComp && (
            <Button variant="secondary" disabled={busy} onClick={() => setPending({ kind: "trial", endsOn: data.standing?.until?.slice(0, 10) ?? null })}>
              Change trial end
            </Button>
          )}
          {props.canManage && firstTier && !plan?.lifetime && (
            <Button variant="secondary" disabled={busy} onClick={() => setPending({ kind: "price", tierKey: firstTier.key, interval: "month", amount: "", note: "" })}>
              Set its own price
            </Button>
          )}
          {props.canManage && plan?.paidByCard && live && (
            <SwitchButtons
              tiers={data.tiers}
              current={{ tierKey: plan.tierKey, interval: plan.interval, currency: plan.currency }}
              disabled={busy}
              onPick={(choice) => previewChange.mutate({ tenantId: props.tenantId, ...choice })}
            />
          )}
          {props.canManage && live && !plan?.cancelAtPeriodEnd && !plan?.lifetime && (
            <Button variant="secondary" disabled={busy} onClick={() => setPending({ kind: "cancel", when: "period_end" })}>
              Cancel at period end
            </Button>
          )}
          {props.canManage && live && (
            <Button variant="danger" disabled={busy} onClick={() => setPending({ kind: "cancel", when: "now" })}>
              End now
            </Button>
          )}
          {props.canManage && live && plan?.cancelAtPeriodEnd && !plan.freeMonths && (
            <Button variant="secondary" disabled={busy} onClick={() => setPending({ kind: "resume" })}>
              Resume
            </Button>
          )}
        </div>

        {preview && (
          <Notice tone="info" title="Switch its plan?" role="status">
            <span className="block">{preview.sentence}</span>
            <span className="mt-2 flex gap-2">
              <Button variant="primary" disabled={busy} onClick={() => change.mutate({ tenantId: props.tenantId, tierKey: preview.tierKey, interval: preview.interval, currency: preview.currency, prorationDate: preview.prorationDate })}>
                Switch
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => setPreview(null)}>
                Keep it
              </Button>
            </span>
          </Notice>
        )}

        {pending && (
          <Confirm
            pending={pending}
            tiers={data.tiers}
            busy={busy}
            onChange={setPending}
            onCancel={() => setPending(null)}
            onConfirm={() => {
              if (pending.kind === "comp") comp.mutate({ tenantId: props.tenantId, tierKey: pending.tierKey, months: pending.months });
              if (pending.kind === "trial") trial.mutate({ tenantId: props.tenantId, endsOn: pending.endsOn });
              if (pending.kind === "price") {
                const minor = toMinor(pending.amount);
                if (minor !== null) price.mutate({ tenantId: props.tenantId, tierKey: pending.tierKey, interval: pending.interval, amountMinor: minor, ...(pending.note ? { note: pending.note } : {}) });
              }
              if (pending.kind === "clear") clear.mutate({ tenantId: props.tenantId, tierKey: pending.tierKey, interval: pending.interval, currency: pending.currency });
              if (pending.kind === "cancel") cancel.mutate({ tenantId: props.tenantId, when: pending.when });
              if (pending.kind === "resume") resume.mutate({ tenantId: props.tenantId });
            }}
          />
        )}

        {/* Invoices, live from Stripe. */}
        <div className="flex flex-col gap-1">
          <p className="flex flex-wrap items-baseline justify-between gap-2 text-sm font-medium text-ink">
            Invoices
            {zeroCount > 0 && (
              <button type="button" className="text-xs font-normal text-accent underline underline-offset-2" onClick={() => setShowZero(!showZero)}>
                {showZero ? "Hide $0 invoices" : `Show $0 invoices (${zeroCount})`}
              </button>
            )}
          </p>
          {shownInvoices.length === 0 ? (
            <p className="text-sm text-ink-muted">
              {data.invoices.status === "unavailable"
                ? "Stripe didn't answer just now."
                : data.invoices.status === "not_configured"
                  ? "Stripe isn't set up here."
                  : zeroCount > 0
                    ? "Nothing charged yet (only $0 invoices)."
                    : "None yet."}
            </p>
          ) : (
            shownInvoices.map((invoice) => (
              <div
                key={invoice.id}
                className={`flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-1 text-sm last:border-0${invoice.zero ? " text-ink-muted opacity-70" : ""}`}
              >
                <span>
                  {day(invoice.date)}
                  {invoice.number ? <span className="text-ink-muted"> · {invoice.number}</span> : null}
                </span>
                <span className="flex flex-wrap items-baseline gap-2 tabular-nums">
                  {invoice.amount}
                  <Badge tone={invoice.status === "Paid" ? "accent" : invoice.status === "Due" ? "warn" : "neutral"}>{invoice.status}</Badge>
                  {invoice.pdfUrl && (
                    <a href={invoice.pdfUrl} className="text-accent underline underline-offset-2">
                      PDF
                    </a>
                  )}
                  {invoice.hostedUrl && (
                    <a href={invoice.hostedUrl} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">
                      Online
                    </a>
                  )}
                  {invoice.dashboardUrl && (
                    <a href={invoice.dashboardUrl} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">
                      In Stripe
                    </a>
                  )}
                </span>
              </div>
            ))
          )}
        </div>

        {/* What happened. */}
        {data.history.length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-ink">History</p>
            {data.history.map((row) => (
              <p key={row.id} className="text-sm text-ink-muted">
                {day(row.at)} · {row.label}
                {row.by ? ` · ${row.by}` : ""}
              </p>
            ))}
          </div>
        )}

        {/* Test clocks: a Stripe TEST key, never production. */}
        {props.canManage && data.testClocks.allowed && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <span className="text-sm text-ink-muted">
              Test clock{data.testClocks.clockId ? ` ${data.testClocks.clockId}` : ""}
              {data.testClocks.at ? `, at ${day(data.testClocks.at)}` : ""}
              {data.testClocks.status === "advancing" ? " (Stripe is still moving it)" : data.testClocks.status === "ready" ? " (ready)" : ""}:
            </span>
            {data.testClocks.clockId !== null && data.testClocks.status === "advancing" ? (
              <Button variant="secondary" disabled={card.isFetching} onClick={() => void card.refetch()}>
                {card.isFetching ? "Checking…" : "Check again"}
              </Button>
            ) : data.testClocks.clockId === null ? (
              <Button variant="secondary" disabled={busy} onClick={() => clockStart.mutate({ tenantId: props.tenantId })}>
                Start a test clock
              </Button>
            ) : (
              [1, 7, 31, 366].map((days) => (
                <Button key={days} variant="secondary" disabled={busy} onClick={() => clockAdvance.mutate({ tenantId: props.tenantId, days })}>
                  +{days} {days === 1 ? "day" : "days"}
                </Button>
              ))
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <span className="text-sm text-ink-muted">{label}</span>
      <span className="text-sm tabular-nums">{children}</span>
    </div>
  );
}

interface TierOption {
  readonly key: string;
  readonly name: string;
  readonly prices: readonly { readonly interval: "month" | "year"; readonly currency: string; readonly list: string }[];
  /** Its price to buy outright (create-app 0.48), when it has one. */
  readonly once?: string | null;
}

/** "Switch to yearly" (and to another tier): each choice previews first. */
function SwitchButtons(props: {
  readonly tiers: readonly TierOption[];
  readonly current: { readonly tierKey: string | null; readonly interval: string; readonly currency: string };
  readonly disabled: boolean;
  readonly onPick: (choice: { readonly tierKey: string; readonly interval: "month" | "year"; readonly currency: string }) => void;
}) {
  const choices = props.tiers.flatMap((tier) =>
    tier.prices
      .filter((price) => price.currency === props.current.currency && !(tier.key === props.current.tierKey && price.interval === props.current.interval))
      .map((price) => ({ tierKey: tier.key, interval: price.interval, currency: price.currency, label: `${props.tiers.length > 1 ? `${tier.name}, ` : ""}${price.interval === "year" ? "yearly" : "monthly"}` })),
  );
  return (
    <>
      {choices.map((choice) => (
        <Button key={`${choice.tierKey}:${choice.interval}`} variant="secondary" disabled={props.disabled} onClick={() => props.onPick(choice)}>
          Switch to {choice.label}
        </Button>
      ))}
    </>
  );
}

/** The confirm step every money action takes, with its inputs. */
function Confirm(props: {
  readonly pending: NonNullable<Pending>;
  readonly tiers: readonly TierOption[];
  readonly busy: boolean;
  readonly onChange: (next: Pending) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const p = props.pending;
  const tierSelect = (value: string, set: (tierKey: string) => void) =>
    props.tiers.length > 1 ? (
      <Select aria-label="Plan" value={value} onChange={(event) => set(event.target.value)}>
        {props.tiers.map((tier) => (
          <option key={tier.key} value={tier.key}>
            {tier.name}
          </option>
        ))}
      </Select>
    ) : null;
  let body: ReactNode = null;
  let invalid = false;
  if (p.kind === "comp") {
    body = (
      <span className="flex flex-wrap items-center gap-2">
        Give
        <Input aria-label="Months" type="number" min={1} max={36} className="w-20" value={p.months} onChange={(event) => props.onChange({ ...p, months: Math.max(1, Math.min(36, Number(event.target.value) || 1)) })} />
        free months{tierSelect(p.tierKey, (tierKey) => props.onChange({ ...p, tierKey }))}. They end by themselves; nothing is charged.
      </span>
    );
  } else if (p.kind === "trial") {
    body = (
      <span className="flex flex-wrap items-center gap-2">
        The free trial ends on
        <Input aria-label="Last day of the trial" type="date" value={p.endsOn ?? ""} onChange={(event) => props.onChange({ ...p, endsOn: event.target.value || null })} />
        (empty: the usual trial). A day in the past closes it now.
      </span>
    );
  } else if (p.kind === "price") {
    const tier = props.tiers.find((each) => each.key === p.tierKey);
    const list = p.interval === "once" ? (tier?.once ?? undefined) : tier?.prices.find((price) => price.interval === p.interval)?.list;
    invalid = toMinor(p.amount) === null;
    body = (
      <span className="flex flex-col gap-2">
        <span className="flex flex-wrap items-center gap-2">
          {tierSelect(p.tierKey, (tierKey) => props.onChange({ ...p, tierKey }))}
          <Select aria-label="How often" value={p.interval} onChange={(event) => props.onChange({ ...p, interval: event.target.value as "month" | "year" | "once" })}>
            <option value="month">Monthly</option>
            <option value="year">Yearly</option>
            {tier?.once ? <option value="once">Paid once (lifetime)</option> : null}
          </Select>
          <Input aria-label="Its price" inputMode="decimal" placeholder={list ?? "39"} className="w-28" value={p.amount} onChange={(event) => props.onChange({ ...p, amount: event.target.value })} />
          {list ? <span className="text-ink-muted">list {list}</span> : null}
        </span>
        <Input aria-label="Why (for staff)" placeholder="Why (for staff only)" value={p.note} onChange={(event) => props.onChange({ ...p, note: event.target.value })} />
        <span>
          {p.interval === "once"
            ? "What it pays to buy this plan outright, on its own checkout page."
            : "If it already pays on this plan, the new price starts at its next renewal; nothing is charged today."}
        </span>
      </span>
    );
  } else if (p.kind === "clear") {
    body = "Take away its own price? The list price applies again (from its next renewal, if it pays).";
  } else if (p.kind === "cancel") {
    body =
      p.when === "now"
        ? "End its plan NOW? A card subscription stops at Stripe today and nothing is refunded (refund in Stripe if you mean to). It can't do new work until it has a plan again."
        : "End its plan at the end of the period it paid for? It keeps working until then, and stops renewing.";
  } else {
    body = "Keep its plan? It renews again as normal; nothing is charged today.";
  }
  return (
    <Notice tone={p.kind === "cancel" && p.when === "now" ? "danger" : "warn"} title="Are you sure?" role="status">
      <span className="block">{body}</span>
      <span className="mt-2 flex gap-2">
        <Button variant={p.kind === "cancel" && p.when === "now" ? "danger" : "primary"} disabled={props.busy || invalid} onClick={props.onConfirm}>
          {props.busy ? "Working…" : "Confirm"}
        </Button>
        <Button variant="secondary" disabled={props.busy} onClick={props.onCancel}>
          Back
        </Button>
      </span>
    </Notice>
  );
}
