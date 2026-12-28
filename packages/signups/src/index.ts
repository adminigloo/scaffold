/**
 * @adminigloo/signups — visitor email sign-ups: the form's server function, the
 * suppression list a public form can never switch back on, the signed
 * unsubscribe link, and the admin count/list/CSV export.
 *
 * NOT `@adminigloo/audience`. That package excludes staff/tester/automation
 * traffic from analytics — a different "audience" entirely. This package
 * collects a visitor's own opt-in to a mailing list.
 *
 *   const signups = createSignups({ db, sources: ["home", "blog"], sendWelcome, afterResponse: after });
 *   await signups.signUp({ email, source: "home", website });
 *
 * Modules: `./signup` (this file's `createSignups`), `./suppression`
 * (`isSuppressed`/`suppress`, the single source of truth an unsubscribe
 * writes and a bulk send should check), `./unsubscribe` (the RFC 8058
 * handler), `./tokens` (the signed link), `./normalize`. Tables are on
 * `./schema`; the admin data on `./admin`; the React form and the small
 * admin screen on `./ui`.
 */

export { normalizeEmail, emailDomain } from "./normalize.js";

export {
  MIN_SECRET_LENGTH as UNSUBSCRIBE_SECRET_MIN_LENGTH,
  assertUnsubscribeSecret,
  oneClickUnsubscribeHeaders,
  readUnsubscribeToken,
  signUnsubscribeToken,
} from "./tokens.js";

export { isSuppressed, suppress } from "./suppression.js";
export type { SignupsDb, SuppressInput } from "./suppression.js";

export { MAX_EMAIL_LENGTH, MAX_SOURCE_PATH_LENGTH, createSignups, signupInputSchema } from "./signup.js";
export type {
  CreateSignupsOptions,
  SignupErrorInfo,
  SignupEvent,
  SignupInput,
  SignupRateLimitDecision,
  SignupRateLimitInfo,
  SignupResult,
  Signups,
} from "./signup.js";

export { createUnsubscribeHandlers } from "./unsubscribe.js";
export type { CreateUnsubscribeHandlersOptions, UnsubscribeHandlers } from "./unsubscribe.js";

// `defineSignupTables` and the two table objects are imported where they're
// used (`./signup.js`, `./suppression.js`) rather than re-exported again from
// here; `@adminigloo/signups/schema` is its own entry (`exports` below) for a
// host whose drizzle-kit config only wants the table definitions. Types
// erase at compile time, so they're repeated here for convenience.
export type { DefineSignupTablesOptions, SignupTables, SuppressionMethod, SuppressionReason } from "./schema.js";

