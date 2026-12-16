import Link from "next/link";
import { isDbConfigured } from "__SCOPE__/db";
import { db } from "@/db";
import { describeAuditEntry, describeAuditTarget } from "@/server/audit-words";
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
 * Audit trail.
 *
 * Read through the tRPC caller rather than by querying `audit_log` here.
 * Reaching for `db` directly from a page skips the rung that authorizes it, and
 * a page is exactly where that gets forgotten — the layout already let you in,
 * so it feels checked.
 *
 * Sensitive reads have their own filter because "who looked at customer data"
 * is the question a compliance review actually asks, and it is a small slice of
 * a very large table with a partial index behind it.
 *
 * Each row is rendered in plain words first (src/server/audit-words.ts), with
 * the raw action key, target id and metadata behind a disclosure: the person
 * running the site reads the sentence, and whoever needs the exact value still
 * has it.
 */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isDbConfigured(db)) return <NotConfigured />;

  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  if (!can?.can("staff.audit.view")) {
    return (
      <>
        <PageHeader title="Audit log" />
        <Notice tone="warn">You do not have permission to view the audit log.</Notice>
      </>
    );
  }

  const sensitiveOnly = (await searchParams).sensitive === "1";
  const { entries } = await (await api()).admin.recentAudit({
    limit: 100,
    sensitiveOnly,
  });

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Who changed what, newest first. Rows are written as things happen and are never edited or removed, so what you read here is what happened."
      />

      {/* Links, not buttons: the filter is in the URL, so it survives a reload,
          a bookmark and a paste into a compliance ticket. */}
      <div role="group" aria-label="Filter" className="mb-4 flex gap-1">
        <FilterLink href="/admin/audit" active={!sensitiveOnly}>
          Everything
        </FilterLink>
        <FilterLink href="/admin/audit?sensitive=1" active={sensitiveOnly}>
          Sensitive access only
        </FilterLink>
      </div>

      {entries.length === 0 ? (
        <EmptyState title={sensitiveOnly ? "No sensitive access recorded" : "Nothing recorded yet"}>
          {sensitiveOnly
            ? "Nobody has done anything recorded as sensitive access yet: giving someone a staff role or an extra permission, handing a __TENANT_LABEL_LOWER__ to a new owner, or signing in as someone else."
            : "A row is written the moment someone changes a role, a permission, a __TENANT_LABEL_LOWER__ or a person's name."}
        </EmptyState>
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH className="w-44">When</TH>
                <TH>Who</TH>
                <TH>What happened</TH>
                <TH>Details</TH>
              </TR>
            </THead>
            <TBody>
              {entries.map((entry) => {
                const words = describeAuditEntry(entry);
                const target = describeAuditTarget(entry);
                return (
                  <TR key={String(entry.id)}>
                    <TD className="whitespace-nowrap font-mono text-xs text-ink-muted">
                      {entry.createdAt.toISOString().replace("T", " ").slice(0, 19)}
                    </TD>
                    <TD>
                      {/* The audit tables carry no foreign keys, so the join misses
                          for a deleted user. Showing the raw id is the honest answer;
                          showing nothing would make the row look actorless. */}
                      <span className="text-ink">
                        {entry.actorName ?? entry.actorEmail ?? entry.actorUserId ?? "The site itself"}
                      </span>
                      {entry.actorImpersonatedBy && (
                        <span className="mt-0.5 block text-xs text-danger">
                          while {entry.actorImpersonatedBy} was signed in as them
                        </span>
                      )}
                    </TD>
                    <TD>
                      <span className="text-ink">{entry.label}</span>
                      {entry.isSensitive && (
                        <Badge tone="danger" className="ml-2" title="Recorded as sensitive access">
                          Sensitive
                        </Badge>
                      )}
                      {words && <span className="mt-0.5 block text-sm text-ink-muted">{words}</span>}
                    </TD>
                    <TD className="text-sm text-ink-muted">
                      {target && <span className="block">{target}</span>}
                      <RawDetail entry={entry} />
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}
    </>
  );
}

function FilterLink({
  href,
  active,
  children,
}: {
  readonly href: string;
  readonly active: boolean;
  readonly children: string;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={cx(
        "rounded-[--radius-card] px-2.5 py-1 text-sm no-underline",
        active
          ? "bg-accent-soft font-medium text-accent"
          : "text-ink-muted hover:bg-surface hover:text-ink",
      )}
    >
      {children}
    </Link>
  );
}

/**
 * The row as it was written: action key, target type and id, metadata.
 *
 * A native <details>, so it works from a server component with no script and
 * stays closed until someone wants it. `metadata` is `jsonb`, so it is
 * `unknown` and stays that way: casting it to a shape would be a lie, because
 * the column holds whatever the action that wrote it put there, including rows
 * written by a version of the code that no longer exists.
 */
function RawDetail({
  entry,
}: {
  readonly entry: {
    readonly action: string;
    readonly resourceType: string | null;
    readonly resourceId: string | null;
    readonly metadata: unknown;
  };
}) {
  const json = entry.metadata === null ? null : JSON.stringify(entry.metadata, null, 1);
  return (
    <details className="mt-0.5">
      <summary className="cursor-pointer text-xs text-ink-muted hover:text-ink">Raw detail</summary>
      <dl className="mt-1 space-y-0.5 break-all font-mono text-xs text-ink-muted">
        <div>
          <dt className="sr-only">Action key</dt>
          <dd>{entry.action}</dd>
        </div>
        {entry.resourceType && (
          <div>
            <dt className="sr-only">Target</dt>
            <dd>
              {entry.resourceType} {entry.resourceId ?? ""}
            </dd>
          </div>
        )}
        {json && (
          <div>
            <dt className="sr-only">Metadata</dt>
            <dd>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap">{json}</pre>
            </dd>
          </div>
        )}
      </dl>
    </details>
  );
}

function NotConfigured() {
  return (
    <>
      <PageHeader title="Audit log" />
      <EmptyState title="No database yet, so there is no trail to read">
        <Link href="/setup" className="text-accent underline underline-offset-2">
          /setup
        </Link>{" "}
        lists what is missing; set <code className="font-mono">DATABASE_URL</code>{" "}
        and run <code className="font-mono">pnpm db:migrate</code>.
      </EmptyState>
    </>
  );
}
