import { eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { emailDomain } from "./normalize.js";
import { defineSignupTables, type SignupTables } from "./schema.js";
import { isSuppressed, type SignupsDb } from "./suppression.js";

export const MAX_EMAIL_LENGTH = 254;
export const MAX_SOURCE_PATH_LENGTH = 200;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What the form sends. `email` is trimmed and lower-cased by the schema
 * itself (not left to the caller), so every path below already has the
 * normalized form. `website` is the honeypot — a field real visitors never
 * see or reach; see `./ui.tsx`.
 */
export const signupInputSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(MAX_EMAIL_LENGTH, "Enter a valid email address.")
    .email("Enter a valid email address."),
  source: z.string().trim().min(1).max(64),
  sourcePath: z.string().trim().max(MAX_SOURCE_PATH_LENGTH).optional().nullable(),
  website: z.string().max(500).optional(),
});
export type SignupInput = z.infer<typeof signupInputSchema>;

export type SignupResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: "invalid" | "unknown_source" | "rate_limited" | "failed";
      readonly error: string;
      readonly retryAfterSeconds?: number;
    };

export interface SignupRateLimitInfo {
  readonly source: string;
  /** Best-effort; the caller resolves this from its own request (e.g. the last `x-forwarded-for` entry) and passes it through `signUp`'s second argument. */
  readonly ip: string | null;
}

export interface SignupRateLimitDecision {
  readonly ok: boolean;
  /** Seconds until the caller may retry; the UI can show this. */
  readonly retryAfterSeconds?: number;
  /** The sentence the visitor reads. Default: a generic "too many" message. */
  readonly message?: string;
}

/** Fired after the response, never before — see `createSignups`'s `afterResponse`. */
export interface SignupEvent {
  readonly type: "signup.created" | "signup.welcomed";
  readonly source: string;
  readonly sourcePath: string | null;
}

/** Logged by name/code and the address's DOMAIN ONLY — never the address itself. */
export interface SignupErrorInfo {
  readonly step: "store" | "send" | "event";
  readonly name: string;
  readonly code: string | null;
  readonly emailDomain: string | null;
}

export interface CreateSignupsOptions {
  readonly db: SignupsDb;
  readonly tables?: SignupTables;
  /**
   * Which `source` values this app's forms may send. A value not in this
   * list is refused (`unknown_source`) rather than stored — this is a
   * configuration guard, not a secret: an app wires one `<SignupForm
   * source="...">` per place it appears, so a form's own source is always on
   * the list it ships with.
   */
  readonly sources: readonly string[];
  /**
   * Throttles sign-ups, keyed however the host likes (usually by IP).
   * OPTIONAL and a no-op when omitted — LEAVE IT UNSET ONLY ON PURPOSE. The
   * kit ships no rate-limit package of its own; an anonymous form with
   * nothing here can be used to mint unlimited rows and unlimited welcome
   * sends. Wire a real one (Upstash, Vercel KV, even an in-memory counter
   * for a low-traffic site) before this goes live.
   */
  readonly rateLimit?: (info: SignupRateLimitInfo) => Promise<SignupRateLimitDecision> | SignupRateLimitDecision;
  /**
   * Sends the welcome / lead-magnet email for a sign-up that isn't
   * suppressed. Runs through `afterResponse`, never awaited by `signUp`
   * itself, so a slow or failing send can never slow down or fail the
   * visitor's answer.
   */
  readonly sendWelcome?: (input: { readonly email: string; readonly source: string; readonly sourcePath: string | null }) => void | Promise<void>;
  /** A funnel/analytics event, same timing as `sendWelcome`. */
  readonly onEvent?: (event: SignupEvent) => void | Promise<void>;
  /**
   * Runs work after the response has already gone to the browser. Pass
   * Next's `after` (from `"next/server"`) straight through. Omitted: the
   * work still runs — awaited inline, before `signUp` returns — which is
   * correct but slower, the same "synchronous fallback" a consumer app's
   * `signUpForChecklist` falls back to where `after()` has no request to
   * run after (a cron job, a script, a non-Next host).
   */
  readonly afterResponse?: (run: () => void | Promise<void>) => void;
  readonly now?: () => Date;
  readonly onError?: (info: SignupErrorInfo) => void;
}

