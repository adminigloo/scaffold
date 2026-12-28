import Link from "next/link";
import { formatMinor } from "__SCOPE__/billing";
import { isDbConfigured } from "__SCOPE__/db";
import { Badge, Card, CardBody, CardHeader, Notice, PageHeader, Table, TBody, TD, TH, THead, TR } from "@/components/ui";
import { BillingSync } from "@/components/admin/BillingSync";
import { db } from "@/db";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";
import { stripe } from "@/server/stripe";
import { api } from "@/trpc/server";

/**
 * The firm's own view of what it is billing, and the two buttons that repair it.
 *
 * *** WHY A KIT THAT OWNS ITS BILLING TABLES NEEDS THIS AND OTHER KITS DO NOT.
 * *** A product that treats Stripe as the record of what a customer pays can
 * recover from a missed webhook by reading Stripe on the next page load. This
 * firm owns `plans`, `subscriptions` and `entitlements`, so a missed event
 * leaves those tables AUTHORITATIVE AND WRONG, with nothing downstream to
 * reconcile against: the customer is charged and holds nothing, or has
 * cancelled and is still served, and neither is visible from inside the
 * application. The webhook is the mechanism; this screen is the repair, and a
 * firm-owned billing table is not safe to ship without one.
 *
 * TWO DIRECTIONS, TWO BUTTONS, and they are not the same operation.
 *
 *   PUBLISH  pushes the plan record's prices OUT to Stripe, creating the
 *            Product and Price objects a checkout bills against and caching
 *            their ids on the `plans` rows. Nothing else in the scaffold
 *            creates them, which is why a complete plan catalogue used to have
 *            nothing to charge with.
 *   RE-SYNC  pulls every subscription Stripe holds back IN, through the same
 *            `applySubscription` the webhook uses, stamped with the instant of
 *            the read so it wins every ordering contest against a stale event.
 *
 * THE WORDS ON IT ARE STAFF WORDS (create-app 0.48.1): what each thing means
 * for a customer and what to press, never "authoritative", "lookup key" or
 * "observed". The why above is for whoever reads the code.
 *
 * A SERVER COMPONENT THAT CALLS THE ROUTER through `api()` rather than querying
 * Drizzle. The round trip is skipped, the middleware chain is not, so this page
 * is authorised by exactly the `requireStaff("staff.billing.resync")` rung a
 * browser request goes through — and the scope audit can see it.
 */
export const dynamic = "force-dynamic";

