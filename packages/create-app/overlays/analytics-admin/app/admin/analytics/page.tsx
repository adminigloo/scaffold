import { isDbConfigured } from "__SCOPE__/db";
import { lastDays } from "__SCOPE__/analytics";
import { MarketReadiness } from "__SCOPE__/analytics/dashboard";
import { db } from "@/db";
import { analytics, ANALYTICS_SALT_ZONE, SITE_ANALYTICS } from "@/server/website";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";
import { EmptyState, Notice, PageHeader } from "@/components/ui";
import { WebsitePage } from "@/components/WebsitePage";

export const dynamic = "force-dynamic";

/**
 * THIS SITE'S OWN website numbers (Tenancy 2b-4a): who visits it, from where
 * (search, AI assistants by name, other sites), the pages they read, the AI
 * crawlers that read them — with this site's staff left out — its websites
 * with the line to paste, and who else is left out.
 *
 * Above all that, the "ready to market" checklist (0.7): section 0 of the
 * SEO & AEO report, read with the same 30 days. It ships with `expected`,
 * `adTags` and `searchConsole` left out — the kit has no orders, sign-ups,
 * pixel IDs or Search Console status of its own to offer here — so those
 * lines sit out (or show "manual") until a project wires its own: once
 * commerce/sign-ups exist, pass `expected: { purchase: <paid orders>,
 * sign_up: <new accounts> }`; once ad tags or @adminigloo/search-console are
 * installed, pass `adTags`/`searchConsole` the same way.
 *
 * The packages' own screens over this site's routes (/api/admin/analytics and
 * /api/admin/audience). The page checks the staff key first so someone
 * without it gets a sentence; the routes check again on every call.
 */
export default async function AnalyticsPage() {
  if (!isDbConfigured(db)) {
    return (
      <>
        <PageHeader title="Website visits" />
        <EmptyState title="No database yet">
          Website visits are kept in this site&rsquo;s own database. Set DATABASE_URL and run the migrations.
        </EmptyState>
      </>
    );
  }
  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  if (!can?.can("staff.analytics.view")) {
    return (
      <>
        <PageHeader title="Website visits" />
        <Notice tone="warn">You don&rsquo;t have permission to see this site&rsquo;s visits.</Notice>
      </>
    );
  }
  const readiness = await analytics.getMarketReadiness({
    tenantId: SITE_ANALYTICS,
    ...lastDays(30, new Date(), ANALYTICS_SALT_ZONE),
    timeZone: ANALYTICS_SALT_ZONE,
  });
  return (
    <>
      <PageHeader
        title="Website visits"
        description="Who visits this site and where they came from. Your staff's visits are left out; nothing here uses cookies."
      />
      <MarketReadiness report={readiness} />
      <WebsitePage baseUrl="/api/admin/analytics" audienceBaseUrl={can.can("staff.audience.manage") ? "/api/admin/audience" : null} />
    </>
  );
}
