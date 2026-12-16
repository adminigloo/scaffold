import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWERS, type Answers } from "../answers.js";
import { planEmit, type EmitPlan } from "../emit.js";
import { TEMPLATE_DIR } from "./configurations.js";

/**
 * RESOLVE ON ERRORS, AND AN AUDIT LOG IN PLAIN WORDS (create-app 0.45), brought
 * home from a project this generator made. A signed-in walk through its admin
 * found that the Errors page had no way to mark anything resolved (the package
 * clears `resolved_at` on a repeat, but nothing ever set it), and that the
 * Audit log's detail column was raw metadata: `{"self":true}` under "Changed a
 * person's name".
 *
 * These pin what the generator writes. The behavior runs in a generated
 * project: src/server/__tests__/admin-errors.test.ts (the mutation, on an
 * in-process Postgres) and audit-words.test.ts (every phrase).
 */
const sep = (path: string) => join(...path.split("/"));
const answers = (overrides: Partial<Answers> = {}): Answers => ({ ...DEFAULT_ANSWERS, projectName: "acme", ...overrides });
const plan = (overrides: Partial<Answers> = {}): Promise<EmitPlan> => planEmit(TEMPLATE_DIR, "/out", answers(overrides));
function file(p: EmitPlan, path: string): string {
  const body = p.files.get(sep(path));
  if (body === undefined) throw new Error(`the plan has no ${path}`);
  return body;
}

const FULL: Partial<Answers> = { adminShell: "full" };
const MINIMAL: Partial<Answers> = { adminShell: "minimal" };

describe("Resolve on Errors", () => {
  it("the admin router has resolveError on the page's own key, in one transaction with its audit row", async () => {
    const admin = file(await plan(), "src/server/routers/admin.ts");
    expect(admin).toContain('resolveError: requireStaff("staff.audit.view")');
    expect(admin).toContain('.input(z.object({ id: z.string().regex(/^\\d{1,18}$/, "not an error id") }))');
    expect(admin).toContain('.for("update");');
    expect(admin).toContain("await tx.update(errorLog).set({ resolvedAt }).where(eq(errorLog.id, id));");
    expect(admin).toContain('action: "error.resolved",');
    expect(admin).toContain('resourceType: "error",');
    // Idempotent: the second press answers with the stamp it has.
    expect(admin).toContain("if (row.resolvedAt) return { resolvedAt: row.resolvedAt, changed: false as const };");
    // Cut, not whole: a message can carry a request body.
    expect(admin).toContain("message: row.message.slice(0, 200),");
  });

  it("the audit registry declares error.resolved, not sensitive, in every configuration", async () => {
    for (const overrides of [{}, { tenantNoun: "none" as const }, { adminShell: "none" as const }]) {
      const audit = file(await plan(overrides), "src/server/audit.ts");
      expect(audit).toContain('"error.resolved": {\n    label: "Marked an error resolved",\n  },');
      expect(audit.slice(audit.indexOf('"error.resolved"'), audit.indexOf("} as const;"))).not.toContain("sensitive");
    }
  });

  it("the Errors page (admin-full) has a Resolve button on every unresolved row, and says plainly what it is", async () => {
    const p = await plan(FULL);
    const page = file(p, "app/admin/errors/page.tsx");
    expect(page).toContain('import { ResolveErrorButton } from "@/components/admin/ResolveErrorButton";');
    expect(page).toContain('<ResolveErrorButton id={String(row.id)} label={row.message.slice(0, 80)} />');
    expect(page).toContain("{!row.resolvedAt && (");
    expect(page).toContain("Resolved {day(row.resolvedAt)}");
    expect(page).toContain("Comes back as unresolved on its own if it happens again.");
    // Plain words, not a code comment, for the person running the site.
    expect(page).toContain('description="Every problem the site has caught, one row per distinct error, unresolved first; the count is how many times it has happened."');
    expect(page).toContain('<EmptyState title="Nothing has gone wrong">');
    expect(page).not.toContain("errorFingerprint");
    expect(page).not.toContain("src/server/trpc.ts");

    const button = file(p, "src/components/admin/ResolveErrorButton.tsx");
    expect(button.startsWith('"use client";')).toBe(true);
    expect(button).toContain("api.admin.resolveError.useMutation({");
    expect(button).toContain("onSuccess: () => router.refresh(),");
    expect(button).toContain('{resolve.isPending ? "Resolving…" : "Resolve"}');
    expect(button).toContain('<span role="alert" className="text-xs text-danger">');
  });

  it("a minimal admin shell has the mutation and no Errors page, so the button is not written", async () => {
    const p = await plan(MINIMAL);
    expect(file(p, "src/server/routers/admin.ts")).toContain("resolveError: requireStaff");
    expect(p.files.has(sep("app/admin/errors/page.tsx"))).toBe(false);
    expect(p.files.has(sep("src/components/admin/ResolveErrorButton.tsx"))).toBe(false);
  });

  it("ships the proof: admin-errors.test.ts runs in the generated project's unit suite", async () => {
    const test = file(await plan(), "src/server/__tests__/admin-errors.test.ts");
    expect(test).toContain('vi.mock("@/db", async () => {');
    expect(test).toContain("admin.resolveError({ id })");
    expect(test).toContain("comes back as unresolved when the same error happens again");
    expect(test).not.toContain("__SCOPE__");
  });
});

