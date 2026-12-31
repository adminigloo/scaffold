import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { DEFAULT_ANSWERS, type Answers } from "../answers.js";
import { planEmit } from "../emit.js";
import { TEMPLATE_DIR } from "./configurations.js";

/**
 * NO SERVER CODE TAKES A VALUE FROM A "use client" ENTRY. In the app router a
 * server module that imports from a client-marked module gets client
 * references, not the values: a component still renders, but an array, a
 * constant or a function is a stand-in, and `AD_TAG_FIELDS.map` throws at
 * request time. The marketing-pro server module did exactly that (0.53.0:
 * `AD_TAG_FIELDS` from `analytics/ads`), so `/admin/marketing` would have
 * thrown on its first visit, and only a live click would have shown it.
 *
 * The client entries are read from each package's tsup config (the build
 * that re-applies the "use client" banner), not listed here, so a new client
 * entry is covered the day it is added. Then every emitted .ts/.tsx file of
 * the all-features projects is read:
 *   - a file that starts "use client" may import anything;
 *   - a server-only file (src/server/**, a route handler, a "use server"
 *     file) may import only types from a client entry;
 *   - any other server file (a page, a layout) may import components
 *     (PascalCase names, which render as client components) and types, but
 *     no other value.
 */

const PACKAGES_DIR = join(__dirname, "..", "..", "..");

/** "@adminigloo/analytics/ads", ".../client", a widget's "." — every import specifier whose module is built with the "use client" banner. */
function clientEntries(scope: string): Set<string> {
  const found = new Set<string>();
  for (const dir of readdirSync(PACKAGES_DIR)) {
    const config = join(PACKAGES_DIR, dir, "tsup.config.ts");
    const manifest = join(PACKAGES_DIR, dir, "package.json");
    if (!existsSync(config) || !existsSync(manifest)) continue;
    const text = readFileSync(config, "utf8");
    if (!text.includes("use client")) continue;
    const pkg = JSON.parse(readFileSync(manifest, "utf8")) as { name: string; exports?: Record<string, unknown> };
    const name = pkg.name.replace(/^@adminigloo\//,`${scope}/`);
    const exported = new Set(Object.keys(pkg.exports ?? { ".": true }));
    // Each build in the config starts at an `entry:`; a build is a client build when its own block carries the banner.
    const blocks = text.split(/\bentry\s*:/).slice(1);
    for (const block of blocks) {
      if (!block.includes("use client")) continue;
      const list = block.match(/^\s*(\[[^\]]*\]|\{[^}]*\})/)?.[1] ?? "";
      for (const [, source] of list.matchAll(/["'](src\/[^"']+)["']/g)) {
        const path = source!.replace(/^src\//, "").replace(/\.(tsx?|jsx?)$/, "").replace(/\/index$/, "");
        const subpath = path === "index" ? "." : `./${path}`;
        if (exported.has(subpath)) found.add(subpath === "." ? name : `${name}/${subpath.slice(2)}`);
      }
    }
  }
  return found;
}

const EVERYTHING: Partial<Answers> = {
  adminShell: "full",
  includeAi: true,
  includeEmail: true,
  includeFeedback: true,
  includeSeoReports: true,
  includeNotifications: true,
  includeStorage: true,
  includeAssistant: true,
  includeMarketing: true,
  includeMarketingPro: true,
  includeEstimator: true,
  includeScheduling: true,
  includeInvoicing: true,
  includeComms: true,
  includeBooking: true,
  includeStore: true,
  includeCustomers: true,
  includeSocial: true,
  includeAeo: true,
  includeAnalytics: true,
  includeSeo: true,
};

function isServerOnly(path: string, file: ts.SourceFile): boolean {
  if (/^src\/server\//.test(path) || /(^|\/)route\.tsx?$/.test(path)) return true;
  const first = file.statements[0];
  return first !== undefined && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use server";
}

function isClient(file: ts.SourceFile): boolean {
  const first = file.statements[0];
  return first !== undefined && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use client";
}

const isComponentName = (name: string) => /^[A-Z][a-z]/.test(name);

async function violations(overrides: Partial<Answers>): Promise<string[]> {
  const answers: Answers = { ...DEFAULT_ANSWERS, projectName: "kit-back-office", ...EVERYTHING, ...overrides };
  const client = clientEntries(answers.scope);
  const plan = await planEmit(TEMPLATE_DIR, "/out", answers);
  const found: string[] = [];
  for (const [rawPath, contents] of plan.files) {
    const path = rawPath.replace(/\\/g, "/").replace(/^\/out\//, "");
    if (!/\.tsx?$/.test(path) || /(^|\/)__tests__\/|\.test\.tsx?$/.test(path)) continue;
    const file = ts.createSourceFile(path, contents, ts.ScriptTarget.ES2022, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    if (isClient(file)) continue;
    const serverOnly = isServerOnly(path, file);
    for (const statement of file.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const from = statement.moduleSpecifier.text;
      if (!client.has(from)) continue;
      const clause = statement.importClause;
      if (!clause || clause.isTypeOnly) continue;
      const names: string[] = [];
      if (clause.name) names.push(clause.name.text);
      if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) names.push(`* as ${clause.namedBindings.name.text}`);
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const element of clause.namedBindings.elements) if (!element.isTypeOnly) names.push((element.propertyName ?? element.name).text);
      }
      const bad = serverOnly ? names : names.filter((name) => !isComponentName(name));
      if (bad.length) found.push(`${path} imports ${bad.join(", ")} from "${from}" (a "use client" entry)${serverOnly ? " in server-only code" : ""}`);
    }
  }
  return found;
}

describe("the client boundary", () => {
  it("finds the client entries it is meant to guard (analytics' ads, client and dashboard among them)", () => {
    const entries = clientEntries("@adminigloo");
    expect(entries).toContain("@adminigloo/analytics/ads");
    expect(entries).toContain("@adminigloo/analytics/client");
    expect(entries).toContain("@adminigloo/analytics/dashboard");
    expect(entries).not.toContain("@adminigloo/analytics");
    expect(entries).not.toContain("@adminigloo/analytics/server-conversions");
  });

  it("a companies project with every feature: no server file takes a value from a client entry", async () => {
    expect(await violations({ tenantNoun: "Company", businessModel: "subscription" })).toEqual([]);
  }, 120_000);

  it("one business with every feature: the same", async () => {
    expect(await violations({ tenantNoun: "none", businessModel: "one-time" })).toEqual([]);
  }, 120_000);
});
