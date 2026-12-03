import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { errorFingerprint, FINGERPRINT_LENGTH } from "./fingerprint.js";
import { consoleLogSink, redactSecretProperties, redactValue, type LogSink } from "./logger.js";
import { rowsFrom } from "./sql-rows.js";

/**
 * The thing that puts rows in `error_log`.
 *
 * Everything downstream of this file already existed and none of it ran: the
 * table, the fingerprinter, the `admin.recentErrors` procedure and the
 * `/admin/errors` page were all written, shipped and permanently empty,
 * because the only code that had ever inserted a row was the demo seed. A
 * viewer that is empty in every deployment is worse than no viewer — it is
 * read once, believed, and taken as evidence that nothing is going wrong.
 *
 * Two properties matter more than anything else here.
 *
 *   1. It deduplicates by fingerprint IN THE DATABASE, with
 *      `INSERT … ON CONFLICT … DO UPDATE`. The obvious alternative — select by
 *      fingerprint, then insert or update — loses rows under exactly the
 *      condition that produces errors worth recording: a bad deploy firing the
 *      same failure from twenty concurrent requests, each of which reads "no
 *      row", each of which then inserts. One request wins on the unique index
 *      and nineteen throw, from inside the error handler.
 *   2. It NEVER throws. A reporter that can take down the request it is
 *      reporting on converts a handled 500 into an unhandled one, and does it
 *      only when the database is already unhappy — which is when the log is
 *      the one thing you still need.
 *
 * A third property, added once the first two had callers of their own: `report`
 * can tell its caller apart from everyone's phone. `onNew` (below) fires only
 * for a fingerprint this write just created or just reopened — never for the
 * nine-thousandth occurrence of something already open — so a team can wire it
 * to a chat webhook without that webhook becoming the thing that pages someone
 * every time a known, open bug fires again.
 *
 * THAT THIRD PROPERTY RACES ITSELF under real concurrency, and `report` below
 * closes the gap in two pieces, for two different detections:
 *
 *   - "is this fingerprint new" is read back from `occurrences` on the SAME
 *     `RETURNING` the upsert already produces — a value Postgres recomputes
 *     through the conflict target's own re-check (EvalPlanQual), the one
 *     read in this whole statement that a concurrent committer cannot make
 *     stale. See the comment on `errorLogUpsert`.
 *   - "was this fingerprint resolved before this write" has no such trick
 *     available (Postgres has no way to return a column's PRE-update value
 *     from `RETURNING`, and this table gains no new column to hold one), so
 *     `report` instead chains concurrent calls for the SAME fingerprint onto
 *     one promise, so the second one's statement is never even issued until
 *     the first one's has already committed. See `serialised` below for what
 *     that does and does not close.
 */

/**
 * Where a report was caught. `"browser"` and `"server"` are written by this
 * package's own `./next` entry (`createErrorReportHandler`,
 * `createOnRequestError`); the rest are an app's own call sites. Named so a
 * caller can widen a switch over it without reaching into `ErrorReport`.
 *
 * `"action"` and `"cron"` ADDED for the apps whose whole mutation surface is
 * server actions rather than tRPC procedures, and whose scheduled work is a
 * cron handler rather than a queue worker — neither is literally a `"route"`,
 * and `listErrors`'s `search` matching on `source` needs the two to stay
 * distinguishable rather than sharing one bucket.
 */
export type ErrorSource =
  | "react"
  | "trpc"
  | "route"
  | "webhook"
  | "browser"
  | "server"
  | "action"
  | "cron";

/** What a call site knows about an error it just caught. */
export interface ErrorReport {
  readonly error: unknown;
  readonly source: ErrorSource;
  /** Next's error digest, when React gives us one. */
  readonly digest?: string | undefined;
  readonly url?: string | undefined;
  readonly userId?: string | null | undefined;
  readonly tenantId?: string | null | undefined;
  readonly requestId?: string | null | undefined;
  readonly context?: Record<string, unknown> | undefined;
}

/**
 * The narrowest shape of a Drizzle handle that can run the upsert.
 *
 * One method, and deliberately `execute` rather than the query builder. Using
 * `db.insert(errorLog)` would mean importing the table VALUE, which drags
 * `drizzle-orm/pg-core` into this package's barrel — the exact thing the
 * comment at the bottom of `index.ts` forbids, and for a good reason: tsup
 * does not code-split CJS, so a `require()` consumer would hold two distinct
 * objects for one physical table. Taking `execute` keeps the barrel free of
 * pg-core, admits every Drizzle driver (`neon-serverless`, `neon-http`,
 * `node-postgres`, a transaction handle) with no cast at the call site, and
 * lets a test satisfy it with an object literal.
 *
 * The app's own `db` type is never imported. A package that names
 * `NeonDatabase<typeof schema>` cannot be handed a transaction, a test double
 * or next year's driver.
 */