export default async function AdminBillingPage() {
  // FIRST, before anything queries. `currentPrincipal()` reads the users table,
  // so on a fresh clone with no DATABASE_URL this page would otherwise throw
  // before it could say what is missing.
  if (!isDbConfigured(db)) {
    return (
      <>
        <Header />
        <Notice tone="warn" title="This site has no database yet">
          Plans and who is on them are kept in the database. A developer needs to
          set <code className="font-mono">DATABASE_URL</code>, then run{" "}
          <code className="font-mono">pnpm db:migrate</code> and{" "}
          <code className="font-mono">pnpm db:seed:plans</code>.
        </Notice>
      </>
    );
  }

  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;

  // Checked here as well as in the layout and again on every procedure. A page
  // can be rendered by a route that does not sit under the admin layout, and
  // "the parent checked" is not something the type system enforces.
  if (!can?.can("staff.billing.resync")) {
    return (
      <>
        <Header />
        <p className="mt-4 text-sm text-ink-muted">
          This page is for administrators and support leads. Ask an administrator
          if you need it.
        </p>
      </>
    );
  }

  const caller = await api();
  const [catalogue, mirrored] = await Promise.all([
    caller.billing.catalogue(),
    caller.billing.mirrored(),
  ]);

  const unseeded = catalogue.rows.filter((row) => !row.seeded).length;
  const unpublished = catalogue.rows.filter(
    (row) => row.seeded && row.isActive && !row.published,
  ).length;

  return (
    <>
      <Header />

      {!stripe && (
        <div className="mt-4">
        <Notice tone="warn" title="Card payments aren't switched on here">
          This site isn&rsquo;t connected to Stripe yet (a developer adds{" "}
          <code className="font-mono">STRIPE_SECRET_KEY</code>), so nobody is
          charged and the buttons below do nothing. The plans below are still
          what people see, and a plan can be tried out without paying on{" "}
          <code className="font-mono">/account/billing</code>.
        </Notice>
        </div>
      )}

      {unseeded > 0 && (
        <div className="mt-4">
        <Notice tone="warn" title={`${unseeded} of ${catalogue.rows.length} prices aren't set up yet`}>
          Nobody can buy a plan at a price that isn&rsquo;t set up. The next
          deploy sets them up; a developer can do it now with{" "}
          <code className="font-mono">pnpm db:seed:plans</code>.
        </Notice>
        </div>
      )}

      {catalogue.orphaned.length > 0 && (
        <div className="mt-4">
        <Notice tone="danger" title="Prices that are no longer in the plan list">
          <p>
            {catalogue.orphaned.map((row) => row.key).join(", ")}{" "}
            {catalogue.orphaned.length === 1 ? "is a price" : "are prices"} the
            plan list (<code className="font-mono">src/plans.ts</code>) no longer
            has. Customers may still be on {catalogue.orphaned.length === 1 ? "it" : "them"},
            so nothing here removes {catalogue.orphaned.length === 1 ? "it" : "them"}.
            Ask a developer to put the plan back as retired
            (<code className="font-mono">isActive: false</code>).
          </p>
        </Notice>
        </div>
      )}

      <div className="mt-6">
        <BillingSync
          configured={stripe !== null}
          unpublished={unpublished}
          mirroredCount={mirrored.length}
        />
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Plans and prices"
          hint="Every price people can be charged, from the plan list. Each needs to be set up here and on Stripe before anyone can buy it."
        />
        <CardBody>
          <Table>
            <THead>
              <TR>
                <TH>Plan</TH>
                <TH>Price</TH>
                <TH>Set up here</TH>
                <TH>On Stripe</TH>
              </TR>
            </THead>
            <TBody>
              {catalogue.rows.map((row) => (
                <TR key={row.key}>
                  <TD>
                    <span className="font-mono text-xs">{row.key}</span>
                    {!row.isActive && (
                      <Badge tone="neutral" className="ml-2">
                        retired
                      </Badge>
                    )}
                  </TD>
                  <TD className="tabular-nums">
                    {formatMinor(row.priceMinor, row.currency)}{" "}
                    {row.interval === "once" ? "once" : row.interval === "year" ? "a year" : row.interval === "month" ? "a month" : `/ ${row.interval}`}
                  </TD>
                  <TD>
                    <Badge tone={row.seeded ? "accent" : "warn"}>
                      {row.seeded ? "Yes" : "Not yet"}
                    </Badge>
                  </TD>
                  <TD>
                    {/* A retired tier is deliberately never published. Creating
                        a Price for something nobody may buy would put it back
                        on sale in the Stripe dashboard. */}
                    <Badge
                      tone={
                        !row.isActive ? "neutral" : row.published ? "accent" : "warn"
                      }
                    >
                      {!row.isActive
                        ? "Retired"
                        : row.published
                          ? "Yes"
                          : "Not yet"}
                    </Badge>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardBody>
      </Card>

      <Card className="mt-6">
        <CardHeader
          title="Who is on a plan"
          hint="Every plan on record here, newest first, and when Stripe last told us about it."
        />
        <CardBody>
          {mirrored.length === 0 ? (
            <p className="text-sm text-ink-muted">
              Nobody is on a plan yet. Someone appears here the moment they
              choose one.
            </p>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>__TENANT_LABEL__</TH>
                  <TH>Plan</TH>
                  <TH>Status</TH>
                  <TH>Renews or ends</TH>
                  <TH>Last heard from Stripe</TH>
                </TR>
              </THead>
              <TBody>
                {mirrored.map((row) => (
                  <TR key={row.id}>
                    <TD>
                      {/* The company's name, to its page and Billing card (create-app 0.48). */}
                      <Link href={`/admin/companies/${row.tenantId}`} className="text-accent underline underline-offset-2">
                        {row.tenantName ?? row.tenantId}
                      </Link>
                    </TD>
                    <TD>
                      <span className="font-mono text-xs">{row.planKey}</span>
                    </TD>
                    <TD>
                      <Badge tone={row.status === "active" ? "accent" : "neutral"}>
                        {STATUS_WORDS[row.status] ?? row.status}
                      </Badge>
                      {row.cancelAtPeriodEnd && (
                        <Badge tone="warn" className="ml-2">
                          Ending
                        </Badge>
                      )}
                    </TD>
                    <TD className="tabular-nums">
                      {row.currentPeriodEnd === null
                        ? "—"
                        : row.currentPeriodEnd.toISOString().slice(0, 10)}
                    </TD>
                    <TD className="tabular-nums">
                      {/* The watermark. A row whose observation is old while
                          Stripe has moved on is exactly what the re-sync above
                          repairs, and this is where that shows. */}
                      {row.lastEventAt === null
                        ? "Never"
                        : `${row.lastEventAt.toISOString().slice(0, 16).replace("T", " ")} UTC`}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardBody>
      </Card>
    </>
  );
}

/** A plan's status as staff say it. */
const STATUS_WORDS: Readonly<Record<string, string>> = {
  trialing: "Free trial",
  active: "Active",
  past_due: "Payment failed",
  unpaid: "Unpaid",
  canceled: "Ended",
  incomplete: "Not paid yet",
  incomplete_expired: "Never paid",
  paused: "Paused",
};

function Header() {
  return (
    <PageHeader
      title="Plans & billing"
      description="The plans and prices people can buy, who is on one, and the two buttons that fix things when this site and Stripe disagree."
    />
  );
}
