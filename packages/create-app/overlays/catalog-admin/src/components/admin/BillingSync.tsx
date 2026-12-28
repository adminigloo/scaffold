"use client";

import { useRouter } from "next/navigation";
import { Button, Card, CardBody, CardHeader, Notice } from "@/components/ui";
import { api } from "@/trpc/client";

/**
 * The two buttons that put the firm's billing tables and Stripe back in step.
 *
 * THEY ARE NOT THE SAME OPERATION AND ARE NOT ONE BUTTON. Publishing pushes the
 * plan record's prices OUT to Stripe so a checkout has something to bill
 * against; re-syncing pulls every subscription back IN so the tables this
 * product answers from say what Stripe says. Collapsing them into "Sync" would
 * make the failure of either invisible inside the success of the other, and
 * they fail for different reasons — a plan that has not been seeded, versus a
 * subscription that carries no tenant.
 *
 * BOTH ARE AUDITED SERVER-SIDE, and neither is audited here. `applySubscription`
 * writes `billing.subscription.resynced` for every row it touches, flagged
 * sensitive so it lands in the compliance slice: this is the one action that
 * overwrites the authoritative billing tables from outside the event stream, so
 * "who changed what this organisation is entitled to" has to start from it. A
 * component cannot write an audit row and must not appear to.
 *
 * STAFF WORDS (create-app 0.48.1): what each button does for a customer, not
 * how it works. The how is above.
 *
 * `router.refresh()` AND NOT A LOCAL STATE UPDATE. Everything on this page — the
 * catalogue table, the mirrored rows, the two warning banners — is rendered on
 * the server from the same tables these mutations just wrote. Patching one of
 * them in the browser is how a screen comes to show "3 plans not published"
 * above a report saying three were just published.
 */
export interface BillingSyncProps {
  /** Is there a Stripe key on this deployment? Decided on the server. */
  readonly configured: boolean;
  /** Active, seeded plan rows Stripe has never been told about. */
  readonly unpublished: number;
  readonly mirroredCount: number;
}

export function BillingSync(props: BillingSyncProps) {
  const router = useRouter();

  const publish = api.billing.syncPlans.useMutation({
    onSuccess: () => router.refresh(),
  });
  const resync = api.billing.resync.useMutation({
    onSuccess: () => router.refresh(),
  });

  const busy = publish.isPending || resync.isPending;

  return (
    <Card>
      <CardHeader
        title="Fix things with Stripe"
        hint="If a plan someone paid for doesn't show here, or a price is missing at Stripe, these put it right. Safe to press any time."
      />
      <CardBody className="flex flex-col gap-4">
        {!props.configured && (
          <Notice tone="warn" title="Not connected to Stripe">
            This site isn&rsquo;t connected to Stripe yet, so there is nothing to
            fix. Nothing is broken; a developer adds the Stripe key when card
            payments should start.
          </Notice>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              disabled={busy || !props.configured}
              onClick={() => publish.mutate()}
            >
              {publish.isPending ? "Sending…" : "Send prices to Stripe"}
            </Button>
            <span className="text-sm text-ink-muted">
              {props.unpublished === 0
                ? "Every price on sale is at Stripe."
                : `${props.unpublished} price${props.unpublished === 1 ? " isn't" : "s aren't"} at Stripe yet, so nobody can pay ${props.unpublished === 1 ? "it" : "them"}.`}
            </span>
          </div>
          <p className="max-w-[70ch] text-sm text-ink-muted">
            Puts each plan&rsquo;s price on Stripe so people can pay it. When a
            price changes, new customers pay the new price; everyone already on
            the plan keeps paying what they agreed to.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              disabled={busy || !props.configured}
              onClick={() => resync.mutate({ limit: 50 })}
            >
              {resync.isPending ? "Checking…" : "Check every plan with Stripe"}
            </Button>
            <span className="text-sm text-ink-muted">
              {props.mirroredCount} plan
              {props.mirroredCount === 1 ? "" : "s"} on record here.
            </span>
          </div>
          <p className="max-w-[70ch] text-sm text-ink-muted">
            Looks up the latest 50 plans at Stripe and makes this site match:
            who is paying, who cancelled, and when each renews. Use it when a
            customer says they paid but their account doesn&rsquo;t show it.
          </p>
        </div>

        {publish.data && (
          <Notice
            tone={publish.data.status === "ok" ? "info" : "warn"}
            title={
              publish.data.status === "ok"
                ? `${publish.data.published} prices checked, ${publish.data.created} new at Stripe`
                : "Not connected to Stripe"
            }
            role="status"
          >
            <ul className="mt-1 flex flex-col gap-0.5">
              {publish.data.rows.map((row) => (
                <li key={row.key} className="font-mono text-xs">
                  {row.key} — {row.outcome}
                </li>
              ))}
            </ul>
          </Notice>
        )}

        {resync.data && (
          <Notice
            tone={resync.data.status === "ok" ? "info" : "warn"}
            title={
              resync.data.status === "ok"
                ? `${resync.data.examined} checked, ${resync.data.mirrored} brought up to date`
                : "Not connected to Stripe"
            }
            role="status"
          >
            {resync.data.skipped.length === 0 ? (
              <p>
                Everything matches Stripe now.
              </p>
            ) : (
              <>
                <p>
                  {resync.data.skipped.length} left as they are. That is usually
                  right (a repeat order from the shop isn&rsquo;t a plan); each
                  says why:
                </p>
                <ul className="mt-1 flex flex-col gap-0.5">
                  {resync.data.skipped.map((row) => (
                    <li key={row.id} className="text-xs">
                      <span className="font-mono">{row.id}</span> — {row.why}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Notice>
        )}

        {(publish.error ?? resync.error) && (
          <Notice tone="danger" title="That didn't work" role="alert">
            {/* The server's own message. It distinguishes a plan that has not
                been seeded from a price Stripe refused, and each needs a
                different person to do a different thing. */}
            {(publish.error ?? resync.error)?.message}
          </Notice>
        )}
      </CardBody>
    </Card>
  );
}
