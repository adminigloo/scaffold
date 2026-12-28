import type { IntakePermission } from "./permissions.js";

/**
 * Every route of the intake handler, as data. The package's own tests call
 * `handle` once per row and assert it routed to that kind and reached its row
 * lookup; a companies project's isolation proof can drive every row as
 * another company once create-app wires this package in (not in 0.1).
 */
export interface IntakeRoute<K extends string = string> {
  readonly kind: K;
  readonly method: "GET" | "POST";
  /** Relative to the handler's mount, e.g. "v1/admin/uploads/{upload}/commit". */
  readonly path: string;
  readonly permission: IntakePermission;
  readonly query?: Readonly<Record<string, string>>;
  /** The smallest body the route accepts. Placeholders allowed in string values. */
  readonly body?: unknown;
}

export type IntakeAdminRouteKind =
  | "targets"
  | "uploads-list"
  | "upload-create"
  | "upload-get"
  | "upload-issues"
  | "upload-rows"
  | "upload-escalate"
  | "upload-commit"
  | "upload-corrections"
  | "upload-exclude"
  | "upload-recheck"
  | "upload-deferred-csv"
  | "issue-accept"
  | "issue-reject"
  | "issue-source-fix"
  | "rules-list"
  | "rule-remove";

/** The one permission each route asks `authorize` for. */
export const INTAKE_ADMIN_ROUTE_PERMISSIONS: Readonly<Record<IntakeAdminRouteKind, IntakePermission>> = {
  targets: "intake.upload",
  "uploads-list": "intake.upload",
  "upload-create": "intake.upload",
  "upload-get": "intake.upload",
  "upload-issues": "intake.upload",
  "upload-rows": "intake.upload",
  "upload-escalate": "intake.review",
  "upload-commit": "intake.commit",
  "upload-corrections": "intake.upload",
  "upload-exclude": "intake.review",
  "upload-recheck": "intake.review",
  "upload-deferred-csv": "intake.upload",
  "issue-accept": "intake.review",
  "issue-reject": "intake.review",
  "issue-source-fix": "intake.review",
  "rules-list": "intake.rules.manage",
  "rule-remove": "intake.rules.manage",
};

function freeze<T extends readonly IntakeRoute[]>(routes: T): T {
  for (const route of routes) Object.freeze(route);
  return Object.freeze(routes) as T;
}

/** A one-row CSV for the probes: enough to get past the body's checks to the row lookup. */
export const INTAKE_PROBE_CSV = "Name\nIsolation probe\n";

/**
 * Entities: `{upload}` (an upload), `{issue}` (one of its issue groups),
 * `{rule}` (a remembered rule), `{target}` (a target key). A placeholder in
 * the PATH means the route reads that row inside the company the request
 * resolved to: another company's is "not found", exactly like one that
 * doesn't exist.
 *
 * Two routes ask a SECOND key when the body asks for more: accepting with
 * `remember: true` also needs `intake.rules.manage`, and sending corrections
 * imports the newly-ready rows only when the caller also has `intake.commit`.
 */
export const INTAKE_ADMIN_ROUTES: readonly IntakeRoute<IntakeAdminRouteKind>[] = freeze([
  { kind: "targets", method: "GET", path: "v1/admin/targets", permission: "intake.upload" },
  { kind: "uploads-list", method: "GET", path: "v1/admin/uploads", permission: "intake.upload" },
  { kind: "upload-create", method: "POST", path: "v1/admin/uploads", permission: "intake.upload", body: { targetKey: "{target}", fileName: "probe.csv", csv: INTAKE_PROBE_CSV } },
  { kind: "upload-get", method: "GET", path: "v1/admin/uploads/{upload}", permission: "intake.upload" },
  { kind: "upload-issues", method: "GET", path: "v1/admin/uploads/{upload}/issues", permission: "intake.upload" },
  { kind: "upload-rows", method: "GET", path: "v1/admin/uploads/{upload}/rows", permission: "intake.upload", query: { status: "deferred" } },
  { kind: "upload-escalate", method: "POST", path: "v1/admin/uploads/{upload}/escalate", permission: "intake.review", body: {} },
  { kind: "upload-commit", method: "POST", path: "v1/admin/uploads/{upload}/commit", permission: "intake.commit", body: {} },
  { kind: "upload-corrections", method: "POST", path: "v1/admin/uploads/{upload}/corrections", permission: "intake.upload", body: { csv: INTAKE_PROBE_CSV } },
  { kind: "upload-exclude", method: "POST", path: "v1/admin/uploads/{upload}/exclude", permission: "intake.review", body: { rowIndexes: [0] } },
  { kind: "upload-recheck", method: "POST", path: "v1/admin/uploads/{upload}/recheck", permission: "intake.review", body: {} },
  { kind: "upload-deferred-csv", method: "GET", path: "v1/admin/uploads/{upload}/deferred.csv", permission: "intake.upload" },
  { kind: "issue-accept", method: "POST", path: "v1/admin/issues/{issue}/accept", permission: "intake.review", body: {} },
  { kind: "issue-reject", method: "POST", path: "v1/admin/issues/{issue}/reject", permission: "intake.review", body: {} },
  { kind: "issue-source-fix", method: "POST", path: "v1/admin/issues/{issue}/source-fix", permission: "intake.review", body: {} },
  { kind: "rules-list", method: "GET", path: "v1/admin/rules", permission: "intake.rules.manage" },
  { kind: "rule-remove", method: "POST", path: "v1/admin/rules/{rule}/remove", permission: "intake.rules.manage", body: {} },
] as const);
