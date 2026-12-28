import type { Metadata } from "next";
import { isDbConfigured } from "__SCOPE__/db";
import { publicConfigFor, type PublicConfig } from "__SCOPE__/estimator";
import { EstimateTool } from "__SCOPE__/estimator-widget";
import { estimatorWidgetCss } from "__SCOPE__/estimator-widget/styles";
import { db } from "@/db";
import { metadataFor } from "@/seo";
import { reportEstimatorError } from "@/server/estimator";
import { ESTIMATE_BOOK_VISIT_HREF } from "@/server/estimator-features";
import { ESTIMATOR_EMAILS_ENABLED } from "@/server/estimator-notify";
import { estimatorPhotoStore, estimatorTakeoff } from "@/server/estimator-services";
import { ESTIMATOR_TENANT } from "@/server/estimator-staff";

export const metadata: Metadata = metadataFor({
  path: "/estimate",
  title: "Instant estimate",
  description: "A real price in a minute, before anyone drives out — from our own price book, for what you can count or measure.",
});

// The price book is read for each visit (below), never baked in at build time.
export const dynamic = "force-dynamic";

/**
 * The instant estimate: a customer picks what they need, answers what they
 * know — how many steps go up to the door, the height of one step if they
 * measured it, a width and a length — and sees a live price from the
 * business's own price book, with the working shown in plain words. Every
 * number is worked out by __SCOPE__/estimator's code on the server; the page
 * shows what the server sends.
 *
 * Everything on it is __SCOPE__/estimator-widget's <EstimateTool>, talking to
 * /api/estimator:
 *
 *   - A PHOTO is optional. With file storage it is kept with the estimate, so
 *     the business sees the steps before anybody drives out; with --ai a model
 *     reports what it SEES (how many steps, how tall they look) and the count
 *     is filled in for the customer to check. The browser shrinks the photo
 *     to 768 px before it is sent.
 *   - SAVING files a lead in /admin/estimates and, with email, sends the
 *     office a new-lead email and the customer a copy.
 *   - "Book a visit to measure" appears after saving when this project has
 *     scheduling (ESTIMATE_BOOK_VISIT_HREF).
 *
 * Until the owner builds the price book (/admin/estimator), the page says the
 * estimator isn't set up yet — nothing is priced from a list the business
 * didn't write. The business's name, brand colour and products come from
 * Estimate settings and the price book, not from this file. Restyle the page
 * around the card freely; the card follows the site's light or dark theme by
 * itself.
 *
 * READY IN THE FIRST HTML (create-app 0.45, estimator 0.8, estimator-widget
 * 0.9). The server reads the same config `GET /api/estimator/v1/config` would
 * answer (`publicConfigFor`, with the options the route gives the handler) and
 * hands it to the widget, so the title, the first question and "Add a photo"
 * arrive with the page instead of a grey loading card. The widget's title is
 * the page's <h1> (`headingLevel={1}`), shown while it loads, when it's closed
 * and when it fails too, so search engines and screen readers always find it.
 * Without a database (a build, CI) or when the read fails, the widget loads
 * its own config as before. The stylesheet is rendered here too, from the
 * server-safe /styles entry, so the card doesn't shift when the widget mounts
 * (it never adds a second `aiew-styles` tag).
 */
export default async function EstimatePage() {
  const config = await readyConfig();
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6 sm:py-16">
      <style id="aiew-styles">{estimatorWidgetCss()}</style>
      <EstimateTool
        baseUrl="/api/estimator"
        bookHref={ESTIMATE_BOOK_VISIT_HREF}
        headingLevel={1}
        config={config ?? undefined}
        // Read for this very request, and the widget's price and save are
        // checked by the server anyway, so it doesn't ask for it again.
        revalidate={config ? false : undefined}
      />
    </main>
  );
}

/** The business's public config for this request, or null: no database yet, or the read failed (reported). */
async function readyConfig(): Promise<PublicConfig | null> {
  if (!isDbConfigured(db)) return null;
  try {
    return await publicConfigFor(db, ESTIMATOR_TENANT, {
      photoStore: estimatorPhotoStore,
      takeoff: estimatorTakeoff,
      emailsEnabled: ESTIMATOR_EMAILS_ENABLED,
    });
  } catch (error) {
    reportEstimatorError(error, { tenantId: ESTIMATOR_TENANT, route: "page:/estimate" });
    return null;
  }
}