export interface ErrorReporterDb {
  execute(query: SQL): PromiseLike<unknown>;
}

/**
 * What `report` tells `onNew` about: a fingerprint this write just CREATED, or
 * REOPENED by firing again after someone had marked it resolved.
 *
 * Deliberately not the full `ErrorLogRow` — a notifier wants to say "a new bug
 * showed up" or "X is back", not render the row, and the stack and context are
 * exactly the fields `redactValue` exists to keep out of a Slack message.
 */
export interface NewErrorEvent {
  readonly fingerprint: string;
  readonly message: string;
  readonly source: ErrorSource;
  readonly url?: string | undefined;
  /** True when this fingerprint had a `resolved_at` before this write cleared it. */
  readonly isRegression: boolean;
  /** The row's new total, after this occurrence. 1 for a brand-new fingerprint. */
  readonly occurrences: number;
}

export interface CreateErrorReporterOptions {
  /**
   * Where the reporter complains when it cannot write.
   *
   * A pino `Logger` satisfies this. Defaults to `console.error`, because the
   * one thing that must not happen is an error that fails to be recorded AND
   * fails to be mentioned.
   */
  readonly logger?: LogSink | undefined;
  /**
   * Fired after a write that CREATED a fingerprint row or REOPENED a resolved
   * one — never for a plain repeat of an already-open error, which would make
   * this the one callback in the application that fires the most and says the
   * least.
   *
   * The "is it new" half is read back from the SAME statement as the upsert
   * (see `errorLogUpsert`), from a value Postgres itself keeps correct under
   * concurrency. The "was it resolved" half cannot be gotten the same way —
   * there is no column trick that gets a pre-update value out of `RETURNING`
   * — so `report` additionally serialises concurrent calls for one
   * fingerprint within this process (see `createErrorReporter`): the right
   * fix for two requests racing on the SAME warm instance, which is the
   * common shape of "a bad deploy, hit by many concurrent requests". It does
   * NOT close two different processes reporting the identical fingerprint at
   * the exact same instant; closing that too needs a lock Postgres itself
   * arbitrates (an advisory lock held across two round trips) and this
   * package's `ErrorReporterDb` is deliberately minimal — one `execute` call,
   * no assumption that two calls share a session — because it has to admit
   * drivers (`neon-http` among them) that do not give two calls a session to
   * share. That cross-process case can still double-fire `isRegression`.
   *
   * Never allowed to make `report` throw or reject. A synchronous throw, a
   * rejected promise, and a slow callback that just never resolves are all
   * swallowed the same way the database-write failure above is: logged, and
   * the call that was reporting the ORIGINAL error still resolves either way.
   */
  readonly onNew?: ((event: NewErrorEvent) => void | Promise<void>) | undefined;
}

export interface ErrorReporter {
  report(input: ErrorReport): Promise<void>;
}

/**
 * Caps on the three unbounded strings.
 *
 * A `message` is whatever a library felt like throwing — an HTTP error from a
 * provider can carry an entire HTML page — and this row is UPDATED on every
 * subsequent occurrence, so an unbounded value is rewritten thousands of times
 * rather than stored once. The stack is allowed more room because the frames
 * below the first few are the ones that tell two similar failures apart.
 */
const MESSAGE_LIMIT = 2_000;
const STACK_LIMIT = 8_000;
const CONTEXT_LIMIT = 8_000;

/**
 * Record errors against `error_log`, deduplicated by fingerprint.
 *
 * `report` resolves whether or not the write succeeded, and never rejects.
 */
