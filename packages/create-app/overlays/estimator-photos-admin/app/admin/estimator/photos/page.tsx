import Link from "next/link";
import { isDbConfigured } from "__SCOPE__/db";
import { listProducts, photoEstimatesReport } from "__SCOPE__/estimator";
import { PhotoEstimatesReport } from "@/components/estimator/PhotoEstimatesReport";
import { EmptyState, Notice, PageHeader } from "@/components/ui";
import { db } from "@/db";
import { currentPrincipal } from "@/server/auth";
import { ESTIMATOR_TENANT } from "@/server/estimator-staff";
import { loadStaffPermissions } from "@/server/permissions";

export const dynamic = "force-dynamic";

/**
 * PHOTO ESTIMATES (create-app 0.45, __SCOPE__/estimator 0.8): what reading
 * customers' photos has cost today and this week, against the daily budget in
 * Estimate settings, and who has been sending them. Every photo sent to be
 * read is written down at the route (src/server/estimator-photo-log.ts), the
 * ones the rate limit refused too, so a run of requests from one network
 * shows here before it shows on the bill.
 *
 * On the staff key that sees what the work costs (staff.estimates.costs, the
 * one ESTIMATOR_STAFF_KEYS maps `estimator.costs.view` to), checked here
 * because this page reads the database itself. The same numbers are served to the estimator's staff
 * API as GET /api/admin/estimator/v1/admin/photo-requests.
 */
export default async function PhotoEstimatesPage() {
  if (!isDbConfigured(db)) {
    return (
      <>
        <PageHeader title="Photo estimates" />
        <EmptyState title="No database yet, so nothing has been logged">
          <Link href="/setup" className="text-accent underline underline-offset-2">
            /setup
          </Link>{" "}
          lists what is missing.
        </EmptyState>
      </>
    );
  }
  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  // The key itself, as every staff page asks it (the catalog test reads it).
  if (!can?.can("staff.estimates.costs")) {
    return (
      <>
        <PageHeader title="Photo estimates" />
        <Notice tone="warn">Seeing what photo reading costs needs permission to see estimate costs. Ask an administrator.</Notice>
      </>
    );
  }
  const [report, products] = await Promise.all([
    photoEstimatesReport(db, { tenantId: ESTIMATOR_TENANT }),
    listProducts(db, ESTIMATOR_TENANT, { includeInactive: true }),
  ]);
  return (
    <>
      <PageHeader
        title="Photo estimates"
        description="What reading customers' photos has cost, against today's budget, and who has been sending them. The budget is in Estimate settings and resets at midnight UTC."
        actions={
          <Link href="/admin/estimator/settings" className="text-sm text-accent underline underline-offset-2">
            Estimate settings
          </Link>
        }
      />
      <PhotoEstimatesReport report={report} productNames={Object.fromEntries(products.map((product) => [product.id, product.name]))} />
    </>
  );
}
