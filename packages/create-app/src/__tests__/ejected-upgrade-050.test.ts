/**
 * AN EJECTED PACKAGE STAYS OUT (create-app 0.50): `upgrade` and `add` on a
 * project whose site assistant was ejected. Before, the next upgrade put
 * @adminigloo/site-assistant back in package.json ("a dependency comes back,
 * because the code needs it"), rewrote adminigloo.json without a word of the
 * eject, and set every assistant file eject had pointed at the copy aside
 * as an edit of yours. Now both read the generator's output through
 * adminigloo.json's record (ejected.ts), and say so.
 *
 * The project is generated, the workspace's own package stands in for the
 * installed one, and eject runs for real; the "older create-app" is the
 * same stand-in upgrade.test.ts uses (a dist/index.js whose planEmit answers
 * a fixed plan).
 */

import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyAdd, planAdd } from "../add.js";
import { DEFAULT_ANSWERS, type Answers } from "../answers.js";
import { applyEject, importsLeft, planEject } from "../eject.js";
import { withEjected } from "../ejected.js";
import { planEmit } from "../emit.js";
import { buildManifest, MANIFEST_FILENAME, renderManifest, type ProjectManifest } from "../manifest.js";
import { applyUpgrade, loadPreviousGenerator, planUpgrade, upgradeNextSteps } from "../upgrade.js";
import { TEMPLATE_DIR } from "./configurations.js";

const ANSWERS: Answers = { ...DEFAULT_ANSWERS, projectName: "kit-garden", includeAi: true, includeSiteAssistant: true, includeMarketing: true };
const OLD_VERSION = "0.40.0";
const PACKAGE = "@adminigloo/site-assistant";
const WORKSPACE_PACKAGE = join(__dirname, "..", "..", "..", "site-assistant");
const sepPath = (path: string) => join(...path.split("/"));
const ROUTE = sepPath("app/api/assistant/route.ts");

let project: string;
let previousDir: string;

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "kit-ejected-project-"));
  previousDir = await mkdtemp(join(tmpdir(), "kit-ejected-previous-"));
});
afterEach(async () => {
  await rm(project, { recursive: true, force: true });
  await rm(previousDir, { recursive: true, force: true });
});

async function writeFiles(files: ReadonlyMap<string, string>): Promise<void> {
  for (const [relPath, contents] of files) {
    const full = join(project, relPath);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, contents, "utf8");
  }
}

/** The workspace's package where the project's node_modules would hold it, then eject, for real. */
async function installAndEject(): Promise<void> {
  const installed = join(project, "node_modules", "@adminigloo", "site-assistant");
  await mkdir(installed, { recursive: true });
  await cp(join(WORKSPACE_PACKAGE, "package.json"), join(installed, "package.json"));
  await cp(join(WORKSPACE_PACKAGE, "src"), join(installed, "src"), { recursive: true });
  await applyEject(await planEject(project, "site-assistant", { now: new Date("2026-12-29T12:00:00Z") }));
  // As `pnpm install` would leave it: the package gone from node_modules.
  await rm(join(project, "node_modules"), { recursive: true, force: true });
}

