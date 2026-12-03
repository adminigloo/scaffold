import Link from "next/link";
import { isDbConfigured } from "__SCOPE__/db";
import { ErrorsScreen } from "@/components/admin/ErrorsScreen";
import { db } from "@/db";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";
import { EmptyState, Notice, PageHeader } from "@/components/ui";

/**
 * One row per distinct bug, not one row per occurrence.
 *
 * That is a property of how errors are WRITTEN — an upsert on the fingerprint —
 * not of how they are read here. A plain insert per occurrence turns one bad
 * deploy into millions of rows and pushes every other bug off the first page,
 * so if this list ever grows a hundred copies of the same message, the reporter
 * is what to fix.
 *
 * `ErrorsScreen` (`@adminigloo/observability/admin`'s `ErrorList` /
 * `ErrorDetail`, wired to `admin.recentErrors` and `admin.setErrorResolved`)
 * does the filtering, the detail panel and Resolve/Reopen; this page only
 * resolves who is looking and hands one boolean down, the same split every
 * other admin screen here uses.
 *
 * Gated on `staff.audit.view`: stack traces and error context routinely contain
 * customer data, so this is the same privilege as reading the audit log rather
 * than a lesser one. There is no separate "manage" key — resolving a bug is
 * gated identically to seeing it, because `admin.setErrorResolved` checks the
 * same permission `admin.recentErrors` does.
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

  return (
    <>
      <PageHeader
        title="Errors"
        description="Open first by default. The occurrence count is the triage signal — it is what separates a bug that fired once from one firing every second, and it exists only because repeated errors increment a row instead of inserting a new one."
      />
      {/* Already proven true by the check above — there is no separate "manage"
          key, so this is always on. `canManage` stays an explicit prop anyway,
          matching every other admin screen's "server resolves it, client only
          presents it" split, rather than `ErrorsScreen` assuming it can act
          just because it rendered. */}
      <ErrorsScreen canManage />
    </>
  );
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
