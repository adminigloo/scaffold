import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Principal } from "__SCOPE__/auth";
import { users } from "__SCOPE__/auth/schema";
import { createErrorReporter } from "__SCOPE__/observability";
import { auditLog, errorLog } from "__SCOPE__/observability/schema";
import { assignRoleTemplate } from "__SCOPE__/permissions/server";
import { createScaffoldContext } from "__SCOPE__/trpc";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { seedPermissions } from "@/permissions/seed";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

/**
 * The Errors page's Resolve button, on the real router and a real in-process
 * Postgres: it stamps the row, writes one audit row in the same transaction,
 * does nothing the second time, refuses whoever can't read the page, and — the
 * part the row's small text promises — a repeat of the same error clears the
 * stamp again, which is the observability package's upsert and not this
 * project's code, so it is proven here rather than assumed.
 */
vi.mock("@/db", async () => {
  const { createAppPglite } = await import("@/test/pglite");
  return { db: (await createAppPglite()).db };
});

interface Person {
  readonly id: string;
  readonly email: string;
}

const people = {} as { admin: Person; agent: Person };

async function person(externalId: string, email: string, templateKey: string): Promise<Person> {
  const [row] = await db.insert(users).values({ externalId, email }).returning();
  if (!row) throw new Error("could not create the test person");
  await assignRoleTemplate(db, { scope: "staff", principalId: row.id, templateKey, actor: { system: "test" } });
  return { id: row.id, email };
}

function asPerson(who: Person) {
  const principal: Principal = { userId: who.id, externalId: `ext_${who.id}`, email: who.email };
  return createCallerFactory(appRouter)(createScaffoldContext({ principal }));
}

async function recordError(fingerprint: string, message: string): Promise<string> {
  const [row] = await db
    .insert(errorLog)
    .values({ fingerprint, message, source: "route", occurrences: 3 })
    .returning({ id: errorLog.id });
  if (!row) throw new Error("could not record the test error");
  return String(row.id);
}

async function errorRow(id: string) {
  const [row] = await db.select().from(errorLog).where(eq(errorLog.id, BigInt(id)));
  if (!row) throw new Error(`no error ${id}`);
  return row;
}

async function resolvedAuditRows(id: string) {
  return db.select().from(auditLog).where(eq(auditLog.resourceId, id));
}

beforeAll(async () => {
  await seedPermissions(db, { log: () => {} });
  people.admin = await person("ext_errors_admin", "admin@platform.test", "admin");
  // A customer service agent reads neither the audit log nor the errors.
  people.agent = await person("ext_errors_agent", "agent@platform.test", "cs_agent");
});

describe("admin.resolveError", () => {
  it("stamps the row and writes one audit row, with the error's words", async () => {
    const id = await recordError("fp-resolve-1", "The private file store failed its check");

    const result = await asPerson(people.admin).admin.resolveError({ id });
    expect(result.changed).toBe(true);
    expect(result.resolvedAt).toBeInstanceOf(Date);

    const row = await errorRow(id);
    expect(row.resolvedAt?.getTime()).toBe(result.resolvedAt.getTime());

    const audit = await resolvedAuditRows(id);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "error.resolved",
      actorUserId: people.admin.id,
      scope: "staff",
      tenantId: null,
      resourceType: "error",
      isSensitive: false,
    });
    expect(audit[0]?.metadata).toMatchObject({
      fingerprint: "fp-resolve-1",
      message: "The private file store failed its check",
      occurrences: 3,
    });
  });

  it("is idempotent: a second press keeps the first stamp and adds no audit row", async () => {
    const id = await recordError("fp-resolve-2", "Twice");
    const first = await asPerson(people.admin).admin.resolveError({ id });
    const second = await asPerson(people.admin).admin.resolveError({ id });

    expect(second.changed).toBe(false);
    expect(second.resolvedAt.getTime()).toBe(first.resolvedAt.getTime());
    expect(await resolvedAuditRows(id)).toHaveLength(1);
  });

  it("sorts a resolved error after the unresolved ones", async () => {
    const stale = await recordError("fp-resolve-3a", "Resolved, seen later");
    await db.update(errorLog).set({ lastSeenAt: new Date("2026-12-14T12:00:00Z") }).where(eq(errorLog.id, BigInt(stale)));
    const live = await recordError("fp-resolve-3b", "Still live, seen earlier");
    await db.update(errorLog).set({ lastSeenAt: new Date("2026-12-01T12:00:00Z") }).where(eq(errorLog.id, BigInt(live)));

    await asPerson(people.admin).admin.resolveError({ id: stale });

    const { errors } = await asPerson(people.admin).admin.recentErrors({ limit: 200 });
    const order = errors.map((e) => String(e.id));
    expect(order.indexOf(live)).toBeLessThan(order.indexOf(stale));
  });

  it("refuses whoever can't read the page, and an id that isn't one", async () => {
    const id = await recordError("fp-resolve-4", "Not yours to resolve");

    await expect(asPerson(people.agent).admin.resolveError({ id })).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "Permission denied: staff.audit.view",
    });
    expect((await errorRow(id)).resolvedAt).toBeNull();

    await expect(asPerson(people.admin).admin.resolveError({ id: "999999999" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(asPerson(people.admin).admin.resolveError({ id: "abc" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("comes back as unresolved when the same error happens again (the package's upsert)", async () => {
    // The real reporter, on the test database: the same Error object twice
    // gives the same fingerprint, which is what "the same error" means here.
    const reporter = createErrorReporter(db, { logger: { error: () => {}, warn: () => {} } });
    const boom = new Error("Upstream timed out");
    await reporter.report({ error: boom, source: "route" });
    await reporter.report({ error: boom, source: "route" });

    const [before] = await db.select().from(errorLog).where(eq(errorLog.message, "Upstream timed out"));
    if (!before) throw new Error("the reporter wrote nothing");
    expect(before.occurrences).toBe(2);
    expect(before.resolvedAt).toBeNull();

    const id = String(before.id);
    await asPerson(people.admin).admin.resolveError({ id });
    expect((await errorRow(id)).resolvedAt).not.toBeNull();

    await reporter.report({ error: boom, source: "route" });
    const after = await errorRow(id);
    expect(after.occurrences).toBe(3);
    expect(after.resolvedAt).toBeNull();
  });
});
