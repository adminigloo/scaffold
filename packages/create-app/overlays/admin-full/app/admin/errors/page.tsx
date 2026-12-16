import Link from "next/link";
import { isDbConfigured } from "__SCOPE__/db";
import { ResolveErrorButton } from "@/components/admin/ResolveErrorButton";
import { db } from "@/db";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";
import { api } from "@/trpc/server";
import {
  Badge,
  Card,
  EmptyState,
  Notice,
  PageHeader,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  cx,
} from "@/components/ui";

/**
 * One row per distinct bug, not one per occurrence.
 *
 * That is a property of how errors are WRITTEN — an upsert on the fingerprint —
 * not of how they are read here. A plain insert per occurrence turns one bad
 * deploy into millions of rows and pushes every other bug off the first page,
 * so if this list ever grows a hundred copies of the same message, the reporter
 * is what to fix.
 *
 * The same upsert clears `resolved_at` on a repeat, which is what makes the
 * Resolve button safe to press: a bug marked fixed that fires again comes back
 * to the top of the list on its own.
 *
 * Gated on `staff.audit.view`: stack traces and error context routinely contain
 * customer data, so this is the same privilege as reading the audit log rather
 * than a lesser one. Resolving is on the same key (`admin.resolveError`).
 */
export default async function ErrorsPage() {
  if (!isDbConfigured(db)) return <NotConfigured />;

  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  if (!can?.can("staff.audit.view")) {
    return (
      <>
        <PageHeader title="Errors" />
        <Notice tone="warn">You do not have permission to view errors.</Notice>
      </>
    );
  }

  const { errors } = await (await api()).admin.recentErrors({ limit: 100 });

  return (
    <>
      <PageHeader
        title="Errors"
        description="Every problem the site has caught, one row per distinct error, unresolved first; the count is how many times it has happened."
      />

      {errors.length === 0 ? (
        <EmptyState title="Nothing has gone wrong">
          When the site catches a problem it lands here, with how many times it
          has happened and when it was last seen.
        </EmptyState>
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH className="w-20">Count</TH>
                <TH>Error</TH>
                <TH className="w-40">Source</TH>
                <TH className="w-44">Last seen</TH>
                <TH className="w-32">
                  <span className="sr-only">Resolve</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {errors.map((row) => (
                <TR key={String(row.id)}>
                  <TD
                    className={cx(
                      "tabular-nums",
                      row.resolvedAt ? "text-ink-muted" : "text-ink",
                      row.occurrences > 1 && !row.resolvedAt && "font-semibold",
                    )}
                  >
                    {row.occurrences.toLocaleString("en-US")}
                  </TD>
                  <TD className="min-w-0">
                    <span className={row.resolvedAt ? "text-ink-muted" : "text-ink"}>
                      {row.message}
                    </span>
                    {row.resolvedAt && (
                      <Badge tone="ok" className="ml-2">
                        Resolved {day(row.resolvedAt)}
                      </Badge>
                    )}
                    {row.resolvedAt ? (
                      <span className="mt-0.5 block text-xs text-ink-muted">
                        Comes back as unresolved on its own if it happens again.
                      </span>
                    ) : (
                      <span className="mt-0.5 block break-all font-mono text-xs text-ink-muted">
                        {row.fingerprint} · first seen {day(row.firstSeenAt)}
                      </span>
                    )}
                  </TD>
                  <TD className="text-ink-muted">{row.source ?? "—"}</TD>
                  <TD className="whitespace-nowrap font-mono text-xs text-ink-muted">
                    {row.lastSeenAt.toISOString().replace("T", " ").slice(0, 19)}
                  </TD>
                  <TD>
                    {!row.resolvedAt && (
                      <ResolveErrorButton id={String(row.id)} label={row.message.slice(0, 80)} />
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </>
  );
}

/** A calendar day, as the rest of the row's dates are written. */
function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function NotConfigured() {
  return (
    <>
      <PageHeader title="Errors" />
      <EmptyState title="No database yet, so nothing has been recorded">
        <Link href="/setup" className="text-accent underline underline-offset-2">
          /setup
        </Link>{" "}
        lists what is missing; set <code className="font-mono">DATABASE_URL</code>{" "}
        and run <code className="font-mono">pnpm db:migrate</code>.
      </EmptyState>
    </>
  );
}