export interface Signups {
  /**
   * `context.ip` is for the rate limiter only; it is never stored or logged
   * by this package. The answer is the SAME shape whether the address was
   * brand new, already on the list, already suppressed, or the honeypot
   * tripped — see the module comment above `signUp`'s implementation.
   */
  signUp(input: SignupInput, context?: { readonly ip?: string | null }): Promise<SignupResult>;
}

/** A Postgres SQLSTATE (five digits or capitals) — the only part of a database error safe to keep. */
const SQLSTATE = /^[0-9A-Z]{5}$/;

function sqlStateOf(error: unknown): string | null {
  for (const candidate of [error, error instanceof Error ? error.cause : undefined]) {
    const code = (candidate as { readonly code?: unknown } | null | undefined)?.code;
    if (typeof code === "string" && SQLSTATE.test(code)) return code;
  }
  return null;
}

function errorInfo(step: SignupErrorInfo["step"], error: unknown, email: string): SignupErrorInfo {
  return {
    step,
    name: error instanceof Error ? error.name : typeof error,
    code: sqlStateOf(error),
    emailDomain: emailDomain(email),
  };
}

const DEFAULT_RATE_LIMITED_MESSAGE = "Too many sign-ups just now. Please try again in a few minutes.";
const GENERIC_FAILURE = "We couldn't add you just now. Please try again in a moment.";

/**
 * The visitor email sign-up server function — the "lead magnet" form's
 * action. In order:
 *
 *   1. zod (address, source, optional page path).
 *   2. The honeypot: a filled `website` gets the SAME success, with no read,
 *      write or send at all.
 *   3. The source allow-list.
 *   4. The rate limit (if wired).
 *   5. The store, as ONE atomic statement (`upsertSubscriber`): insert, or
 *      on conflict update `lastSignedUpAt` ONLY WHEN the existing row's own
 *      `lastSignedUpAt` is already a day stale. `RETURNING (xmax = 0)` is
 *      Postgres' own atomic "did this statement just insert or just update"
 *      answer (two earlier apps' own
 *      `onConflictDoNothing`/`onConflictDoUpdate` rule); the conditional
 *      `WHERE` on the conflict action makes "and is it stale enough to
 *      welcome again" equally atomic, in the SAME statement, so two
 *      requests racing for the same address — brand new, or a day stale —
 *      can never both decide to send the welcome. (Not atomic: pay for a
 *      row and read it back first, which is what a separate, honest earlier
 *      draft of this function did; a true `Promise.all` double submit for
 *      the same address could then have both reads land before either
 *      write and both decide "yes, welcome".)
 *   6. `isSuppressed` — an address on the list is written to (so the answer
 *      stays identical) but NEVER sent to and NEVER credited with an event.
 *   7. The send and the event, through `afterResponse`.
 *
 * THE ADDRESS NEVER REACHES `onError`. A store or send failure is reported
 * by its error name and Postgres SQLSTATE (if any) and the address's domain
 * only — the same discipline one earlier app's `recordFailureWithoutAddress` and
 * another's `logError` call (`emailDomain` only) both independently landed
 * on, because a thrown database error's own message often contains the
 * query's parameters.
 */