export function createErrorReporter(
  db: ErrorReporterDb,
  options: CreateErrorReporterOptions = {},
): ErrorReporter {
  const logger = options.logger ?? consoleLogSink;

  const onNew = options.onNew;

  /**
   * One promise chain per fingerprint, so two `report()` calls for the SAME
   * bug — awaited or not — never have their statements in flight at once.
   *
   * This is what makes `notifyIfNew`'s "was it resolved before" read safe:
   * chaining means the second call's `db.execute` is not even ISSUED until
   * the first call's has returned (committed, for the ordinary
   * one-statement-per-call case every driver this package admits runs in),
   * so the second statement gets a fresh per-statement snapshot that is
   * unambiguously taken AFTER the first one's commit. A fresh `Map` per
   * `createErrorReporter` call, so this only ever serialises calls made
   * through the SAME reporter in the SAME process — see the comment on
   * `CreateErrorReporterOptions.onNew` for what that does not cover.
   *
   * Different fingerprints get independent chains — a busy, already-known
   * bug does not slow down a different one reporting at the same instant —
   * and a chain is deleted once nothing is queued behind it, so this never
   * grows unbounded while the application runs.
   */
  const queues = new Map<string, Promise<void>>();

  function serialised(fingerprint: string, run: () => Promise<void>): Promise<void> {
    const prior = queues.get(fingerprint) ?? Promise.resolve();
    // `run` never rejects (`writeReport` catches everything itself), but it
    // is chained onto both branches regardless — a chain that could get
    // stuck on one rejected link would make every LATER report for this
    // fingerprint hang behind it forever.
    const next = prior.then(run, run);
    queues.set(fingerprint, next);
    void next.finally(() => {
      if (queues.get(fingerprint) === next) queues.delete(fingerprint);
    });
    return next;
  }

  return {
    async report(input: ErrorReport): Promise<void> {
      let fingerprint: string;
      try {
        fingerprint = reportFingerprint(input);
      } catch (cause) {
        // `errorFingerprint`/`createHash` are not expected to throw for any
        // shape `describeForLog` can produce, but the one promise this
        // whole package exists to keep is "report() never throws", and that
        // has to hold even for the computation that decides WHICH queue to
        // use, not only for the write that follows it.
        safely(() => {
          logger.error(
            {
              err: describeForLog(cause),
              reported: describeForLog(input.error),
              source: input.source,
              requestId: input.requestId ?? null,
            },
            "error reporter could not fingerprint the error",
          );
        });
        return;
      }
      await serialised(fingerprint, () => writeReport(db, input, onNew, logger));
    },
  };
}

/** The actual write, run by `serialised` with no two calls for one fingerprint ever in flight together. */
async function writeReport(
  db: ErrorReporterDb,
  input: ErrorReport,
  onNew: ((event: NewErrorEvent) => void | Promise<void>) | undefined,
  logger: LogSink,
): Promise<void> {
  try {
    const result = await db.execute(errorLogUpsert(input));
    if (onNew) await notifyIfNew(onNew, input, result, logger);
  } catch (cause) {
    // Both errors, deliberately. Logging only the write failure loses the
    // error that was being reported — the reporter would then be a device
    // for turning application errors into database errors.
    safely(() => {
      logger.error(
        {
          err: describeForLog(cause),
          reported: describeForLog(input.error),
          source: input.source,
          requestId: input.requestId ?? null,
        },
        "error reporter could not write to error_log",
      );
    });
  }
}

/**
 * The statement, written out.
 *
 * This is the SQL quoted verbatim in the block comment above `errorLog` in
 * `schema.ts`; the drift test in `__tests__/reporter.test.ts` renders it
 * through Drizzle's own dialect and checks every column name against
 * `getTableColumns(errorLog)`, so a rename in the schema fails the build here
 * rather than at 3am in production.
 *
 * `ON CONFLICT ("fingerprint")` infers the unique index
 * `error_log_fingerprint_idx`, which `schema.ts` already declares. No
 * migration is needed and none is added: an `ON CONFLICT` naming a column with
 * no unique index behind it is not slow, it is rejected outright by Postgres,
 * so this either works everywhere or fails on the first write in development.
 *
 * WHAT THE UPDATE TOUCHES, and why:
 *
 *   occurrences   incremented in the database, never read-modify-written in
 *                 the application. Concurrent reporters would otherwise both
 *                 read 9 and both write 10.
 *   last_seen_at  `now()`, the database's clock rather than the instance's. A
 *                 fleet whose members disagree by a few seconds would
 *                 otherwise produce a `last_seen_at` that moves backwards.
 *   message,
 *   stack,
 *   source,
 *   tenant_id,
 *   user_id,
 *   context       refreshed from the newest occurrence. The row means "this
 *                 bug, N times, most recently like THIS" — a request id from
 *                 three weeks ago points at log lines that have long since
 *                 been rotated out, which defeats the entire point of carrying
 *                 one. The cost is that the tenant and user shown are the last
 *                 to hit it rather than the first; one row per bug cannot name
 *                 every tenant anyway, and the recent one is the one still
 *                 reproducible.
 *   resolved_at   CLEARED. A bug someone ticked off last month that has just
 *                 fired again is not resolved, and leaving the stamp in place
 *                 hides a regression behind the checkbox: the row sorts below
 *                 the unresolved ones on `/admin/errors` and nobody sees it
 *                 again. Re-opening is the loud option, and a re-opened row
 *                 keeps its cumulative count, so the history of the first
 *                 outbreak is still attached to the second.
 *
 * `id` and `first_seen_at` are the two columns the update deliberately does
 * NOT touch. `first_seen_at` is the only record of when the bug entered the
 * codebase and refreshing it would make every error look new.
 */
