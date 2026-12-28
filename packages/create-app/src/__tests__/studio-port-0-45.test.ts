import { join, posix } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWERS, type Answers } from "../answers.js";
import { planEmit, type EmitPlan } from "../emit.js";
import { PAGES_TEST_HELPERS } from "../pages-test-emit.js";
import { TEMPLATE_DIR } from "./configurations.js";
import { upgradeNotesFor } from "../upgrade-notes.js";
import generatedProjectConfig from "../../template/vitest.config.js";

/**
 * WHAT ADMINIGLOO-STUDIO LEARNED, BROUGHT HOME (create-app 0.45). The studio is
 * a project this generator made, and its own commits fixed things every
 * project has:
 *
 *   - B1 "Skip to content" on every page, landing on `id="content"` (5bb1e9d);
 *   - B2 the pages test also checks the skip link and the heading order;
 *   - B3 the unit project's timeout is 30 s (81ee6d7): PGlite suites passed
 *     5 s and then 15 s on a cold start under load;
 *   - B4 the project's own tables in src/db/app-schema.ts (d2c1c77): the old
 *     advice, "define them below `schema` and add them to it", throws a
 *     ReferenceError the moment the module loads;
 *   - B5 the project's own alert kinds in src/server/app-alerts.ts (d2c1c77),
 *     instead of hand edits to the generated alerts.ts;
 *   - B6 every photo sent to be read logged at the route, with spend alerts
 *     and a screen (d2c1c77, 5cf9044; estimator 0.8's photo log);
 *   - B7 /estimate ready in the first HTML, its title the page's <h1>
 *     (81ee6d7; estimator 0.8's publicConfigFor, estimator-widget 0.9);
 *   - B9 the error boundaries load Button, not the whole ui barrel.
 *
 * These pin what the generator writes. The behaviour runs in a generated
 * project (`pnpm test`, `pnpm test:pages` after a build).
 */
const sep = (path: string) => join(...path.split("/"));
const answers = (overrides: Partial<Answers> = {}): Answers => ({ ...DEFAULT_ANSWERS, projectName: "acme", ...overrides });
const plan = (overrides: Partial<Answers> = {}): Promise<EmitPlan> => planEmit(TEMPLATE_DIR, "/out", answers(overrides));
function file(p: EmitPlan, path: string): string {
  const body = p.files.get(sep(path));
  if (body === undefined) throw new Error(`the plan has no ${path}`);
  return body;
}
/** Comments out, so a test reads the code and not what a comment says about it. */
const code = (source: string) => source.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const SINGLE: Partial<Answers> = { tenantNoun: "none", adminShell: "minimal" };
const COMPANIES: Partial<Answers> = { tenantNoun: "Organization" };

// ---------------------------------------------------------------------------
// B1: Skip to content
// ---------------------------------------------------------------------------

