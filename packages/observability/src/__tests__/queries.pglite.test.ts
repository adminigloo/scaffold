import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { errorCounts, getError, listErrors, setErrorResolved } from "../queries.js";
import { createErrorLogTable } from "./pglite-error-log.js";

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

interface SeedRow {
  fingerprint: string;
  message: string;
  source?: string;
  occurrences?: number;
  firstSeenAt?: string;
  lastSeenAt?: string;
  resolvedAt?: string | null;
}

async function seed(rows: readonly SeedRow[]): Promise<void> {
  for (const row of rows) {
    await db.execute(sql`
      insert into "error_log" ("fingerprint", "message", "source", "occurrences", "first_seen_at", "last_seen_at", "resolved_at")
      values (
        ${row.fingerprint},
        ${row.message},
        ${row.source ?? null},
        ${row.occurrences ?? 1},
        ${row.firstSeenAt ?? new Date().toISOString()},
        ${row.lastSeenAt ?? new Date().toISOString()},
        ${row.resolvedAt ?? null}
      )
    `);
  }
}

describe("listErrors", () => {
  it("defaults to open, unresolved rows first", async () => {
    await seed([
      { fingerprint: "a", message: "open bug" },
      { fingerprint: "b", message: "fixed bug", resolvedAt: new Date().toISOString() },
    ]);

    const { rows, total } = await listErrors(db);

    expect(total).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.fingerprint).toBe("a");
    expect(rows[0]?.resolvedAt).toBeNull();
  });

  it("status: resolved returns only resolved rows", async () => {
    await seed([
      { fingerprint: "a", message: "open bug" },
      { fingerprint: "b", message: "fixed bug", resolvedAt: new Date().toISOString() },
    ]);

    const { rows, total } = await listErrors(db, { status: "resolved" });

    expect(total).toBe(1);
    expect(rows[0]?.fingerprint).toBe("b");
    expect(rows[0]?.resolvedAt).toBeInstanceOf(Date);
  });

  it("status: all returns everything, unresolved first", async () => {
    await seed([
      { fingerprint: "a", message: "open bug", lastSeenAt: new Date(Date.now() - 60_000).toISOString() },
      { fingerprint: "b", message: "fixed bug", resolvedAt: new Date().toISOString() },
    ]);

    const { rows, total } = await listErrors(db, { status: "all" });

    expect(total).toBe(2);
    expect(rows.map((r) => r.fingerprint)).toEqual(["a", "b"]);
  });

  it("search matches the message, the fingerprint and the source, case-insensitively", async () => {
    await seed([
      { fingerprint: "checkout-timeout", message: "Payment gateway timed out", source: "webhook" },
      { fingerprint: "other", message: "Something else entirely", source: "route" },
    ]);

    expect((await listErrors(db, { status: "all", search: "TIMED OUT" })).total).toBe(1);
    expect((await listErrors(db, { status: "all", search: "checkout" })).total).toBe(1);
    expect((await listErrors(db, { status: "all", search: "webhook" })).total).toBe(1);
    expect((await listErrors(db, { status: "all", search: "nothing matches this" })).total).toBe(0);
  });

  it("treats %, _ and \\ in a search term as themselves, not as wildcards", async () => {
    await seed([{ fingerprint: "a", message: "50% off_sale" }]);

    expect((await listErrors(db, { status: "all", search: "50% off_sale" })).total).toBe(1);
    // An unrelated row that would match if `_` were a real SQL wildcard.
    await seed([{ fingerprint: "b", message: "50X offXsale" }]);
    expect((await listErrors(db, { status: "all", search: "50% off_sale" })).total).toBe(1);
  });

  it("total counts every match; limit and offset only slice the page", async () => {
    await seed(
      Array.from({ length: 5 }, (_, i) => ({
        fingerprint: `f${i}`,
        message: `bug ${i}`,
        lastSeenAt: new Date(Date.now() - i * 1_000).toISOString(),
      })),
    );

    const page1 = await listErrors(db, { limit: 2, offset: 0 });
    const page2 = await listErrors(db, { limit: 2, offset: 2 });

    expect(page1.total).toBe(5);
    expect(page2.total).toBe(5);
    expect(page1.rows).toHaveLength(2);
    expect(page2.rows).toHaveLength(2);
    expect(page1.rows.map((r) => r.fingerprint)).not.toEqual(page2.rows.map((r) => r.fingerprint));
  });

  it("clamps an out-of-range limit instead of rejecting it", async () => {
    await seed(Array.from({ length: 3 }, (_, i) => ({ fingerprint: `f${i}`, message: `bug ${i}` })));

    expect((await listErrors(db, { limit: 0 })).rows).toHaveLength(1);
    expect((await listErrors(db, { limit: 10_000 })).rows).toHaveLength(3);
    expect((await listErrors(db, { offset: -5 })).rows).toHaveLength(3);
  });

  it("returns the dates as real Date instances and the id as a bigint", async () => {
    await seed([{ fingerprint: "a", message: "bug" }]);
    const { rows } = await listErrors(db);
    expect(typeof rows[0]?.id).toBe("bigint");
    expect(rows[0]?.firstSeenAt).toBeInstanceOf(Date);
    expect(rows[0]?.lastSeenAt).toBeInstanceOf(Date);
  });
});

