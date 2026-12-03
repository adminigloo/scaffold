import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createErrorReporter, type NewErrorEvent } from "../reporter.js";
import { errorFingerprint } from "../fingerprint.js";
import { createErrorLogTable } from "./pglite-error-log.js";

/**
 * `onNew`'s detection depends on a property of real Postgres — that every
 * statement composing one command (every CTE and the main query alike) reads
 * a snapshot taken BEFORE that command wrote anything — which a fake `db`
 * recording the statement's text (as `reporter.test.ts` does for everything
 * else in this file) cannot exercise. PGlite is real Postgres, in process, so
 * these run the actual SQL rather than a guess about what it does.
 */

let client: PGlite;
let db: PgliteDatabase;

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client);
  await createErrorLogTable(db);
});

afterEach(async () => {
  await client.close();
});

async function resolve(fingerprint: string): Promise<void> {
  await db.execute(sql`update "error_log" set "resolved_at" = now() where "fingerprint" = ${fingerprint}`);
}

describe("onNew: a brand-new fingerprint", () => {
  it("fires once, with isRegression false and occurrences 1", async () => {
    const onNew = vi.fn();
    const reporter = createErrorReporter(db, { onNew });
    // Computed from THIS object, before the `await` below: a fingerprint
    // folds in a few stack frames, and the frames captured by a fresh
    // `new Error()` differ either side of an await point (a different
    // promise-continuation call stack), the same reason `reporter.test.ts`'s
    // `failIn` helper raises both of a pair's errors before awaiting either.
    const error = new Error("boom");
    const expectedFingerprint = errorFingerprint(error);

    await reporter.report({ error, source: "route" });

    expect(onNew).toHaveBeenCalledTimes(1);
    const event = onNew.mock.calls[0]?.[0] as NewErrorEvent;
    expect(event).toMatchObject({
      message: "boom",
      source: "route",
      isRegression: false,
      occurrences: 1,
      fingerprint: expectedFingerprint,
    });
  });

  it("carries the url through when one was reported", async () => {
    const onNew = vi.fn();
    const reporter = createErrorReporter(db, { onNew });

    await reporter.report({ error: new Error("boom"), source: "route", url: "https://example.test/checkout" });

    expect(onNew.mock.calls[0]?.[0]).toMatchObject({ url: "https://example.test/checkout" });
  });
});

describe("onNew: a repeat of an already-open error", () => {
  it("does not fire a second time", async () => {
    const onNew = vi.fn();
    const reporter = createErrorReporter(db, { onNew });
    // The SAME error object both times. Two distinct `new Error("boom")`
    // calls either side of an `await` can carry different stack frames and
    // therefore different fingerprints — a property of the fingerprinter
    // this test must not depend on, since all it wants to prove is that one
    // bug reported twice fires `onNew` once.
    const error = new Error("boom");

    await reporter.report({ error, source: "route" });
    await reporter.report({ error, source: "route" });

    expect(onNew).toHaveBeenCalledTimes(1);
  });
});

describe("onNew: a regression", () => {
  it("fires again, with isRegression true, once the error is resolved and fires again", async () => {
    const onNew = vi.fn();
    const reporter = createErrorReporter(db, { onNew });
    const error = new Error("boom");
    const fingerprint = errorFingerprint(error);

    await reporter.report({ error, source: "route" });
    expect(onNew).toHaveBeenCalledTimes(1);

    await resolve(fingerprint);
    await reporter.report({ error, source: "route" });

    expect(onNew).toHaveBeenCalledTimes(2);
    const second = onNew.mock.calls[1]?.[0] as NewErrorEvent;
    expect(second.isRegression).toBe(true);
    // Cumulative, not reset: the row remembers both outbreaks.
    expect(second.occurrences).toBe(2);
  });

  it("clears resolved_at in the database, matching the non-callback upsert", async () => {
    const reporter = createErrorReporter(db);
    const error = new Error("boom");
    const fingerprint = errorFingerprint(error);

    await reporter.report({ error, source: "route" });
    await resolve(fingerprint);
    await reporter.report({ error, source: "route" });

    const result = await db.execute(sql`select "resolved_at" from "error_log" where "fingerprint" = ${fingerprint}`);
    expect((result.rows[0] as { resolved_at: unknown } | undefined)?.resolved_at).toBeNull();
  });

  it("does not fire again for a second occurrence after the regression", async () => {
    const onNew = vi.fn();
    const reporter = createErrorReporter(db, { onNew });
    const error = new Error("boom");
    const fingerprint = errorFingerprint(error);

    await reporter.report({ error, source: "route" });
    await resolve(fingerprint);
    await reporter.report({ error, source: "route" }); // the regression
    await reporter.report({ error, source: "route" }); // a plain repeat of the reopened row

    expect(onNew).toHaveBeenCalledTimes(2);
  });
});

describe("onNew never makes report() throw or reject", () => {
  it("swallows a callback that throws synchronously", async () => {
    const logger = { warn: vi.fn(), error: vi.fn() };
    const reporter = createErrorReporter(db, {
      logger,
      onNew: () => {
        throw new Error("webhook is down");
      },
    });

    await expect(reporter.report({ error: new Error("boom"), source: "route" })).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("swallows a callback that rejects", async () => {
    const logger = { warn: vi.fn(), error: vi.fn() };
    const reporter = createErrorReporter(db, {
      logger,
      onNew: () => Promise.reject(new Error("fetch failed")),
    });

    await expect(reporter.report({ error: new Error("boom"), source: "route" })).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("still recorded the error even though the callback failed", async () => {
    const reporter = createErrorReporter(db, {
      onNew: () => {
        throw new Error("webhook is down");
      },
    });
    const error = new Error("boom");

    await reporter.report({ error, source: "route" });

    const result = await db.execute(
      sql`select "occurrences" from "error_log" where "fingerprint" = ${errorFingerprint(error)}`,
    );
    expect((result.rows[0] as { occurrences: number } | undefined)?.occurrences).toBe(1);
  });
});

describe("no onNew supplied", () => {
  it("reports normally and never evaluates a callback that doesn't exist", async () => {
    const reporter = createErrorReporter(db);
    await expect(reporter.report({ error: new Error("boom"), source: "route" })).resolves.toBeUndefined();
  });
});
