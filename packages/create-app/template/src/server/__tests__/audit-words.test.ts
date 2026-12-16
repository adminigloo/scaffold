import { describe, expect, it } from "vitest";
import { describeAuditEntry, describeAuditTarget } from "@/server/audit-words";

/**
 * The audit log in plain words. The first two rows any project writes used to
 * render as `{"self":true}` and `{"policy":"email","templateKey":"admin"}`;
 * these pin what they say now, and that an unknown shape says nothing rather
 * than something wrong.
 */
describe("describeAuditEntry", () => {
  it("a person renaming themselves", () => {
    expect(describeAuditEntry({ action: "person.renamed", metadata: { self: true } })).toBe("Their own");
  });

  it("a person renamed by someone else, named when their account still exists", () => {
    expect(describeAuditEntry({ action: "person.renamed", metadata: { self: false }, targetName: "Sam Lee" })).toBe(
      "Sam Lee’s",
    );
    expect(describeAuditEntry({ action: "person.renamed", metadata: { self: false }, targetName: null })).toBeNull();
  });

  it("the first administrator, by the email rule", () => {
    expect(describeAuditEntry({ action: "staff.bootstrap.granted", metadata: { policy: "email", templateKey: "admin" } })).toBe(
      "By the email rule: their address is the one the site was set up to trust",
    );
    expect(describeAuditEntry({ action: "staff.bootstrap.granted", metadata: { policy: "first-user", templateKey: "admin" } })).toBe(
      "As the first person to sign in, on a laptop",
    );
    // A mode no project has ever written: the label alone, nothing invented.
    expect(describeAuditEntry({ action: "staff.bootstrap.granted", metadata: { policy: "carrier-pigeon" } })).toBeNull();
  });

  it("a permission override, with the catalog's label and the reason", () => {
    const metadata = {
      permission: "staff.audit.view",
      effect: "allow",
      previousEffect: "inherit",
      targetScope: "staff",
      targetTenantId: "*",
      reason: "Covering support this week",
    };
    expect(describeAuditEntry({ action: "permission.override.granted", metadata, targetName: "Sam Lee" })).toBe(
      "“View the audit log” (staff.audit.view), to Sam Lee, on top of their role. Reason: Covering support this week",
    );
    expect(describeAuditEntry({ action: "permission.override.revoked", metadata: { ...metadata, reason: null } })).toBe(
      "“View the audit log” (staff.audit.view), although their role includes it",
    );
    expect(describeAuditEntry({ action: "permission.override.cleared", metadata: { ...metadata, reason: null }, targetName: "Sam Lee" })).toBe(
      "“View the audit log” (staff.audit.view), for Sam Lee; their role decides again",
    );
  });

  it("a permission the catalog no longer declares keeps its key", () => {
    expect(describeAuditEntry({ action: "permission.override.granted", metadata: { permission: "staff.retired.key" } })).toBe(
      "staff.retired.key, on top of their role",
    );
  });

  it("an error marked resolved", () => {
    expect(
      describeAuditEntry({
        action: "error.resolved",
        metadata: { fingerprint: "abc", message: "The private file store failed its check", occurrences: 12 },
      }),
    ).toBe("“The private file store failed its check”, which had happened 12 times");
    expect(describeAuditEntry({ action: "error.resolved", metadata: { message: "Once", occurrences: 1 } })).toBe(
      "“Once”, which had happened 1 time",
    );
    expect(describeAuditEntry({ action: "error.resolved", metadata: {} })).toBeNull();
  });

  it("falls through to the tenancy package's own words for its actions", () => {
    expect(describeAuditEntry({ action: "company.suspended", metadata: { reason: "Unpaid since March" } })).toBe(
      "Reason: Unpaid since March",
    );
  });

  it("says nothing for an action or a shape it does not know", () => {
    expect(describeAuditEntry({ action: "something.else", metadata: { a: 1 } })).toBeNull();
    expect(describeAuditEntry({ action: "person.renamed", metadata: "not an object" })).toBeNull();
    expect(describeAuditEntry({ action: "person.renamed", metadata: null })).toBeNull();
  });
});

describe("describeAuditTarget", () => {
  it("names the person when their account still exists, and says so when it is gone", () => {
    expect(describeAuditTarget({ resourceType: "user", resourceId: "u1", targetName: "Sam Lee" })).toBe("Sam Lee");
    expect(describeAuditTarget({ resourceType: "staff_role", resourceId: "u1", targetName: "Sam Lee" })).toBe("Sam Lee");
    expect(describeAuditTarget({ resourceType: "user", resourceId: "u-gone", targetName: null })).toBe("A person whose account is gone");
  });

  it("numbers an error, and leaves the rest to the raw detail", () => {
    expect(describeAuditTarget({ resourceType: "error", resourceId: "7" })).toBe("Error #7");
    expect(describeAuditTarget({ resourceType: "tenant", resourceId: "t_1" })).toBeNull();
    expect(describeAuditTarget({ resourceType: null, resourceId: null })).toBeNull();
  });
});
