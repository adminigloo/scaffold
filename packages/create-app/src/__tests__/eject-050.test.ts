/**
 * `create-app eject site-assistant` (create-app 0.50): run against a project
 * folder with the workspace's own package standing in for the installed one
 * (its package.json and the src it publishes). The real proof is a generated
 * project ejected, reinstalled, tested and built (scripts/verify-generated.mjs,
 * then eject): this holds the plan to what it says.
 */

import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyEject, buildWithoutPackage, EjectError, importsLeft, planEject, withoutJsExtensions } from "../eject.js";
import { docThroughEjected, pointAtCopy, throughEjected } from "../ejected.js";

describe("create-app eject site-assistant", () => {
  const WORKSPACE_PACKAGE = join(__dirname, "..", "..", "..", "site-assistant");
  let dir: string;

  async function snapshot(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const walk = async (at: string, rel: string) => {
      for (const entry of await readdir(at, { withFileTypes: true })) {
        if (entry.name === "node_modules") continue;
        if (entry.isDirectory()) await walk(join(at, entry.name), `${rel}${entry.name}/`);
        else out.set(`${rel}${entry.name}`, await readFile(join(at, entry.name), "utf8"));
      }
    };
    await walk(dir, "");
    return out;
  }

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
    await writeFile(
      join(dir, "adminigloo.json"),
      `${JSON.stringify({ "//": ["GENERATED FILE."], manifestVersion: 1, answers: { scope: "@adminigloo" }, packages: { "@adminigloo/ai": "^0.5.1", "@adminigloo/site-assistant": "^0.1.0" }, overlays: ["site-assistant"] }, null, 2)}\n`,
    );
    await mkdir(join(dir, "app", "api", "assistant"), { recursive: true });
    await writeFile(join(dir, "app", "api", "assistant", "route.ts"), 'import { createSiteAssistantRoute } from "@adminigloo/site-assistant/server";\nexport const POST = createSiteAssistantRoute;\n');
    await mkdir(join(dir, "src", "assistant"), { recursive: true });
    await writeFile(join(dir, "src", "assistant", "profile.ts"), 'import type { SiteProfile } from "@adminigloo/site-assistant";\nexport type P = SiteProfile;\n');
    await writeFile(join(dir, "src", "assistant", "other.ts"), "export const untouched = 1;\n");
    await mkdir(join(dir, "docs"), { recursive: true });
    await writeFile(join(dir, "docs", "assistant-testing.md"), "Replay them through the check (`replay` from `@adminigloo/site-assistant/test`).\n");
    await writeFile(join(dir, "README.md"), "## Installed packages\n\n- `@adminigloo/ai` ^0.5.1\n- `@adminigloo/site-assistant` ^0.1.0\n");
    await writeFile(join(dir, "SCAFFOLD.md"), "## Installed packages\n\n- `@adminigloo/site-assistant` ^0.1.0\n\n## Forked modules\n\n_none yet_\n");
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

  it("rewrites a specifier in any quotes, in mocks and dynamic imports too", async () => {
    await writeFile(
      join(dir, "src", "assistant", "quoted.test.ts"),
      "import { check } from '@adminigloo/site-assistant/check';\nvi.mock(`@adminigloo/site-assistant/server`);\nconst wire = await import(\"@adminigloo/site-assistant/wire\");\n",
    );
    const plan = await planEject(dir, "site-assistant");
    expect(plan.rewrites.get(join("src", "assistant", "quoted.test.ts"))).toBe(
      "import { check } from '@/vendor/adminigloo/site-assistant/check';\nvi.mock(`@/vendor/adminigloo/site-assistant/server`);\nconst wire = await import(\"@/vendor/adminigloo/site-assistant/wire\");\n",
    );
  });

  it("refuses an import of a path at ANY depth the package doesn't export, naming each, and changes nothing", async () => {
    await writeFile(join(dir, "src", "assistant", "deep.ts"), 'import { x } from "@adminigloo/site-assistant/dist/x.js";\nimport { y } from "@adminigloo/site-assistant/src/check";\n');
    const before = await snapshot();
    const refused = await planEject(dir, "site-assistant").catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(EjectError);
    const message = (refused as Error).message;
    expect(message).toContain('src/assistant/deep.ts imports "@adminigloo/site-assistant/dist/x.js"');
    expect(message).toContain('src/assistant/deep.ts imports "@adminigloo/site-assistant/src/check"');
    expect(message).toMatch(/doesn't export/);
    expect(message).toContain("Nothing was changed.");
    expect(await snapshot()).toEqual(before);
  });

  it("points the generated docs at the copy, and records the eject in adminigloo.json", async () => {
    const plan = await planEject(dir, "site-assistant", { now: new Date("2026-12-29T12:00:00Z") });
    await applyEject(plan);
    expect(await readFile(join(dir, "docs", "assistant-testing.md"), "utf8")).toBe("Replay them through the check (`replay` from `@/vendor/adminigloo/site-assistant/test`).\n");
    const line = `- @adminigloo/site-assistant ${plan.version}: ejected, no longer installed. Its source is \`src/vendor/adminigloo/site-assistant/\` (src/vendor/adminigloo/VENDORED.md).`;
    expect(await readFile(join(dir, "README.md"), "utf8")).toBe(`## Installed packages\n\n- \`@adminigloo/ai\` ^0.5.1\n${line}\n`);
    expect(await readFile(join(dir, "SCAFFOLD.md"), "utf8")).toContain(`## Installed packages\n\n${line}\n\n## Forked modules`);
    const manifest = JSON.parse(await readFile(join(dir, "adminigloo.json"), "utf8")) as Record<string, unknown> & { packages: Record<string, string>; "//": string[] };
    expect(manifest.packages).toEqual({ "@adminigloo/ai": "^0.5.1" });
    expect(manifest["ejected"]).toEqual({ "@adminigloo/site-assistant": { version: plan.version, into: "src/vendor/adminigloo/site-assistant", on: "2026-12-29" } });
    // Right after `packages`, the other fields as they were, and the preamble saying what the field is.
    expect(Object.keys(manifest)).toEqual(["//", "manifestVersion", "answers", "packages", "ejected", "overlays"]);
    expect(manifest["//"].join(" ")).toContain("`ejected`, which `create-app eject`");
    // And no doc outside the copy names the package as an import any more.
    expect(await importsLeft(dir, "@adminigloo/site-assistant")).toEqual([]);
  });

  it("writes VENDORED.md: the version, the date, what is lost, what it still imports, that upgrade leaves it out, and no license of its own", async () => {
    const plan = await planEject(dir, "site-assistant", { now: new Date("2026-12-29T12:00:00Z") });
    const record = plan.creates.get(join("src", "vendor", "adminigloo", "VENDORED.md"))!;
    expect(record).toContain(`## @adminigloo/site-assistant ${plan.version}`);
    expect(record).toContain("Copied on 2026-12-29");
    expect(record).toContain("### What is lost");
    expect(record).toContain("`@adminigloo/ai` and `@adminigloo/provider`");
    expect(record).toContain("the private registry");
    expect(record).toContain("### Upgrades leave it out");
    expect(record).toContain("don't put @adminigloo/site-assistant back in package.json");
    expect(record).not.toContain("adds @adminigloo/site-assistant back");
    expect(record).toContain("the owner's decision and has not been chosen yet");
    expect(record).not.toMatch(/\b(?:MIT|Apache|BSD|GPL|ISC)\b/);
  });

  it("writes it all, and a second eject says it's done already", async () => {
    await applyEject(await planEject(dir, "site-assistant"));
    expect(existsSync(join(dir, "src", "vendor", "adminigloo", "site-assistant", "check.ts"))).toBe(true);
    expect(await readFile(join(dir, "app", "api", "assistant", "route.ts"), "utf8")).not.toContain("@adminigloo/site-assistant");
    expect(JSON.parse(await readFile(join(dir, "package.json"), "utf8")).dependencies["@adminigloo/site-assistant"]).toBeUndefined();
    await expect(planEject(dir, "site-assistant")).rejects.toThrow(/already ejected/);
    // adminigloo.json's record says so even with the package back in package.json.
    const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    pkg.dependencies["@adminigloo/site-assistant"] = "^0.1.0";
    await writeFile(join(dir, "package.json"), JSON.stringify(pkg));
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

  it("looks once more after the rewrite, and refuses if anything outside the copy still imports the package, naming each line", async () => {
    // A stylesheet, tsconfig's types and a YAML override: no rewrite of code reaches them, and each would break
    // the build (or bring the package back) once it's gone.
    await mkdir(join(dir, "app"), { recursive: true });
    await writeFile(join(dir, "app", "assistant.css"), '@import "@adminigloo/site-assistant/panel.css";\n');
    await writeFile(join(dir, "tsconfig.json"), '{\n  "compilerOptions": {\n    "types": ["@adminigloo/site-assistant"]\n  }\n}\n');
    await writeFile(join(dir, "pnpm-workspace.yaml"), "overrides:\n  '@adminigloo/site-assistant': 0.1.0\n");
    const before = await snapshot();
    const refused = await planEject(dir, "site-assistant").catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(EjectError);
    const message = (refused as Error).message;
    expect(message).toContain("these still name @adminigloo/site-assistant");
    expect(message).toContain('app/assistant.css:1  @import "@adminigloo/site-assistant/panel.css";');
    expect(message).toContain('tsconfig.json:3  "types": ["@adminigloo/site-assistant"]');
    expect(message).toContain("pnpm-workspace.yaml:2");
    expect(message).toContain("Nothing was changed.");
    expect(await snapshot()).toEqual(before);
  });

  it("looks at the project as the plan leaves it: a rewritten file is clean, the copy and the records aren't read", async () => {
    expect(await importsLeft(dir, "@adminigloo/site-assistant")).toEqual([
      'app/api/assistant/route.ts:1  import { createSiteAssistantRoute } from "@adminigloo/site-assistant/server";',
      "package.json:4  \"@adminigloo/site-assistant\": \"^0.1.0\",",
      "package.json:10  \"@adminigloo/site-assistant\": \"file:x.tgz\"",
      'src/assistant/profile.ts:1  import type { SiteProfile } from "@adminigloo/site-assistant";',
    ]);
    const plan = await planEject(dir, "site-assistant");
    await applyEject(plan);
    // The copy itself, adminigloo.json (which records the eject) and the docs say the name; none is an import left.
    expect(await importsLeft(dir, "@adminigloo/site-assistant")).toEqual([]);
  });

  it("takes .js off relative imports only", () => {
    expect(withoutJsExtensions('import { a } from "./a.js";\nexport * from "../b.js";\nexport type * from "./c.js";\nimport x from "pkg/d.js";\nconst y = import("./e.js");')).toBe(
      'import { a } from "./a";\nexport * from "../b";\nexport type * from "./c";\nimport x from "pkg/d.js";\nconst y = import("./e");',
    );
  });
});

describe("the copy builds without the package (eject's next build)", () => {
  let dir: string;
  const installed = () => join(dir, "node_modules", "@adminigloo", "site-assistant");
  const aside = () => join(dir, "node_modules", "@adminigloo", ".site-assistant.ejecting");

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "kit-eject-build-"));
    await mkdir(installed(), { recursive: true });
    await writeFile(join(installed(), "package.json"), '{"name":"@adminigloo/site-assistant","version":"0.1.0"}');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("builds with the package out of node_modules, and leaves it out when the build passes", async () => {
    let seen: boolean | null = null;
    const result = await buildWithoutPackage(dir, "@adminigloo/site-assistant", () => {
      seen = existsSync(installed());
      return true;
    });
    expect(seen).toBe(false);
    expect(result).toEqual({ ran: true, ok: true });
    expect(existsSync(installed())).toBe(false);
    expect(existsSync(aside())).toBe(false);
  });

  it("puts it back when the build fails, or throws", async () => {
    expect(await buildWithoutPackage(dir, "@adminigloo/site-assistant", () => false)).toEqual({ ran: true, ok: false });
    expect(await readFile(join(installed(), "package.json"), "utf8")).toContain('"version":"0.1.0"');
    await expect(
      buildWithoutPackage(dir, "@adminigloo/site-assistant", () => {
        throw new Error("spawn failed");
      }),
    ).rejects.toThrow("spawn failed");
    expect(existsSync(join(installed(), "package.json"))).toBe(true);
    expect(existsSync(aside())).toBe(false);
  });

  it("moves pnpm's link, never the store it points at", async () => {
    // pnpm's node_modules/<scope>/<name> is a link into its store (a junction on Windows), shared with other projects.
    const store = join(dir, "store", "site-assistant");
    await mkdir(store, { recursive: true });
    await writeFile(join(store, "package.json"), "{}");
    await rm(installed(), { recursive: true, force: true });
    await symlink(store, installed(), process.platform === "win32" ? "junction" : "dir");
    expect((await lstat(installed())).isSymbolicLink()).toBe(true);

    const failed = await buildWithoutPackage(dir, "@adminigloo/site-assistant", () => !existsSync(installed()) && false);
    expect(failed.ok).toBe(false);
    expect((await lstat(installed())).isSymbolicLink()).toBe(true);

    const passed = await buildWithoutPackage(dir, "@adminigloo/site-assistant", () => !existsSync(installed()));
    expect(passed).toEqual({ ran: true, ok: true });
    expect(existsSync(installed())).toBe(false);
    expect(await readFile(join(store, "package.json"), "utf8")).toBe("{}");
  });

  it("runs the build as it is when the package isn't in node_modules at all", async () => {
    await rm(installed(), { recursive: true, force: true });
    expect(await buildWithoutPackage(dir, "@adminigloo/site-assistant", () => true)).toEqual({ ran: true, ok: true });
  });
});

describe("a file read through the eject record (ejected.ts)", () => {
  const record = { "@adminigloo/site-assistant": { version: "0.1.0", into: "src/vendor/adminigloo/site-assistant", on: "2026-12-29" } };

  it("points every quoted specifier at the copy, and leaves prose and other packages alone", () => {
    expect(pointAtCopy('import a from "@adminigloo/site-assistant/server";\n// on @adminigloo/site-assistant\'s route\nimport b from "@adminigloo/site-assistant-extra";\n', record)).toBe(
      'import a from "@/vendor/adminigloo/site-assistant/server";\n// on @adminigloo/site-assistant\'s route\nimport b from "@adminigloo/site-assistant-extra";\n',
    );
  });

  it("takes the package out of every dependency list and pnpm.overrides, and keeps adminigloo.json's record", () => {
    const pkg = JSON.parse(
      throughEjected(
        "package.json",
        JSON.stringify({ dependencies: { "@adminigloo/site-assistant": "^0.1.0", "@adminigloo/ai": "^0.5.1" }, devDependencies: { "@adminigloo/site-assistant": "^0.1.0" }, pnpm: { overrides: { "@adminigloo/site-assistant": "x" } } }),
        record,
      ),
    ) as { dependencies: Record<string, string>; devDependencies: Record<string, string>; pnpm: { overrides: Record<string, string> } };
    expect(pkg).toEqual({ dependencies: { "@adminigloo/ai": "^0.5.1" }, devDependencies: {}, pnpm: { overrides: {} } });
    const manifest = JSON.parse(throughEjected("adminigloo.json", JSON.stringify({ packages: { "@adminigloo/site-assistant": "^0.1.0" }, overlays: [] }), record)) as Record<string, unknown>;
    expect(manifest).toEqual({ packages: {}, ejected: record, overlays: [] });
  });

  it("is the same twice as once", () => {
    const doc = "- `@adminigloo/site-assistant` ^0.1.0\n(`replay` from `@adminigloo/site-assistant/test`)\n";
    expect(docThroughEjected(docThroughEjected(doc, record), record)).toBe(docThroughEjected(doc, record));
  });
});