describe("getError", () => {
  it("finds a row by fingerprint", async () => {
    await seed([{ fingerprint: "a", message: "bug", source: "trpc", occurrences: 3 }]);
    const row = await getError(db, "a");
    expect(row).toMatchObject({ fingerprint: "a", message: "bug", source: "trpc", occurrences: 3 });
  });

  it("is null for an unknown fingerprint", async () => {
    expect(await getError(db, "nope")).toBeNull();
  });
});

describe("setErrorResolved", () => {
  it("stamps resolved_at", async () => {
    await seed([{ fingerprint: "a", message: "bug" }]);
    const row = await setErrorResolved(db, "a", true);
    expect(row?.resolvedAt).toBeInstanceOf(Date);
  });

  it("clears resolved_at when reopened", async () => {
    await seed([{ fingerprint: "a", message: "bug", resolvedAt: new Date().toISOString() }]);
    const row = await setErrorResolved(db, "a", false);
    expect(row?.resolvedAt).toBeNull();
  });

  it("is null for an unknown fingerprint, and writes nothing", async () => {
    expect(await setErrorResolved(db, "nope", true)).toBeNull();
  });
});

describe("errorCounts", () => {
  const now = new Date("2026-01-15T12:00:00.000Z");
  const todayMorning = new Date("2026-01-15T09:00:00.000Z");
  const yesterday = new Date("2026-01-14T12:00:00.000Z");

  beforeEach(async () => {
    await seed([
      // Open, first seen and last seen today: open, seen today, new today.
      { fingerprint: "a", message: "fresh", firstSeenAt: now.toISOString(), lastSeenAt: now.toISOString() },
      // Open, but an old bug that hasn't fired since yesterday: open, not seen today, not new.
      { fingerprint: "b", message: "stale-open", firstSeenAt: yesterday.toISOString(), lastSeenAt: yesterday.toISOString() },
      // An old bug that fired again THIS MORNING and is now resolved: not open, seen today, not new.
      {
        fingerprint: "c",
        message: "regressed-then-fixed",
        firstSeenAt: yesterday.toISOString(),
        lastSeenAt: todayMorning.toISOString(),
        resolvedAt: now.toISOString(),
      },
    ]);
  });

  it("counts open, seen today and new today independently", async () => {
    const counts = await errorCounts(db, { now });
    expect(counts).toEqual({ open: 2, seenToday: 2, newToday: 1 });
  });

});

describe("errorCounts: the UTC midnight boundary", () => {
  it("buckets by UTC calendar day, not by a rolling 24-hour window", async () => {
    await seed([
      // Two seconds before "now", but the day before it by the UTC clock.
      { fingerprint: "before", message: "x", firstSeenAt: "2026-03-09T23:59:59.000Z", lastSeenAt: "2026-03-09T23:59:59.000Z" },
      // One second after UTC midnight: the same calendar day as "now".
      { fingerprint: "after", message: "y", firstSeenAt: "2026-03-10T00:00:01.000Z", lastSeenAt: "2026-03-10T00:00:01.000Z" },
    ]);

    const counts = await errorCounts(db, { now: new Date("2026-03-10T00:00:02.000Z") });

    expect(counts.newToday).toBe(1);
    expect(counts.seenToday).toBe(1);
  });
});