export function createSignups(options: CreateSignupsOptions): Signups {
  const tables = options.tables ?? defineSignupTables();
  const allowedSources = new Set(options.sources);
  const now = options.now ?? (() => new Date());
  const db = options.db;

  function report(step: SignupErrorInfo["step"], error: unknown, email: string): void {
    try {
      options.onError?.(errorInfo(step, error, email));
    } catch {
      // A broken reporter must never turn an answer into a crash.
    }
  }

  async function runDeferred(work: () => Promise<void>): Promise<void> {
    if (options.afterResponse) {
      options.afterResponse(work);
      return;
    }
    await work();
  }

  /**
   * Insert, or update `lastSignedUpAt` only when the EXISTING row's own
   * `lastSignedUpAt` (referenced bare, so Postgres reads it from the row as
   * it stood before this statement, not from `excluded`) is already a day
   * stale — one statement, so no other request can observe a half-finished
   * decision. `isNew` is `xmax = 0`: true only for a row this statement
   * itself inserted. When the conflict action's `WHERE` does NOT match (an
   * address that signed up again inside the same day), nothing is returned
   * at all — exactly as `ON CONFLICT DO NOTHING` behaves for a row its
   * condition excludes — so `shouldWelcome` is `rows.length > 0` with no
   * separate query. `lastSignedUpAt` still needs to move for THAT case
   * (so "last signed up" stays honest for the admin screen); the second,
   * unconditional statement below does only that, and only when needed.
   */
  async function upsertSubscriber(
    input: { readonly email: string; readonly source: string; readonly sourcePath: string | null },
    at: Date,
  ): Promise<{ readonly isNew: boolean; readonly shouldWelcome: boolean }> {
    const staleBefore = new Date(at.getTime() - ONE_DAY_MS);
    const rows = await db
      .insert(tables.subscribers)
      .values({ email: input.email, source: input.source, sourcePath: input.sourcePath, createdAt: at, lastSignedUpAt: at })
      .onConflictDoUpdate({
        target: tables.subscribers.email,
        set: { lastSignedUpAt: at },
        where: lt(tables.subscribers.lastSignedUpAt, staleBefore),
      })
      .returning({ isNew: sql<boolean>`(xmax = 0)` });
    const row = rows[0];
    if (row) return { isNew: row.isNew, shouldWelcome: true };
    // The conflict action's WHERE didn't match: a same-day resubmit. Still
    // bump lastSignedUpAt, unconditionally this time — no welcome decision
    // rides on it any more, so there is nothing left to race.
    await db.update(tables.subscribers).set({ lastSignedUpAt: at }).where(eq(tables.subscribers.email, input.email));
    return { isNew: false, shouldWelcome: false };
  }

  async function signUp(rawInput: SignupInput, context: { readonly ip?: string | null } = {}): Promise<SignupResult> {
    const parsed = signupInputSchema.safeParse(rawInput);
    if (!parsed.success) return { ok: false, code: "invalid", error: "Enter a valid email address." };
    const { email, source, website } = parsed.data;
    const sourcePath = parsed.data.sourcePath ?? null;

    // The honeypot. A person never sees or fills this field (`./ui.tsx`'s
    // `SignupForm`); anything in it is a script. Same success, nothing read,
    // written or sent — not even a rate-limit check.
    if (website && website.trim().length > 0) return { ok: true };

    if (!allowedSources.has(source)) {
      return { ok: false, code: "unknown_source", error: "That sign-up source isn't recognized." };
    }

    if (options.rateLimit) {
      const decision = await options.rateLimit({ source, ip: context.ip ?? null });
      if (!decision.ok) {
        return {
          ok: false,
          code: "rate_limited",
          error: decision.message ?? DEFAULT_RATE_LIMITED_MESSAGE,
          ...(decision.retryAfterSeconds != null ? { retryAfterSeconds: decision.retryAfterSeconds } : {}),
        };
      }
    }

    const at = now();
    let isNew: boolean;
    let shouldWelcome: boolean;
    try {
      ({ isNew, shouldWelcome } = await upsertSubscriber({ email, source, sourcePath }, at));
    } catch (error) {
      report("store", error, email);
      return { ok: false, code: "failed", error: GENERIC_FAILURE };
    }

    // Written either way (same timing for everyone), never mailed or
    // credited either way — see `./schema.ts`'s module comment.
    let suppressed: boolean;
    try {
      suppressed = await isSuppressed(db, tables, email);
    } catch (error) {
      report("store", error, email);
      // The row is already saved; a failed suppression check fails safe by
      // skipping the send rather than risking mail to a suppressed address.
      suppressed = true;
    }

    if (!suppressed) {
      await runDeferred(async () => {
        if (shouldWelcome && options.sendWelcome) {
          try {
            await options.sendWelcome({ email, source, sourcePath });
            await options.onEvent?.({ type: "signup.welcomed", source, sourcePath });
          } catch (error) {
            report("send", error, email);
          }
        }
        // Funnel credit only for a genuinely NEW address (a consumer app's rule:
        // `if (subscriber.created) recordServerEvent(...)`) — a returning
        // address resubmitting isn't a new conversion, even on a day it
        // happens to also get a fresh welcome.
        if (isNew) {
          try {
            await options.onEvent?.({ type: "signup.created", source, sourcePath });
          } catch (error) {
            report("event", error, email);
          }
        }
      });
    }

    return { ok: true };
  }

  return { signUp };
}
