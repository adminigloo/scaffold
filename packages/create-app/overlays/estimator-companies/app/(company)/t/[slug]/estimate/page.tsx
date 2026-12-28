import type { Metadata } from "next";
import { publicConfigFor, type PublicConfig } from "__SCOPE__/estimator";
import { EstimateTool } from "__SCOPE__/estimator-widget";
import { estimatorWidgetCss } from "__SCOPE__/estimator-widget/styles";
import { findPublicCompany, PublicCompanyGate, publicCompanyMetadata } from "@/components/PublicCompanyGate";
import { db } from "@/db";
import { estimatorCompany, reportEstimatorError } from "@/server/estimator";
import { ESTIMATOR_AI_CEILING_CENTS } from "@/server/estimator-config";
import { estimateBookHref } from "@/server/estimator-features";
import { ESTIMATOR_EMAILS_ENABLED } from "@/server/estimator-notify";
import { estimatorPhotoStore, estimatorTakeoff } from "@/server/estimator-services";

/**
 * The tab title and link preview are the __TENANT_LABEL_LOWER__'s: "Instant estimate · {name}" (review
 * T2A-BO-01), never this site's name. In search, `publicCompanyMetadata` decides: kept out unless the project
 * was made with --seo, and then only while the __TENANT_LABEL_LOWER__ is taking requests.
 */
export async function generateMetadata({ params }: { readonly params: Promise<{ readonly slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return publicCompanyMetadata(slug, "Instant estimate", { path: "/estimate" });
}

export const dynamic = "force-dynamic";

/**
 * A company's instant estimate (Tenancy 2a): a customer picks what they need,
 * answers what they know, and sees a live price from THE COMPANY'S price book,
 * with the working shown in plain words. Every number is worked out on the
 * server by the package's code; the page shows what the server sends.
 *
 * Headed by the company's name, logo and colour (<PublicCompanyGate>); a
 * suspended company's page says it isn't taking requests, with no form. Until
 * the company has built its price book and saved its estimate settings once,
 * the page says the estimator isn't set up yet.
 *
 * Saving files a lead in the company's /app/estimates and, with email, sends
 * the company's office a notice and the customer a copy — from the company.
 * "Book a visit to measure" appears when this project has scheduling
 * (`estimateBookHref`).
 *
 * READY IN THE FIRST HTML (create-app 0.45, estimator 0.8, estimator-widget
 * 0.9): the server reads the __TENANT_LABEL_LOWER__'s config as its route would answer it
 * (`publicConfigFor`, with the route's options) and hands it to the widget,
 * so the title, the first question and "Add a photo" arrive with the page. The
 * widget's title is the page's <h1> (`headingLevel={1}`; the bar above it has
 * none), shown while it loads, closed or failed too. If the read fails, the
 * widget loads its own config as before. The stylesheet is rendered here from
 * the server-safe /styles entry, so the card doesn't shift when the widget
 * mounts (it never adds a second `aiew-styles` tag).
 */
export default async function CompanyEstimatePage({ params }: { readonly params: Promise<{ readonly slug: string }> }) {
  const { slug } = await params;
  return (
    <PublicCompanyGate slug={slug} path="/estimate">
      {async (company) => {
        const config = await readyConfig(slug);
        return (
          <>
            <style id="aiew-styles">{estimatorWidgetCss()}</style>
            <EstimateTool
              baseUrl={`/api/t/${company.slug}/estimator`}
              bookHref={estimateBookHref(company.publicPath)}
              accentColor={company.brandColor}
              headingLevel={1}
              config={config ?? undefined}
              // Read for this very request, and the widget's price and save
              // are checked by the server anyway, so it doesn't ask again.
              revalidate={config ? false : undefined}
            />
          </>
        );
      }}
    </PublicCompanyGate>
  );
}

/**
 * The __TENANT_LABEL_LOWER__'s public config for this request, or null when the read failed
 * (reported). The gate already turned away a suspended or closed one, and its
 * lookup is cached for the render, so this costs no second lookup.
 */
async function readyConfig(slug: string): Promise<PublicConfig | null> {
  const found = await findPublicCompany(slug);
  if (!found) return null;
  const tenantId = found.company.id;
  try {
    return await publicConfigFor(db, tenantId, {
      company: estimatorCompany,
      aiBudgetCeilingCents: ESTIMATOR_AI_CEILING_CENTS,
      photoStore: estimatorPhotoStore,
      takeoff: estimatorTakeoff,
      emailsEnabled: ESTIMATOR_EMAILS_ENABLED,
    });
  } catch (error) {
    reportEstimatorError(error, { tenantId, route: "page:/t/[slug]/estimate" });
    return null;
  }
}
