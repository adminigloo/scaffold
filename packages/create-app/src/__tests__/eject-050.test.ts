/**
 * `create-app eject site-assistant` (create-app 0.50): run against a project
 * folder with the workspace's own package standing in for the installed one
 * (its package.json and the src it publishes). The real proof is a generated
 * project ejected, reinstalled, tested and built (scripts/verify-generated.mjs,
 * then eject): this holds the plan to what it says.
 */

import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyEject, EjectError, planEject, withoutJsExtensions } from "../eject.js";

describe("create-app eject site-assistant", () => {
  const WORKSPACE_PACKAGE = join(__dirname, "..", "..", "..", "site-assistant");
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "kit-eject-"));
    // The workspace's own package stands in for the installed one: its package.json and the src it publishes.
    const installed = join(dir, "node_modules", "@adminigloo", "site-assistant");
    await mkdir(installed, { recursive: true });
    await cp(join(WORKSPACE_PACKAGE, "package.json"), join(installed, "package.json"));
    await cp(join(WORKSPACE_PACKAGE, "src"), join(installed, "src"), { recursive: true });
    await writeFile(
      join(dir, "package.json"),
      `${JSON.stringify({ name: "kit-garden", dependencies: { "@adminigloo/site-assistant": "^0.1.0", "@adminigloo/ai": "^0.5.1", next: "16.2.12" }, pnpm: { overrides: { "@adminigloo/site-assistant": "file:x.tgz" } } }, null, 2)}\n`,
    );
    await writeFile(join(dir, "adminigloo.json"), JSON.stringify({ answers: { scope: "@adminigloo" } }));
    await mkdir(join(dir, "app", "api", "assistant"), { recursive: true });
    await writeFile(join(dir, "app", "api", "assistant", "route.ts"), 'import { createSiteAssistantRoute } from "@adminigloo/site-assistant/server";\nexport const POST = createSiteAssistantRoute;\n');
    await mkdir(join(dir, "src", "assistant"), { recursive: true });
    await writeFile(join(dir, "src", "assistant", "profile.ts"), 'import type { SiteProfile } from "@adminigloo/site-assistant";\nexport type P = SiteProfile;\n');
    await writeFile(join(dir, "src", "assistant", "other.ts"), "export const untouched = 1;\n");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("copies the installed source, points every import at the copy, and takes the package out", async () => {
    const plan = await planEject(dir, "site-assistant", { now: new Date("2026-12-29T12:00:00Z") });
    const installed = JSON.parse(await readFile(join(WORKSPACE_PACKAGE, "package.json"), "utf8")) as { version: string };
    expect(plan.version).toBe(installed.version);
    const copied = [...plan.creates.keys()].map((path) => path.split(/[\\/]/).join("/"));
    expect(copied).toContain("src/vendor/adminigloo/site-assistant/server.ts");
    expect(copied).toContain("src/vendor/adminigloo/site-assistant/index.ts");
    expect(copied.some((path) => path.includes("__tests__"))).toBe(false);
    // Relative imports lost their .js; nothing else changed.
    const server = plan.creates.get(join("src", "vendor", "adminigloo", "site-assistant", "server.ts"))!;
    expect(server).toContain('from "./check"');
    expect(server).not.toMatch(/from "\.\/[^"]+\.js"/);

    expect(plan.rewrites.get(join("app", "api", "assistant", "route.ts"))).toContain('from "@/vendor/adminigloo/site-assistant/server"');
    expect(plan.rewrites.get(join("src", "assistant", "profile.ts"))).toContain('from "@/vendor/adminigloo/site-assistant"');
    expect(plan.rewrites.has(join("src", "assistant", "other.ts"))).toBe(false);

    const pkg = JSON.parse(plan.packageJson) as { dependencies: Record<string, string>; pnpm: { overrides: Record<string, string> } };
    expect(pkg.dependencies["@adminigloo/site-assistant"]).toBeUndefined();
    expect(pkg.pnpm.overrides["@adminigloo/site-assistant"]).toBeUndefined();
    // What the copy imports and the project didn't list is added; what it listed stays as it was.
    expect(pkg.dependencies["@adminigloo/provider"]).toBeDefined();
    expect(pkg.dependencies["@adminigloo/ai"]).toBe("^0.5.1");
    expect(plan.addedDependencies).toEqual(["@adminigloo/provider"]);
  });

  it("writes VENDORED.md: the version, the date, what is lost, what it still imports, and no license of its own", async () => {
    const plan = await planEject(dir, "site-assistant", { now: new Date("2026-12-29T12:00:00Z") });
    const record = plan.creates.get(join("src", "vendor", "adminigloo", "VENDORED.md"))!;
    expect(record).toContain(`## @adminigloo/site-assistant ${plan.version}`);
    expect(record).toContain("Copied on 2026-12-29");
    expect(record).toContain("### What is lost");
    expect(record).toContain("`@adminigloo/ai` and `@adminigloo/provider`");
    expect(record).toContain("the private registry");
    expect(record).toContain("the owner's decision and has not been chosen yet");
    expect(record).not.toMatch(/\b(?:MIT|Apache|BSD|GPL|ISC)\b/);
  });

  it("writes it all, and a second eject says it's done already", async () => {
    await applyEject(await planEject(dir, "site-assistant"));
    expect(existsSync(join(dir, "src", "vendor", "adminigloo", "site-assistant", "check.ts"))).toBe(true);
    expect(await readFile(join(dir, "app", "api", "assistant", "route.ts"), "utf8")).not.toContain("@adminigloo/site-assistant");
    expect(JSON.parse(await readFile(join(dir, "package.json"), "utf8")).dependencies["@adminigloo/site-assistant"]).toBeUndefined();
    await expect(planEject(dir, "site-assistant")).rejects.toThrow(/already ejected/);
  });

  it("refuses what it can't eject, a package that isn't installed, and an import the package doesn't export — changing nothing", async () => {
    await expect(planEject(dir, "billing")).rejects.toThrow(EjectError);
    await writeFile(join(dir, "src", "assistant", "bad.ts"), 'import { x } from "@adminigloo/site-assistant/nope";\n');
    await expect(planEject(dir, "site-assistant")).rejects.toThrow(/doesn't export/);
    await rm(join(dir, "src", "assistant", "bad.ts"));
    await rm(join(dir, "node_modules"), { recursive: true, force: true });
    await expect(planEject(dir, "site-assistant")).rejects.toThrow(/not installed/);
    expect(await readFile(join(dir, "app", "api", "assistant", "route.ts"), "utf8")).toContain("@adminigloo/site-assistant/server");
  });

  it("takes .js off relative imports only", () => {
    expect(withoutJsExtensions('import { a } from "./a.js";\nexport * from "../b.js";\nexport type * from "./c.js";\nimport x from "pkg/d.js";\nconst y = import("./e.js");')).toBe(
      'import { a } from "./a";\nexport * from "../b";\nexport type * from "./c";\nimport x from "pkg/d.js";\nconst y = import("./e");',
    );
  });
});
