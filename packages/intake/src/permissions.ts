/**
 * This package's permission keys, for the app to spread into its own
 * `definePermissions("tenant", { ... })` call beside the other packages'.
 *
 * Four keys because there are four different jobs. Uploading a file and
 * reading what the checks found is everyday office work. Reviewing — asking
 * the AI (which spends money), accepting or rejecting a fix, leaving rows out —
 * changes what will be imported, so it's the owner's or an admin's. Importing
 * (commit) writes into the business's real records. Managing the remembered
 * rules changes how EVERY later file is read, so it is its own key, and
 * "remember this" on a fix asks for it too.
 *
 * Every key is under `intake.*` and nothing else: two packages declaring one
 * key means whichever spread runs last silently wins.
 *
 * Typed structurally, not against @adminigloo/permissions' `PermissionMap`,
 * so this package does not depend on the permissions package to describe four
 * strings; the shape is identical and `definePermissions` accepts it as is.
 */

export interface IntakePermissionDefinition {
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly sealed?: boolean;
  readonly defaultFor?: readonly string[];
}

export const intakePermissions = {
  "intake.upload": {
    label: "Upload files to import",
    description: "Upload a file, see what the checks found in it, download the rows that still need fixing, and send the corrected file back.",
    category: "Imports",
    defaultFor: ["owner", "admin", "member"],
  },
  "intake.review": {
    label: "Review import problems",
    description: "Ask the AI to suggest fixes (which costs money), accept or reject a suggested fix, mark a problem as needing a fix in the file, and leave rows out.",
    category: "Imports",
    defaultFor: ["owner", "admin"],
  },
  "intake.commit": {
    label: "Import checked rows",
    description: "Write the rows that passed every check into the business's records.",
    category: "Imports",
    defaultFor: ["owner", "admin"],
  },
  "intake.rules.manage": {
    label: "Manage import rules",
    description: "Remember a fix so every later file is read the same way, and see or remove the remembered rules.",
    category: "Imports",
    // Owner only by default: a remembered rule changes how every file from
    // now on is read, for everybody in the company.
    defaultFor: ["owner"],
  },
} as const satisfies Record<string, IntakePermissionDefinition>;

export type IntakePermission = keyof typeof intakePermissions;