/**
 * The statement, now wrapped so `report` can tell a brand-new fingerprint and
 * a reopened one apart from a plain repeat — ADDITIVE over the shape the
 * drift test in `__tests__/reporter.test.ts` already asserts: every column
 * name, the conflict target, and the SET list are byte-for-byte what they
 * were, so none of those assertions had to change. What is new is wrapping
 * the `insert … on conflict … do update` as a CTE named `"upsert"`, with the
 * outer query's two expressions doing the telling.
 *
 * "IS IT NEW" IS READ FROM `"upsert"."occurrences"`, NOT FROM A SEPARATE
 * READ. `occurrences` is never part of the INSERT's own column list, so it
 * is exactly 1 on the plain-insert branch (the column default) and never 1
 * on the `ON CONFLICT DO UPDATE` branch (which only ever adds 1 to a row
 * already at 1 or more) — so `occurrences = 1` if and only if THIS write
 * physically inserted the row. That is correct under concurrency for the
 * same reason the increment itself already was: Postgres resolves which
 * branch ran, and what the conflicting row's columns were, through the
 * conflict target's own re-check (EvalPlanQual) AFTER waiting on a
 * concurrent committer — not through this statement's ordinary snapshot,
 * which is fixed before anything in the statement runs and would otherwise
 * go stale for exactly that wait. An EARLIER version of this query read
 * `exists(select 1 from "error_log" where "fingerprint" = …)` instead, which
 * — being an ordinary, non-locking read — DID use that fixed, pre-wait
 * snapshot, and so could report `existed_before = false` for TWO concurrent
 * first-reporters of the same brand-new fingerprint: the second one truly
 * took the `ON CONFLICT` branch (correctly incrementing `occurrences` to 2
 * via EvalPlanQual) while its OWN `exists(...)` subquery, blind to the
 * first one's meanwhile-committed insert, still said "no". `occurrences`
 * has no such blind spot, because it is the exact value EvalPlanQual is
 * already responsible for keeping correct.
 *
 * "WAS IT RESOLVED BEFORE" still has to be a separate read —
 * `"resolved_at"` is being cleared by THIS write, and `RETURNING` only ever
 * exposes a row's value AFTER a statement's own changes, never before, so
 * there is no expression that gets the pre-clear value out of `RETURNING`
 * for a column this same statement is setting. The subquery below is that
 * read, and by itself it has the IDENTICAL race the `exists(...)` subquery
 * above had (it is just as ordinary, just as blind to a concurrent
 * committer). What makes it safe here is NOT the SQL — it is `report`
 * chaining same-fingerprint calls onto one promise (see
 * `createErrorReporter`) so that, within one process, no second statement
 * for this fingerprint is ever issued while an earlier one is still in
 * flight; see that comment, and the one on `CreateErrorReporterOptions.onNew`,
 * for what this still does not close.
 *
 * NO NEW BIND PARAMETER. `"upsert"."fingerprint"` is the CTE's own `RETURNING`
 * output, a column reference rather than a fresh `${}` interpolation, so
 * every existing parameter position — `calls[0]?.params[0]` for the
 * fingerprint, `params[6]` for the context — is exactly where it was. That is
 * not an accident of this particular query; it is why the subquery is
 * written to join back through `"upsert"."fingerprint"` instead of repeating
 * `${fingerprint}` a second time, which would have shifted every parameter
 * after it by one and broken a page of tests that owe nothing to this change.
 */