async function writePreviousGenerator(files: ReadonlyMap<string, string>): Promise<void> {
  await mkdir(join(previousDir, "dist"), { recursive: true });
  await mkdir(join(previousDir, "template"), { recursive: true });
  await writeFile(join(previousDir, "package.json"), JSON.stringify({ name: "@adminigloo/create-app", version: OLD_VERSION }), "utf8");
  await writeFile(join(previousDir, "dist", "plan.json"), JSON.stringify(Object.fromEntries(files)), "utf8");
  await writeFile(
    join(previousDir, "dist", "index.js"),
    [
      'import { readFileSync } from "node:fs";',
      "export async function planEmit(_templateDir, _targetDir, _answers) {",
      '  const files = JSON.parse(readFileSync(new URL("./plan.json", import.meta.url), "utf8"));',
      "  return { files: new Map(Object.entries(files)) };",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
}

/** What an older create-app wrote: this version's plan with an older route (still importing the package) and its own manifest. */
async function olderFiles(): Promise<Map<string, string>> {
  const files = new Map((await planEmit(TEMPLATE_DIR, project, ANSWERS)).files);
  files.set(ROUTE, files.get(ROUTE)!.replace("export const POST = route.POST;", "export const POST = route.POST; // the older route"));
  files.set(MANIFEST_FILENAME, renderManifest(buildManifest(ANSWERS, OLD_VERSION)));
  return files;
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(join(project, path), "utf8")) as T;
}

type Pkg = { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; pnpm?: { overrides?: Record<string, string> } };

describe("upgrade, on a project whose site assistant was ejected", () => {
  it("leaves the package out, keeps the record, brings untouched files up to date pointing at the copy, and says so", async () => {
    const older = await olderFiles();
    await writeFiles(older);
    await installAndEject();
    expect(await readFile(join(project, ROUTE), "utf8")).toContain('from "@/vendor/adminigloo/site-assistant/server"');
    await writePreviousGenerator(older);

    const plan = await planUpgrade(TEMPLATE_DIR, project, { previous: await loadPreviousGenerator(previousDir) });
    await applyUpgrade(plan);

    // Nothing puts the package back.
    const pkg = await readJson<Pkg>("package.json");
    expect(pkg.dependencies?.[PACKAGE]).toBeUndefined();
    expect(pkg.devDependencies?.[PACKAGE]).toBeUndefined();
    expect(pkg.pnpm?.overrides?.[PACKAGE]).toBeUndefined();
    expect(pkg.dependencies?.["@adminigloo/provider"]).toBeDefined();
    expect(plan.raised.map(([name]) => name)).not.toContain(PACKAGE);

    // The record survives the manifest's rewrite, and the manifest is this version's.
    const manifest = await readJson<ProjectManifest>(MANIFEST_FILENAME);
    expect(manifest.generator.version).toBe(plan.toVersion);
    expect(manifest.ejected?.[PACKAGE]).toMatchObject({ into: "src/vendor/adminigloo/site-assistant", on: "2026-12-29" });
    expect(manifest.packages[PACKAGE]).toBeUndefined();

    // The route eject rewrote, untouched since, is brought up to date like any other file: the new version, pointed
    // at the copy. No assistant file is set aside as an edit.
    const route = await readFile(join(project, ROUTE), "utf8");
    expect(route).not.toContain("the older route");
    expect(route).toContain('from "@/vendor/adminigloo/site-assistant/server"');
    expect(plan.rewrites.has(ROUTE)).toBe(true);
    expect([...plan.conflicts.keys()]).toEqual([]);
    expect([...plan.keptRetired]).toEqual([]);
    expect(existsSync(join(project, `${ROUTE}.new`))).toBe(false);

    // The project as fresh generation with this version, read through the record, would leave it.
    const want = withEjected((await planEmit(TEMPLATE_DIR, project, ANSWERS)).files, manifest.ejected!);
    const mismatches: string[] = [];
    for (const [relPath, text] of want) {
      if (relPath === ".env.local" || relPath === "package.json") continue;
      const got = existsSync(join(project, relPath)) ? await readFile(join(project, relPath), "utf8") : null;
      if (got !== text) mismatches.push(`${relPath}: ${got === null ? "missing" : "differs"}`);
    }
    expect(mismatches, mismatches.join("\n")).toEqual([]);
    expect(JSON.parse(want.get("package.json")!).dependencies).toEqual(pkg.dependencies);

    // Nothing outside the copy imports the package; the docs point at the copy.
    expect(await importsLeft(project, PACKAGE)).toEqual([]);
    expect(await readFile(join(project, "README.md"), "utf8")).toContain(`- ${PACKAGE} `);
    expect(await readFile(join(project, "SCAFFOLD.md"), "utf8")).toContain("ejected, no longer installed. Its source is `src/vendor/adminigloo/site-assistant/`");
    expect(await readFile(join(project, "docs", "assistant-testing.md"), "utf8")).toContain("`@/vendor/adminigloo/site-assistant/test`");

    // And it says so.
    const steps = upgradeNextSteps(plan);
    expect(steps).toContain(`Left out: ${PACKAGE}, ejected (adminigloo.json records it).`);
    expect(steps.replace(/\s+/g, " ")).toContain("nothing here puts the package back in package.json");
    expect(plan.missingFromCopy).toEqual([]);
  });

  it("names a module the new files import that the copy doesn't have", async () => {
    const older = await olderFiles();
    await writeFiles(older);
    await installAndEject();
    // A copy older than what this version's files use: one module missing.
    await unlink(join(project, "src", "vendor", "adminigloo", "site-assistant", "wire.ts"));
    await writePreviousGenerator(older);

    const plan = await planUpgrade(TEMPLATE_DIR, project, { previous: await loadPreviousGenerator(previousDir) });
    const wire = plan.missingFromCopy.find(([specifier]) => specifier === "@/vendor/adminigloo/site-assistant/wire");
    expect(wire?.[1]).toContain(sepPath("src/server/site-assistant.ts"));
    expect(upgradeNextSteps(plan).replace(/\s+/g, " ")).toContain("The copy has no @/vendor/adminigloo/site-assistant/wire, which");
  });

  it("is up to date on a project this version made and then ejected: the ejected package isn't a missing one", async () => {
    await writeFiles((await planEmit(TEMPLATE_DIR, project, ANSWERS)).files);
    await installAndEject();
    const plan = await planUpgrade(TEMPLATE_DIR, project, { previous: null });
    expect(plan.upToDate).toBe(true);
  });
});

describe("add, on a project whose site assistant was ejected", () => {
  it("adds the feature and leaves the ejected package out, the record kept", async () => {
    await writeFiles((await planEmit(TEMPLATE_DIR, project, ANSWERS)).files);
    await installAndEject();
    const plan = await planAdd(TEMPLATE_DIR, project, "feedback");
    await applyAdd(plan);
    const pkg = await readJson<Pkg>("package.json");
    expect(pkg.dependencies?.[PACKAGE]).toBeUndefined();
    expect(pkg.dependencies?.["@adminigloo/feedback"]).toBeDefined();
    const manifest = await readJson<ProjectManifest>(MANIFEST_FILENAME);
    expect(manifest.answers.includeFeedback).toBe(true);
    expect(manifest.ejected?.[PACKAGE]).toBeDefined();
    expect(manifest.packages[PACKAGE]).toBeUndefined();
    expect(await importsLeft(project, PACKAGE)).toEqual([]);
  });
});
