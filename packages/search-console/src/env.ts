/**
 * The three env vars the Search Console pull needs, in one file with NO
 * IMPORTS — so a "not connected" message can show them from a client
 * component.
 *
 * An earlier app hit this the hard way (2026-12-03): its admin SEO page
 * imported these names from the ingest service, which also imports the
 * database client. That pulled the database client into the browser bundle
 * and crashed the page on load. Keep this file import-free and nothing you
 * add to it will ever repeat that — a test in this package (`env.test.ts`)
 * parses this file's own source and fails if an `import` ever lands here.
 *
 * Only the server has real values for these. `missingEnv()` reads
 * `process.env` by default, which does the right thing when called from a
 * server component, a route handler or a tRPC procedure; call it there and
 * pass the result down as a prop (the way that app's `GscNotConnected` component
 * does), rather than calling it directly inside a client component.
 */

/** A service account with no project roles, added to Search Console as a Restricted user. */
export const GSC_SERVICE_ACCOUNT_EMAIL = "GSC_SERVICE_ACCOUNT_EMAIL";

/**
 * The service account's private key. Vercel (and most hosts) flatten real
 * newlines into the two characters `\n` when you paste a multi-line value
 * into one env var field — `normalizePrivateKey` in `../config.js` turns
 * them back into real newlines before the key is used. A key pasted with
 * real newlines already in it passes through untouched.
 */
export const GSC_PRIVATE_KEY = "GSC_PRIVATE_KEY";

/** The Search Console property, e.g. `sc-domain:example.com` for a Domain property. */
export const GSC_PROPERTY = "GSC_PROPERTY";

/** All three, in the order a "what's missing" list should show them. */
export const GSC_ENV_VARS = [GSC_SERVICE_ACCOUNT_EMAIL, GSC_PRIVATE_KEY, GSC_PROPERTY] as const;

export type GscEnvVar = (typeof GSC_ENV_VARS)[number];

/**
 * Names whichever of the three env vars are unset (empty string counts as
 * unset). Reads `process.env` when no `env` is given — safe to call on the
 * server, including from this same import-free module. Pass an explicit
 * `env` object from a test, or from anywhere `process.env` isn't the right
 * source.
 */
export function missingEnv(env?: Record<string, string | undefined>): GscEnvVar[] {
  const source = env ?? (typeof process !== "undefined" ? process.env : undefined) ?? {};
  return GSC_ENV_VARS.filter((name) => !source[name]);
}