function errorLogUpsert(input: ErrorReport): SQL {
  const described = describeForLog(input.error);

  const fingerprint = reportFingerprint(input);
  const message = truncate(redactString(described.message), MESSAGE_LIMIT);
  const stack =
    described.stack === null
      ? null
      : truncate(redactString(described.stack), STACK_LIMIT);
  const context = serialiseContext(reportContext(input));

  return sql`
    with "upsert" as (
      insert into "error_log"
        ("fingerprint", "message", "stack", "source", "tenant_id", "user_id", "context")
      values (
        ${fingerprint},
        ${message},
        ${stack},
        ${input.source},
        ${input.tenantId ?? null},
        ${input.userId ?? null},
        ${context}::jsonb
      )
      on conflict ("fingerprint") do update set
        "occurrences"  = "error_log"."occurrences" + 1,
        "last_seen_at" = now(),
        "message"      = excluded."message",
        "stack"        = excluded."stack",
        "source"       = excluded."source",
        "tenant_id"    = excluded."tenant_id",
        "user_id"      = excluded."user_id",
        "context"      = excluded."context",
        "resolved_at"  = null
      returning "fingerprint", "occurrences"
    )
    select
      "upsert"."fingerprint",
      "upsert"."occurrences",
      (
        select "resolved_at" from "error_log" where "fingerprint" = "upsert"."fingerprint"
      ) as "previous_resolved_at"
    from "upsert"
  `;
}

/**
 * Read the one row `errorLogUpsert` returns and fire `onNew` when it says
 * this fingerprint was created or reopened. Never throws and never rejects —
 * `onNew` is a notifier, not a second write path, and a broken one must not
 * turn a successfully recorded error into a failed `report` call.
 */
async function notifyIfNew(
  onNew: (event: NewErrorEvent) => void | Promise<void>,
  input: ErrorReport,
  result: unknown,
  logger: LogSink,
): Promise<void> {
  const row = rowsFrom(result)[0];
  if (row === undefined) return;

  const occurrences = typeof row["occurrences"] === "number" ? row["occurrences"] : Number(row["occurrences"] ?? 1);
  // See the comment on `errorLogUpsert`: 1 if and only if this write
  // physically inserted the row, which is correct under concurrency because
  // `occurrences` is the value EvalPlanQual itself keeps right, not a
  // separate read that could go stale.
  const isNew = occurrences === 1;
  const previouslyResolved = row["previous_resolved_at"] !== null && row["previous_resolved_at"] !== undefined;
  const isRegression = !isNew && previouslyResolved;
  if (!isNew && !isRegression) return;

  const fingerprint = typeof row["fingerprint"] === "string" ? row["fingerprint"] : reportFingerprint(input);

  try {
    await onNew({
      fingerprint,
      message: truncate(redactString(describeForLog(input.error).message), MESSAGE_LIMIT),
      source: input.source,
      url: input.url,
      isRegression,
      occurrences,
    });
  } catch (cause) {
    safely(() => {
      logger.warn(
        { err: describeForLog(cause), fingerprint, isRegression },
        "error reporter's onNew callback failed; the error was still recorded",
      );
    });
  }
}

/**
 * The fingerprint for a report, with Next's digest folded in when there is one.
 *
 * This is not decoration. In a production Next build a client error boundary
 * receives an Error whose message is the fixed string "An error occurred in
 * the Server Components render. The specific message is omitted…" and whose
 * only distinguishing feature is `digest`. Fingerprinting that error alone
 * collapses EVERY server error in the application into a single row with an
 * enormous count and one useless message — the exact failure `fingerprint.ts`
 * warns about, where the table looks healthy and the bugs merged into it are
 * never seen again.
 *
 * Mixed in by hashing rather than by appending to the message, because the
 * message is normalised before hashing and a digest is a run of digits or hex:
 * `<n>` and `<hex>` are what would survive, which is to say nothing.
 */
function reportFingerprint(input: ErrorReport): string {
  const base = errorFingerprint(input.error);
  const digest = input.digest?.trim();
  if (digest === undefined || digest.length === 0) return base;
  return createHash("sha256")
    .update(`${base}\ndigest:${digest}`, "utf8")
    .digest("hex")
    .slice(0, FINGERPRINT_LENGTH);
}

/**
 * What lands in the `context` column.
 *
 * `requestId`, `url` and `digest` are lifted to top-level keys so the join
 * back to the logs is one expression — `context->>'requestId'` — rather than a
 * path nobody can remember. They are written AFTER the caller's own context,
 * so a caller who happens to use the same key cannot overwrite the one thing
 * this column exists to carry.
 */