describe("B1: every page starts with 'Skip to content'", () => {
  it("SkipLink goes to #content, hidden until it has focus", async () => {
    const link = file(await plan(), "src/components/SkipLink.tsx");
    expect(link).toContain('export const SKIP_TARGET = "content";');
    expect(code(link)).toContain("href={`#${SKIP_TARGET}`}");
    expect(code(link)).toMatch(/className="sr-only focus:not-sr-only /);
    expect(code(link)).toContain("Skip to content");
  });

  it("SiteFrame draws it first in both shapes, and wraps the page in the target", async () => {
    const frame = code(file(await plan(COMPANIES), "src/components/SiteFrame.tsx"));
    // The public site: the skip link, then the header.
    expect(frame).toMatch(/<div className="flex min-h-dvh flex-col">\s*<SkipLink \/>\s*<header/);
    // The work area: the skip link before the drawer's backdrop and the sidebar.
    expect(frame).toMatch(/<div className="min-h-dvh lg:flex">\s*<SkipLink \/>\s*\{open \?/);
    // Both wrap the page in the element it lands on, focusable by the jump.
    const targets = [...frame.matchAll(/<div id=\{SKIP_TARGET\} tabIndex=\{-1\} className=\{`([^`]*)`\}>\s*\{props\.children\}/g)];
    expect(targets.map((m) => m[1])).toEqual(["flex-1 ${SKIP_TARGET_CLASS}", "min-w-0 flex-1 ${SKIP_TARGET_CLASS}"]);
  });

  it("a company's home page and its other public pages have one too", async () => {
    const p = await plan(COMPANIES);
    const home = code(file(p, "src/components/CompanyHome.tsx"));
    expect(home).toMatch(/<div className="flex min-h-dvh flex-col bg-canvas">\s*<SkipLink \/>\s*<header/);
    expect(home).toContain("<section id={SKIP_TARGET} tabIndex={-1} aria-label={company.name}");
    const gate = [...p.files.entries()].find(([, body]) => body.includes("export async function PublicCompanyGate"));
    expect(gate, "no PublicCompanyGate in a companies project").toBeDefined();
    expect(code(gate![1])).toMatch(/<SkipLink \/>\s*<CompanyBrandBar company=\{company\} \/>\s*<div id=\{SKIP_TARGET\} tabIndex=\{-1\}/);
  });
});

// ---------------------------------------------------------------------------
// B2: the pages test reads the skip link and the heading order
// ---------------------------------------------------------------------------

/** The helpers exactly as the generated test carries them, run here. */
function helpers(): {
  firstLinkHref(html: string): string | null;
  headingSkips(html: string): string[];
} {
  const js = ts.transpileModule(PAGES_TEST_HELPERS, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function(`${js}\nreturn { firstLinkHref, headingSkips };`)() as ReturnType<typeof helpers>;
}

describe("B2: the generated pages test checks the skip link and heading order", () => {
  it("carries the helpers and asks of every page", async () => {
    const test = file(await plan(SINGLE), "tests/pages/public-pages.test.ts");
    expect(test).toContain(PAGES_TEST_HELPERS);
    expect(test).toContain('it.each(PAGES)("%s starts with a skip link to the page"');
    expect(test).toContain('it.each(PAGES)("%s: no heading after the <h1> skips a level"');
    // Each page is fetched once for the three checks.
    expect(test).toContain("const pages = new Map<string, Promise<");
  });

  it("finds the first link", () => {
    const { firstLinkHref } = helpers();
    expect(firstLinkHref('<body><a class="sr-only" href="#content">Skip</a><header><a href="/">Acme</a></header>')).toBe("#content");
    expect(firstLinkHref('<header><a href="/">Acme</a></header><a href="#content">Skip</a>')).toBe("/");
    expect(firstLinkHref("<p>no links</p>")).toBeNull();
  });

  it("reports a level skipped after the <h1>, and nothing for going back up", () => {
    const { headingSkips } = helpers();
    expect(headingSkips("<h1>Pricing</h1><h2>Plans</h2><h3>Pro</h3><h2>Questions</h2><h3>Billing</h3>")).toEqual([]);
    // Back up any number of levels is fine.
    expect(headingSkips("<h1>A</h1><h2>B</h2><h3>C</h3><h4>D</h4><h2>E</h2>")).toEqual([]);
    expect(headingSkips('<h1 class="x">Estimate</h1><h3 class="y">Your <em>steps</em></h3>')).toEqual(['h1 "Estimate" → h3 "Your steps"']);
    expect(headingSkips("<h1>A</h1><h2>B</h2><h4>C</h4>")).toEqual(['h2 "B" → h4 "C"']);
    // Headings before the <h1> (a header's) aren't held to it.
    expect(headingSkips("<h3>Menu</h3><h1>Page</h1><h2>Part</h2>")).toEqual([]);
    // No <h1>: the <h1> test reports that.
    expect(headingSkips("<h2>A</h2><h4>B</h4>")).toEqual([]);
    // <header> and <hr> aren't headings.
    expect(headingSkips("<header>x</header><h1>A</h1><hr><h2>B</h2>")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// B3: a 30 s unit timeout
// ---------------------------------------------------------------------------

describe("B3: the generated unit tests get 30 seconds", () => {
  it("sets testTimeout on the unit project, not Vitest's 5 s default", () => {
    const projects = (generatedProjectConfig as { test?: { projects?: { test?: { name?: string; testTimeout?: number } }[] } }).test?.projects ?? [];
    const unit = projects.find((project) => project.test?.name === "unit");
    expect(unit?.test?.testTimeout).toBe(30_000);
  });
});

// ---------------------------------------------------------------------------
// B4: the project's own tables
// ---------------------------------------------------------------------------

describe("B4: the project's own tables go in src/db/app-schema.ts", () => {
  it("schema.ts imports it, re-exports it for drizzle-kit and spreads it into schema", async () => {
    for (const overrides of [SINGLE, COMPANIES, { businessModel: "both" as const, includeNotifications: true, includeStorage: true }]) {
      const schema = file(await plan(overrides), "src/db/schema.ts");
      const body = code(schema);
      expect(body).toContain('import * as appSchema from "./app-schema";');
      expect(body).toContain('export * from "./app-schema";');
      expect(body).toMatch(/export const schema = \{[\s\S]*\.\.\.appSchema,\n\};\s*$/);
      // The old advice threw a ReferenceError at load; it's gone, and nothing
      // is declared after `schema`.
      expect(schema).not.toContain("tables go below");
      expect(schema).not.toContain("Then add each one to the `schema` object above");
      expect(body.slice(body.indexOf("export const schema"))).not.toMatch(/\bpgTable\(/);
    }
  });

  it("app-schema.ts starts as an empty module, with how to add a table", async () => {
    const own = file(await plan(), "src/db/app-schema.ts");
    expect(code(own).trim()).toBe("export {};");
    expect(own).toContain('import { idColumn, createdAt, updatedAt, amountMinor } from "@adminigloo/db";');
    expect(own).toContain("pnpm db:generate");
  });

  it("is written for every configuration", async () => {
    for (const overrides of [SINGLE, COMPANIES, { tenantNoun: "none" as const, adminShell: "none" as const }]) {
      expect((await plan(overrides)).files.has(sep("src/db/app-schema.ts"))).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// B5: the project's own alert kinds
// ---------------------------------------------------------------------------

describe("B5: the project's own alert kinds go in src/server/app-alerts.ts", () => {
  const ALERTS: Partial<Answers> = { includeNotifications: true, includeEstimator: true, includeScheduling: true, includeComms: true, includeEmail: true, includeStorage: true };

  it("one business: composed into the registry, the hrefs and the staff keys", async () => {
    const p = await plan({ ...SINGLE, ...ALERTS });
    const alerts = code(file(p, "src/server/alerts.ts"));
    expect(alerts).toContain('import { APP_ALERT_HREFS, APP_ALERT_KINDS, APP_ALERT_STAFF_KEYS } from "@/server/app-alerts";');
    expect(alerts).toMatch(/defineAlertRegistry\(\[[^\]]*, APP_ALERT_KINDS\]\)/);
    expect(alerts).toMatch(/export const ALERT_HREFS = \{[\s\S]*?\.\.\.APP_ALERT_HREFS,\n\} as const;/);
    expect(alerts).toMatch(/\.\.\.APP_ALERT_STAFF_KEYS, \.\.\.ALERTS_STAFF_KEYS \}/);
    const own = code(file(p, "src/server/app-alerts.ts"));
    expect(own).toContain("export const APP_ALERT_KINDS = defineAlertKinds({ kinds: [] });");
    expect(own).toContain("export const APP_ALERT_HREFS = {} as const;");
    expect(own).toContain("export const APP_ALERT_STAFF_KEYS: Readonly<Record<string, string>> = {};");
  });

  it("companies: composed into the registry and the hrefs; who gets one is the company's roles", async () => {
    const p = await plan({ ...COMPANIES, ...ALERTS });
    const alerts = code(file(p, "src/server/alerts.ts"));
    expect(alerts).toContain('import { APP_ALERT_HREFS, APP_ALERT_KINDS } from "@/server/app-alerts";');
    expect(alerts).toMatch(/defineAlertRegistry\(\[tenancyAlertKinds, [^\]]*, APP_ALERT_KINDS\]\)/);
    expect(alerts).toContain("...APP_ALERT_HREFS,");
    const own = file(p, "src/server/app-alerts.ts");
    expect(code(own)).not.toContain("APP_ALERT_STAFF_KEYS");
    expect(own).toContain("src/permissions/catalog.ts");
  });

  it("imports nothing but the notifications package, so alerts.ts can import it statically", async () => {
    for (const overrides of [SINGLE, COMPANIES]) {
      const own = file(await plan({ ...overrides, ...ALERTS }), "src/server/app-alerts.ts");
      expect([...code(own).matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1])).toEqual(["@adminigloo/notifications"]);
    }
  });

  it("isn't written without alerts", async () => {
    expect((await plan({ ...SINGLE })).files.has(sep("src/server/app-alerts.ts"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// B9: the error boundaries load one button, not the design system
// ---------------------------------------------------------------------------

/** Every project module a file reaches through static value imports ("@/…" and relative), by emitted path. */
function reachable(p: EmitPlan, from: string): Set<string> {
  const resolve = (spec: string, importer: string): string | null => {
    const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : posix.join(posix.dirname(importer), spec);
    for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
      if (p.files.has(sep(candidate))) return candidate;
    }
    return null;
  };
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length > 0) {
    const at = queue.pop()!;
    if (seen.has(at)) continue;
    seen.add(at);
    const body = p.files.get(sep(at)) ?? "";
    for (const m of body.matchAll(/^import(?!\s+type\b)[^"']*["']((?:@\/|\.\.?\/)[^"']+)["']/gm)) {
      const next = resolve(m[1]!, at);
      if (next) queue.push(next);
    }
  }
  return seen;
}

describe("B9: an error boundary loads Button, not the @/components/ui barrel", () => {
  it("ErrorScreen imports the button module itself", async () => {
    const screen = code(file(await plan(), "src/components/ErrorScreen.tsx"));
    expect(screen).toContain('import { Button, buttonClass } from "@/components/ui/Button";');
    expect(screen).not.toMatch(/from "@\/components\/ui";/);
  });

  it("no error boundary reaches the barrel", async () => {
    const p = await plan({ businessModel: "both", adminShell: "full", tenantNoun: "none", includeMarketing: true });
    const boundaries = [...p.files.keys()].map((k) => k.split("\\").join("/")).filter((k) => /(^|\/)(global-)?error\.tsx$/.test(k));
    expect(boundaries.length).toBeGreaterThan(3);
    // The walk follows the boundary to the screen and the screen to the button.
    expect([...reachable(p, "app/error.tsx")]).toEqual(expect.arrayContaining(["src/components/ErrorScreen.tsx", "src/components/ui/Button.tsx", "src/components/ui/cx.ts"]));
    for (const boundary of boundaries) {
      expect([...reachable(p, boundary)], boundary).not.toContain("src/components/ui/index.ts");
    }
  });
});

// ---------------------------------------------------------------------------
// The upgrade note
// ---------------------------------------------------------------------------

describe("an upgrade from 0.44 says where the project's own tables, alert kinds and skip link go", () => {
  it("names each, once, and only to a project that has them", () => {
    const withAlerts = upgradeNotesFor(answers({ ...SINGLE, includeNotifications: true }), "0.44.3").join("\n");
    expect(withAlerts).toContain("src/db/app-schema.ts");
    expect(withAlerts).toContain("src/server/app-alerts.ts (APP_ALERT_KINDS, APP_ALERT_HREFS and APP_ALERT_STAFF_KEYS)");
    expect(withAlerts).toContain("src/components/SkipLink.tsx");
    const companies = upgradeNotesFor(answers({ ...COMPANIES, includeNotifications: true }), "0.44.3").join("\n");
    expect(companies).toContain("src/server/app-alerts.ts (APP_ALERT_KINDS, APP_ALERT_HREFS)");
    expect(upgradeNotesFor(answers(SINGLE), "0.44.3").join("\n")).not.toContain("app-alerts");
    // NEGATIVE CONTROL: a project already on 0.45 isn't told again.
    expect(upgradeNotesFor(answers({ ...SINGLE, includeNotifications: true }), "0.45.0").join("\n")).not.toMatch(/app-schema|app-alerts|SkipLink/);
  });
});

// ---------------------------------------------------------------------------
// B6: photo reading, written down
// ---------------------------------------------------------------------------

describe("B6: every photo sent to be read is written down, with alerts and a screen", () => {
  const PHOTOS: Partial<Answers> = { includeEstimator: true, includeAi: true, includeNotifications: true };

  it("the public routes always go through withEstimatorPhotoLog, which wraps only where a model reads photos", async () => {
    const single = await plan({ ...SINGLE, ...PHOTOS });
    expect(code(file(single, "app/api/estimator/[...path]/route.ts"))).toContain("const estimator = withEstimatorPhotoLog(createEstimatorHandlers({");
    const companies = await plan({ ...COMPANIES, ...PHOTOS });
    const glue = code(file(companies, "src/server/estimator.ts"));
    expect(glue.match(/return withEstimatorPhotoLog\(createEstimatorHandlers\(\{/g)).toHaveLength(2);

    const wraps = code(file(single, "src/server/estimator-photo-log.ts"));
    expect(wraps).toContain("return withPhotoRequestLog(handlers, {");
    expect(wraps).toContain("tenantId: ESTIMATOR_TENANT,");
    expect(wraps).toContain("defer: (task) => after(task),");
    expect(wraps).toContain('const { alertOnEstimatorPhotos } = await import("@/server/alerts");');
    const companyWraps = code(file(companies, "src/server/estimator-photo-log.ts"));
    expect(companyWraps).toContain("return withPhotoRequestLog(handlers, {");
    expect(companyWraps).not.toMatch(/ESTIMATOR_TENANT|primary/);

    // Without --ai: the same seam, the handlers as they are.
    const noAi = code(file(await plan({ ...SINGLE, includeEstimator: true }), "src/server/estimator-photo-log.ts"));
    expect(noAi).toMatch(/export function withEstimatorPhotoLog\(handlers: EstimatorHandlers\): EstimatorHandlers \{\s*return handlers;\s*\}/);
    expect(noAi).not.toContain("withPhotoRequestLog");
  });

  it("classifies bots with the visit counter's list when there is one", async () => {
    expect(code(file(await plan({ ...SINGLE, ...PHOTOS, includeAnalytics: true }), "src/server/estimator-photo-log.ts"))).toContain(
      "isBotLike: (userAgent) => classifyCrawler(userAgent) !== null,",
    );
    expect(code(file(await plan({ ...SINGLE, ...PHOTOS }), "src/server/estimator-photo-log.ts"))).not.toContain("isBotLike");
  });

  it("registers the photo alert kinds and checks them after each photo, in both modes", async () => {
    for (const [mode, overrides, href] of [
      ["single", SINGLE, "/admin/estimator/photos"],
      ["companies", COMPANIES, "/app/estimates/photos"],
    ] as const) {
      const alerts = code(file(await plan({ ...overrides, ...PHOTOS }), "src/server/alerts.ts"));
      expect(alerts, mode).toMatch(/defineAlertRegistry\(\[[^\]]*estimatorAlertKinds, estimatorPhotoAlertKinds[^\]]*\]\)/);
      expect(alerts, mode).toContain(`estimatorPhotos: "${href}",`);
      expect(alerts, mode).toContain("export async function alertOnEstimatorPhotos(tenantId: string, now: Date = new Date()): Promise<void> {");
      expect(alerts, mode).toContain("href: ALERT_HREFS.estimatorPhotos,");
    }
    // A company's alerts are held to the site's ceiling on its budget.
    expect(code(file(await plan({ ...COMPANIES, ...PHOTOS }), "src/server/alerts.ts"))).toContain("aiBudgetCeilingCents: ESTIMATOR_AI_CEILING_CENTS,");
    // No model, no photo alerts.
    const noAi = code(file(await plan({ ...SINGLE, includeEstimator: true, includeNotifications: true }), "src/server/alerts.ts"));
    expect(noAi).not.toContain("estimatorPhotoAlertKinds");
    expect(noAi).not.toContain("alertOnEstimatorPhotos");
  });

  it("the screen: the business's /admin/estimator/photos on staff.estimates.costs, a company's /app/estimates/photos on estimator.costs.view", async () => {
    const single = await plan({ ...SINGLE, ...PHOTOS });
    const page = code(file(single, "app/admin/estimator/photos/page.tsx"));
    expect(page).toContain('if (!can?.can("staff.estimates.costs")) {');
    expect(page).toContain("photoEstimatesReport(db, { tenantId: ESTIMATOR_TENANT })");
    expect(single.files.has(sep("src/components/estimator/PhotoEstimatesReport.tsx"))).toBe(true);
    expect(file(single, "src/components/admin/AdminNav.tsx")).toContain("/admin/estimator/photos");

    const companies = await plan({ ...COMPANIES, ...PHOTOS });
    const companyPage = code(file(companies, "app/(site)/app/estimates/photos/page.tsx"));
    expect(companyPage).toContain('<CompanyGate path="/app/estimates/photos" permission="estimator.costs.view">');
    expect(companyPage).toContain("photoEstimatesReport(db, { tenantId: company.id, aiBudgetCeilingCents: ESTIMATOR_AI_CEILING_CENTS })");
    expect(companies.files.has(sep("app/admin/estimator/photos/page.tsx"))).toBe(false);

    // No model, no screen.
    const noAi = await plan({ ...SINGLE, includeEstimator: true });
    expect(noAi.files.has(sep("app/admin/estimator/photos/page.tsx"))).toBe(false);
    expect(noAi.files.has(sep("src/components/estimator/PhotoEstimatesReport.tsx"))).toBe(false);
  });

  it("the estimator crons report a failed key clean-up", async () => {
    for (const overrides of [SINGLE, COMPANIES]) {
      const cron = code(file(await plan({ ...overrides, includeEstimator: true }), "app/api/cron/estimator/route.ts"));
      expect(cron).toMatch(/purgeOrphanPhotos\(db, estimatorPhotoStore, \{[\s\S]*onError: \(error, context\) => \{/);
    }
  });

  it("the privacy page names the log and its 30 days", async () => {
    const legal = file(await plan({ ...SINGLE, ...PHOTOS, businessModel: "one-time" }), "src/legal.ts");
    expect(legal).toContain('heading: "Photo estimates"');
    expect(legal).toContain("Kept for 30 days");
    expect(file(await plan({ ...SINGLE, includeEstimator: true, businessModel: "one-time" }), "src/legal.ts")).not.toContain("Photo estimates");
  });
});

// ---------------------------------------------------------------------------
// B7: /estimate ready from the first byte
// ---------------------------------------------------------------------------

describe("B7: /estimate is ready in the first HTML, with the widget's title as its <h1>", () => {
  it("one business: reads the route's config and hands it to the widget, falling back without a database", async () => {
    const page = code(file(await plan({ ...SINGLE, includeEstimator: true }), "app/(site)/estimate/page.tsx"));
    expect(page).toContain('export const dynamic = "force-dynamic";');
    expect(page).toContain('<style id="aiew-styles">{estimatorWidgetCss()}</style>');
    expect(page).toContain('import { estimatorWidgetCss } from "@adminigloo/estimator-widget/styles";');
    expect(page).toMatch(/<EstimateTool[\s\S]*headingLevel=\{1\}[\s\S]*config=\{config \?\? undefined\}[\s\S]*\/>/);
    // The same options the route gives the handler, so the config is the one GET v1/config answers.
    expect(page).toMatch(/publicConfigFor\(db, ESTIMATOR_TENANT, \{\s*photoStore: estimatorPhotoStore,\s*takeoff: estimatorTakeoff,\s*emailsEnabled: ESTIMATOR_EMAILS_ENABLED,\s*\}\)/);
    const route = code(file(await plan({ ...SINGLE, includeEstimator: true }), "app/api/estimator/[...path]/route.ts"));
    for (const option of ["photoStore: estimatorPhotoStore,", "takeoff: estimatorTakeoff,", "emailsEnabled: ESTIMATOR_EMAILS_ENABLED,"]) expect(route).toContain(option);
    // No database (a build, CI) or a failed read: no config, and the widget loads its own.
    expect(page).toContain("if (!isDbConfigured(db)) return null;");
    expect(page).toMatch(/catch \(error\) \{\s*reportEstimatorError\(error, \{ tenantId: ESTIMATOR_TENANT, route: "page:\/estimate" \}\);\s*return null;/);
  });

  it("a company's estimate page does the same for that company, under the site's ceiling", async () => {
    const page = code(file(await plan({ ...COMPANIES, includeEstimator: true }), "app/(company)/t/[slug]/estimate/page.tsx"));
    expect(page).toContain('<style id="aiew-styles">{estimatorWidgetCss()}</style>');
    expect(page).toMatch(/<EstimateTool[\s\S]*headingLevel=\{1\}[\s\S]*config=\{config \?\? undefined\}/);
    expect(page).toMatch(/publicConfigFor\(db, tenantId, \{\s*company: estimatorCompany,\s*aiBudgetCeilingCents: ESTIMATOR_AI_CEILING_CENTS,/);
    expect(page).toContain("const found = await findPublicCompany(slug);");
    expect(page).not.toMatch(/ESTIMATOR_TENANT|"primary"/);
  });
});

// ---------------------------------------------------------------------------
// Found generating a project for this release
// ---------------------------------------------------------------------------

describe("an --estimator --ai project typechecks: a photo reading's spend has every ModelSpend field", () => {
  it("records cachedWriteTokens and feesMicros, which src/server/ai.ts's ModelSpend requires", async () => {
    const p = await plan({ ...SINGLE, includeEstimator: true, includeAi: true });
    const required = [...code(file(p, "src/server/ai.ts")).matchAll(/^\s+(\w+): [^;]+;$/gm)]
      .map((m) => m[1]!)
      .filter((name) => ["model", "inputTokens", "outputTokens", "cachedInputTokens", "cachedWriteTokens", "feesMicros", "reported"].includes(name));
    expect(required).toEqual(expect.arrayContaining(["cachedWriteTokens", "feesMicros"]));
    const services = code(file(p, "src/server/estimator-services.ts"));
    const spend = services.slice(services.indexOf("spend: {"), services.indexOf("},", services.indexOf("spend: {")));
    for (const field of ["model:", "inputTokens:", "outputTokens:", "cachedInputTokens: 0,", "cachedWriteTokens: 0,", "feesMicros: 0n,", "reported:"]) {
      expect(spend, field).toContain(field);
    }
  });
});