describe("the Audit log in plain words", () => {
  it("src/server/audit-words.ts is written for every configuration, with the project's scope", async () => {
    for (const overrides of [{}, { tenantNoun: "none" as const }, { adminShell: "none" as const }, { scope: "@acme" }]) {
      const p = await plan(overrides);
      const words = file(p, "src/server/audit-words.ts");
      expect(words).toContain("export function describeAuditEntry(input: AuditWordsInput): string | null {");
      expect(words).toContain("export function describeAuditTarget(input: {");
      expect(words).toContain(`import { describeTenancyAuditEntry } from "${answers(overrides).scope}/tenancy";`);
      expect(words).toContain('import { staffCatalog, tenantCatalog } from "@/permissions/catalog";');
      expect(words).not.toContain("__SCOPE__");
      // Every action the generated admin router writes has words; the rest
      // falls through to the tenancy package, and unknown shapes say nothing.
      for (const action of ["person.renamed", "staff.bootstrap.granted", "permission.override.granted", "permission.override.revoked", "permission.override.cleared", "error.resolved"]) {
        expect(words).toContain(`case "${action}":`);
      }
      expect(words).toContain("return describeTenancyAuditEntry(input.action, input.metadata);");
      expect(file(p, "src/server/__tests__/audit-words.test.ts")).toContain('import { describeAuditEntry, describeAuditTarget } from "@/server/audit-words";');
    }
  });

  it("recentAudit names the person an action was done to, through a second join on users", async () => {
    const admin = file(await plan(), "src/server/routers/admin.ts");
    expect(admin).toContain('import { alias } from "drizzle-orm/pg-core";');
    expect(admin).toContain('const target = alias(users, "target");');
    expect(admin).toContain("targetName: target.displayName,");
    expect(admin).toContain('or(eq(auditLog.resourceType, "user"), eq(auditLog.resourceType, "staff_role")),');
    expect(admin).toContain("eq(target.id, auditLog.resourceId),");
  });

  it("the Audit log page reads in words, with the raw row behind a disclosure", async () => {
    const page = file(await plan(MINIMAL), "app/admin/audit/page.tsx");
    expect(page).toContain('import { describeAuditEntry, describeAuditTarget } from "@/server/audit-words";');
    expect(page).toContain('description="Who changed what, newest first. Rows are written as things happen and are never edited or removed, so what you read here is what happened."');
    expect(page).toContain("<TH>Who</TH>");
    expect(page).toContain("<TH>What happened</TH>");
    expect(page).toContain("<TH>Details</TH>");
    expect(page).toContain("const words = describeAuditEntry(entry);");
    expect(page).toContain("const target = describeAuditTarget(entry);");
    expect(page).toContain('?? "The site itself"}');
    expect(page).toContain("while {entry.actorImpersonatedBy} was signed in as them");
    expect(page).toContain("<RawDetail entry={entry} />");
    expect(page).toContain('<summary className="cursor-pointer text-xs text-ink-muted hover:text-ink">Raw detail</summary>');
    // The raw key and the truncated JSON no longer sit in the row itself.
    expect(page).not.toContain("function summarise(");
    expect(page).not.toContain("defineAuditedActions");
  });

  it("the empty states take the project's own noun for a tenant", async () => {
    const companies = file(await plan({ ...MINIMAL, tenantNoun: "Company" }), "app/admin/audit/page.tsx");
    expect(companies).toContain("handing a company to a new owner");
    expect(companies).toContain("changes a role, a permission, a company or a person's name.");
    const single = file(await plan({ ...MINIMAL, tenantNoun: "none" }), "app/admin/audit/page.tsx");
    expect(single).toContain("handing a workspace to a new owner");
    expect(single).not.toContain("__TENANT_LABEL");
  });
});