function reportContext(input: ErrorReport): Record<string, unknown> | null {
  const out: Record<string, unknown> = { ...input.context };
  if (input.requestId !== null && input.requestId !== undefined) {
    out["requestId"] = input.requestId;
  }
  if (input.url !== undefined) out["url"] = input.url;
  if (input.digest !== undefined) out["digest"] = input.digest;
  return Object.keys(out).length === 0 ? null : out;
}

/**
 * Serialise the context, redacted, and never fail.
 *
 * TWO REDACTION PASSES, always, in this order:
 *
 *   1. `redactSecretProperties` — blanks a value by its PROPERTY NAME
 *      (`password`, `apiKey`, `token`, …), at any depth. `context` can carry
 *      `ReportBody.extra`, posted from `./next`'s public, unauthenticated
 *      `/api/error-report` endpoint with `z.unknown()` and no shape
 *      constraint — a caller-chosen key this package has never seen before
 *      a JSON body puts it there.
 *   2. `redactValue` — blanks a value by its SHAPE (a Stripe key, a JWT, a
 *      connection string), regardless of what key it sits under.
 *
 * Neither is a replacement for the other, which is the gap this closes:
 * `redactValue`'s own comment already calls itself "the complement of
 * `REDACT_PATHS`, not a replacement for it", but `REDACT_PATHS` is wired only
 * into `createLogger`'s pino `redact` option — it runs on a line this
 * package writes with `logger.warn`/`logger.error`, never on `context`,
 * which is JSON written straight into the `jsonb` column no reader redacts,
 * kept until somebody deletes the row. A payload like
 * `{"extra":{"password":"hunter2"}}` is exactly the shape `redactValue`
 * alone lets through: `password` is not shaped like a credential, so only a
 * property-name pass catches it.
 *
 * Oversized payloads are REPLACED rather than truncated: half a JSON document
 * is not JSON, and Postgres would reject the cast, losing the whole row over a
 * field somebody dumped a response body into.
 */
function serialiseContext(value: Record<string, unknown> | null): string | null {
  if (value === null) return null;
  try {
    const json = JSON.stringify(redactValue(redactSecretProperties(value)));
    // `undefined` comes back for a value JSON.stringify has nothing to say
    // about; treat it as no context rather than as the string "undefined".
    if (typeof json !== "string") return null;
    if (json.length <= CONTEXT_LIMIT) return json;
    return JSON.stringify({
      truncated: true,
      bytes: json.length,
      note: "context exceeded the reporter's size cap and was dropped",
    });
  } catch {
    // A BigInt or a toJSON that throws. The row is worth more than the context.
    return JSON.stringify({ unserialisable: true });
  }
}

interface DescribedError {
  readonly name: string;
  readonly message: string;
  readonly stack: string | null;
}

/**
 * Duck-typed for the same reason `fingerprint.ts` duck-types: `instanceof
 * Error` is false for an error that crossed a worker, a vm context or a
 * structured clone, and those are thrown by background jobs where this log is
 * the only record.
 */
function describeForLog(error: unknown): DescribedError {
  if (typeof error === "string") {
    return { name: "Error", message: error, stack: null };
  }
  if (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    const e = error as { name?: unknown; message: string; stack?: unknown };
    return {
      name: typeof e.name === "string" && e.name.length > 0 ? e.name : "Error",
      message: e.message,
      stack: typeof e.stack === "string" ? e.stack : null,
    };
  }
  // `throw 42`, `throw null`, `throw { code: 500 }`. `Object.prototype
  // .toString` rather than `JSON.stringify`, so an arbitrary thrown object
  // cannot put whatever it was carrying into a column kept for a year.
  return {
    name: "NonError",
    message: Object.prototype.toString.call(error),
    stack: null,
  };
}

function redactString(value: string): string {
  const redacted = redactValue(value);
  return typeof redacted === "string" ? redacted : value;
}

function truncate(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit)}… [truncated]`;
}

/**
 * Run the failure log without letting it become the failure.
 *
 * The contract is that `report` never throws, and a caller-supplied logger is
 * caller-supplied code: a pino instance whose destination stream has closed
 * throws from `.error()`. Swallowing here is the one place in this package
 * where an empty catch is correct, because there is by definition nowhere left
 * to report to.
 */
function safely(write: () => void): void {
  try {
    write();
  } catch {
    /* nowhere left to write */
  }
}
