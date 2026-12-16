import type { Catalog } from "__SCOPE__/permissions";
import { describeTenancyAuditEntry } from "__SCOPE__/tenancy";
import { staffCatalog, tenantCatalog } from "@/permissions/catalog";

/**
 * One audit row's detail, in plain words.
 *
 * The audit log is the one admin screen whose whole job is to be read, and
 * its detail column used to be the row's raw metadata: `{"self":true}` under
 * "Changed a person's name", `{"policy":"email","templateKey":"admin"}` under
 * "Made the first administrator". Right, and useless to the person running
 * the site. This turns the actions the project itself writes into a phrase
 * that follows the action's label; the raw detail stays on the page, behind a
 * disclosure, for anyone who needs the exact value.
 *
 * `metadata` is `jsonb` and stays `unknown`: the column holds whatever the
 * version of the code that wrote the row put there. Every read below checks
 * its shape and falls back to null, which the page renders as nothing extra.
 * Returning null is always safe; returning a wrong phrase is not.
 *
 * Pure, and no database: a server component calls it per row, and a unit test
 * can pin every phrase without a Postgres. Add a case here when a router of
 * your own starts writing an action worth words.
 */
export interface AuditWordsInput {
  readonly action: string;
  readonly metadata: unknown;
  /** The target's display name, when the target is a person whose account still exists. */
  readonly targetName?: string | null;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** A permission key as its catalog label, with the key kept for the people who search logs by it. */
function permissionWords(key: string | null, scope: string | null): string {
  if (key === null) return "a permission";
  const catalog: Catalog = scope === "tenant" ? tenantCatalog : staffCatalog;
  if (catalog.has(key)) return `“${catalog.get(key).label}” (${key})`;
  return key;
}

/** How the first administrator came to be, from the bootstrap policy's mode. */
const BOOTSTRAP_WORDS: Readonly<Record<string, string>> = {
  email: "By the email rule: their address is the one the site was set up to trust",
  "first-user": "As the first person to sign in, on a laptop",
};

/**
 * The phrase shown under the action's label, or null for nothing extra.
 * Written to follow the label: "Changed a person's name" / "Their own".
 */
export function describeAuditEntry(input: AuditWordsInput): string | null {
  const m = record(input.metadata);

  switch (input.action) {
    case "person.renamed": {
      if (m["self"] === true) return "Their own";
      const target = text(input.targetName);
      return target === null ? null : `${target}’s`;
    }

    case "staff.bootstrap.granted":
      return BOOTSTRAP_WORDS[text(m["policy"]) ?? ""] ?? null;

    case "permission.override.granted":
    case "permission.override.revoked":
    case "permission.override.cleared": {
      const what = permissionWords(text(m["permission"]), text(m["targetScope"]));
      const target = text(input.targetName);
      const reason = text(m["reason"]);
      const head =
        input.action === "permission.override.granted"
          ? `${what}${target === null ? "" : `, to ${target}`}, on top of their role`
          : input.action === "permission.override.revoked"
            ? `${what}${target === null ? "" : `, from ${target}`}, although their role includes it`
            : `${what}${target === null ? "" : `, for ${target}`}; their role decides again`;
      return reason === null ? head : `${head}. Reason: ${reason}`;
    }

    case "error.resolved": {
      const message = text(m["message"]);
      const times = typeof m["occurrences"] === "number" && Number.isFinite(m["occurrences"]) ? m["occurrences"] : null;
      const count = times === null ? null : `${times.toLocaleString("en-US")} time${times === 1 ? "" : "s"}`;
      if (message === null) return count === null ? null : `It had happened ${count}`;
      return count === null ? `“${message}”` : `“${message}”, which had happened ${count}`;
    }

    default:
      // The tenancy package describes its own actions (suspensions, invitations,
      // role changes). Anything neither side knows renders nothing extra, and
      // the raw detail is still on the page.
      return describeTenancyAuditEntry(input.action, input.metadata);
  }
}

/** What the action was done to, in plain words; null when the raw detail is all there is to say. */
export function describeAuditTarget(input: {
  readonly resourceType: string | null;
  readonly resourceId: string | null;
  readonly targetName?: string | null;
}): string | null {
  const name = text(input.targetName);
  switch (input.resourceType) {
    case "user":
    case "staff_role":
      return name ?? "A person whose account is gone";
    case "error":
      return input.resourceId === null ? "An error" : `Error #${input.resourceId}`;
    default:
      return name;
  }
}
