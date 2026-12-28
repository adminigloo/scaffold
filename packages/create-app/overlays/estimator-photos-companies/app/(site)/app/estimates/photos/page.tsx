import Link from "next/link";
import { listProducts, photoEstimatesReport } from "__SCOPE__/estimator";
import { CompanyGate } from "@/components/CompanyGate";
import { PhotoEstimatesReport } from "@/components/estimator/PhotoEstimatesReport";
import { PageHeader, WORK_MAIN } from "@/components/ui";
import { db } from "@/db";
import { ESTIMATOR_AI_CEILING_CENTS } from "@/server/estimator-config";

export const dynamic = "force-dynamic";

/**
 * PHOTO ESTIMATES (create-app 0.45, __SCOPE__/estimator 0.8): what reading
 * this __TENANT_LABEL_LOWER__'s customers' photos has cost today and this week, against
 * its daily budget (Estimate settings, under the site's ceiling), and who has
 * been sending them. Every photo sent to be read is written down at the route
 * (src/server/estimator-photo-log.ts), the ones the rate limit refused too.
 *
 * On `estimator.costs.view`, the role permission that sees what the work
 * costs. Only this __TENANT_LABEL_LOWER__'s rows: the gate hands over the
 * __TENANT_LABEL_LOWER__ the session chose, never one from the URL. The same
 * numbers are served to its staff API as
 * GET /api/app/{id}/estimator/v1/admin/photo-requests.
 */
export default async function CompanyPhotoEstimatesPage() {
  return (
    <CompanyGate path="/app/estimates/photos" permission="estimator.costs.view">
      {async ({ company }) => {
        const [report, products] = await Promise.all([
          photoEstimatesReport(db, { tenantId: company.id, aiBudgetCeilingCents: ESTIMATOR_AI_CEILING_CENTS }),
          listProducts(db, company.id, { includeInactive: true }),
        ]);
        return (
          <main className={WORK_MAIN}>
            <PageHeader
              title="Photo estimates"
              description="What reading your customers' photos has cost, against today's budget, and who has been sending them. The budget is in Estimate settings and resets at midnight UTC."
              actions={
                <Link href="/app/estimates/settings" className="text-sm text-accent underline underline-offset-2">
                  Estimate settings
                </Link>
              }
            />
            <PhotoEstimatesReport report={report} productNames={Object.fromEntries(products.map((product) => [product.id, product.name]))} />
          </main>
        );
      }}
    </CompanyGate>
  );
}
