/**
 * PHOTO READING, WRITTEN DOWN (create-app 0.45, @adminigloo/estimator 0.8):
 * the glue for a project whose estimator reads customers' photos with a model
 * (`--estimator --ai`).
 *
 * Brought home from adminigloo-studio, whose /estimate demo reads photos on the
 * studio's own key: every photo sent to be read is logged at the route (the
 * ones the rate limit refuses too), today's spend is checked against the
 * budget after each one, and staff get an alert near the budget, at it, and
 * on unusual traffic. The package does the work (`withPhotoRequestLog`,
 * `checkPhotoAlerts`, `photoEstimatesReport`); this module says what the
 * project injects.
 *
 *   src/server/estimator-photo-log.ts   `withEstimatorPhotoLog(handlers)`,
 *                                       in two variants: the wrap, or (no
 *                                       model reads photos) the handlers as
 *                                       they are. The public routes always
 *                                       call it, so no route asks which.
 *   the alerts glue                     alerts-files-emit.ts, on
 *                                       `estimatorReadsPhotos`.
 *   the screens                         the estimator-photos overlays.
 *
 * WHAT IS KEPT, AND FOR HOW LONG (the privacy page says so): when, which
 * product, how it ended, the HTTP status, a network key (the visitor's
 * requester key under that UTC day's random salt, never the address, and
 * "cleared" after its day), Vercel's coarse place (country, region, city), the
 * user agent trimmed, and a bot-like flag. Rows go after 30 days. Never the
 * photo, never anything the visitor typed.
 */
import { companiesMode } from "./tenancy-emit.js";
import { tenantLabel, type Answers } from "./answers.js";

/** A model reads customers' photos here: the estimator with --ai. */
export function estimatorReadsPhotos(answers: Answers): boolean {
  return answers.includeEstimator && answers.includeAi;
}

/** Where the photo-estimates screen is, per mode. */
export function estimatorPhotosPath(answers: Answers): string {
  return companiesMode(answers) ? "/app/estimates/photos" : "/admin/estimator/photos";
}

/** src/server/estimator-photo-log.ts, in the variant these answers need. */
export function renderEstimatorPhotoLog(answers: Answers): string {
  const scope = answers.scope;
  if (!estimatorReadsPhotos(answers)) {
    return `import type { EstimatorHandlers } from "${scope}/estimator";

/**
 * The photo-request log's seam (create-app 0.45). This project was made
 * without --ai, so no model reads a customer's photo and there is nothing to
 * log or to spend: the handlers pass through as they are.
 *
 * With --ai (\`create-adminigloo-app upgrade --set ai=true\`) this file wraps
 * them in ${scope}/estimator's \`withPhotoRequestLog\` instead: every photo sent
 * to be read, written down at the route, with spend alerts and a screen.
 */
export function withEstimatorPhotoLog(handlers: EstimatorHandlers): EstimatorHandlers {
  return handlers;
}
`;
  }
  const companies = companiesMode(answers);
  const alerts = answers.includeNotifications;
  const analytics = answers.includeAnalytics;
  const imports = [
    `import { after } from "next/server";`,
    ...(analytics ? [`import { classifyCrawler } from "${scope}/analytics/crawlers";`] : []),
    `import { clientIpKey, withPhotoRequestLog, type EstimatorHandlers } from "${scope}/estimator";`,
    `import { db } from "@/db";`,
    `import { reportError } from "@/server/error-reporter";`,
    ...(companies ? [] : [`import { ESTIMATOR_TENANT } from "@/server/estimator-staff";`]),
  ];
  const tenant = companies
    ? `    // No tenant here: the package's handler notes the ${tenantLabel(answers).toLowerCase()} it resolved
    // (from the web address or the embed key), and a request refused before
    // it knew one (a cross-site POST) isn't logged.`
    : `    // The one business, for a request the handler refused before it resolved
    // one (a cross-site POST).
    tenantId: ESTIMATOR_TENANT,`;
  const bots = analytics
    ? `
    // A user agent this site's visit counter would count as a bot (an AI
    // crawler, a search engine, a script). A missing one always counts.
    isBotLike: (userAgent) => classifyCrawler(userAgent) !== null,`
    : `
    // Only a missing user agent counts as bot-like here: this project has no
    // website-visits package to classify one (--analytics adds it).`;
  const afterRecord = alerts
    ? `
    // Today's spend against the budget after each row, and an alert when it's
    // near, at it, or the traffic is unusual (src/server/alerts.ts). Loaded on
    // first use: alerts.ts reaches comms and the other glue (13.10).
    afterRecord: async ({ tenantId, at }) => {
      const { alertOnEstimatorPhotos } = await import("@/server/alerts");
      await alertOnEstimatorPhotos(tenantId, at);
    },`
    : `
    // No alerts here (--notifications adds them): the screen shows the spend.`;
  return `${imports.join("\n")}

/**
 * EVERY PHOTO SENT TO BE READ, WRITTEN DOWN (create-app 0.45, ${scope}/estimator
 * 0.8), at the route, so a request the rate limit refuses is logged like the
 * rest: when, which product, how it ended, a network key (the visitor's key
 * under that UTC day's random salt, "cleared" after its day, never the
 * address), Vercel's coarse place, the user agent trimmed, and a bot-like
 * flag. Never the photo, never anything typed. Rows go after 30 days; the
 * estimator cron's \`purgeOrphanPhotos\` clears what a quiet day left.
 *
 * The write runs after the answer has gone (\`after\`), so it never slows a
 * customer down, and a failed write is reported, never the customer's problem.
 * Everything that isn't a photo reading passes straight through.
 *
 * The screen: ${estimatorPhotosPath(answers)}${companies ? ` (each ${tenantLabel(answers).toLowerCase()}'s own)` : ""}.
 */
export function withEstimatorPhotoLog(handlers: EstimatorHandlers): EstimatorHandlers {
  return withPhotoRequestLog(handlers, {
    db,
${tenant}
    // The same key the handler counts a visitor by.
    requesterKey: clientIpKey,${bots}
    defer: (task) => after(task),${afterRecord}
    onError: (error) => {
      void reportError({ error, source: "route", tenantId: null, context: { feature: "estimator", step: "photo-log" } });
    },
  });
}
`;
}
