/**
 * `create-adminigloo-app eject site-assistant` (create-app 0.50): own the public
 * assistant's code.
 *
 * WHAT IT DOES, in order, writing nothing until all of it is planned:
 *
 *   1. finds the INSTALLED @scope/site-assistant (the version node_modules
 *      holds, not the newest one) and the source it publishes (`src/`, since
 *      0.1.0; its own tests are never published);
 *   2. copies that source into src/vendor/adminigloo/site-assistant/, with each
 *      relative import's `.js` taken off (the project's bundler resolves the
 *      `.ts` itself);
 *   3. rewrites every import of the package in the project's own files —
 *      `@scope/site-assistant` and each subpath it exports (`/server`,
 *      `/check`, `/test`, …) — to the vendored copy (`@/vendor/adminigloo/site-assistant/…`);
 *   4. takes the package out of package.json (and out of pnpm.overrides),
 *      and adds any package the source imports that the project didn't
 *      depend on directly (@scope/ai and @scope/provider);
 *   5. writes src/vendor/adminigloo/VENDORED.md: the version, the date, what is
 *      lost, what it still imports from the private registry, and that its
 *      license is the owner's decision, not yet chosen;
 *   6. then (in the CLI) runs `next build`, so a copy that doesn't build is
 *      found here and not on the next deploy.
 *
 * "OWNING THE CODE" MEANS THE ASSISTANT'S SOURCE, NOT A REGISTRY-FREE APP:
 * the copy still imports @scope/ai (the ledger) and @scope/provider (the model
 * seam) from the private registry, and VENDORED.md says so.
 */

import { existsSync, realpathSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { MANIFEST_FILENAME } from "./manifest.js";

/** What can be ejected, spelled as the CLI takes it. */
export const EJECTABLE = ["site-assistant"] as const;
export type Ejectable = (typeof EJECTABLE)[number];

/** Where vendored packages live, relative to the project. */
export const VENDOR_DIR = join("src", "vendor", "adminigloo");

export class EjectError extends Error {
  readonly name = "EjectError";
}

export interface EjectPlan {
  readonly projectDir: string;
  readonly target: Ejectable;
  /** `@scope/site-assistant`. */
  readonly packageName: string;
  /** The installed version that was copied. */
  readonly version: string;
  /** Files to write (new), relative to the project: the vendored source and VENDORED.md. */
  readonly creates: ReadonlyMap<string, string>;
  /** The project's own files whose imports change, relative to the project. */
  readonly rewrites: ReadonlyMap<string, string>;
  /** package.json as it will be written. */
  readonly packageJson: string;
  /** Dependencies added because the copied source imports them and the project didn't list them. */
  readonly addedDependencies: readonly string[];
  /** The import specifiers rewritten, from → to. */
  readonly specifiers: ReadonlyMap<string, string>;
  /** What the copy still imports from the registry (the package's own dependencies). */
  readonly stillImports: readonly string[];
}

/** Folders never read for imports to rewrite. */
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", ".vercel", "dist", "coverage", ".turbo"]);
const CODE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

async function codeFilesUnder(root: string, dir: string, skip: ReadonlySet<string>): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    const rel = relative(root, full);
    if (skip.has(rel)) continue;
    if (entry.isDirectory()) out.push(...(await codeFilesUnder(root, full, skip)));
    else if (CODE.test(entry.name)) out.push(rel);
  }
  return out;
}

/** Every file a published `src/` holds that is the package's code: its tests (never published anyway) left out. */
async function sourceFiles(srcDir: string, base = srcDir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(srcDir, { withFileTypes: true })) {
    const full = join(srcDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      out.push(...(await sourceFiles(full, base)));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(relative(base, full));
    }
  }
  return out.sort();
}

/** `from "./check.js"` → `from "./check"`: the vendored copy resolves `.ts` through the project's bundler. */
export function withoutJsExtensions(source: string): string {
  return source.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.{1,2}\/[^"']+?)\.js\2/g, "$1$2$3$2");
}

/** The package's scope: the project's own (adminigloo.json), else read off its dependencies. */
async function scopeOf(projectDir: string, dependencies: Readonly<Record<string, string>>, target: Ejectable): Promise<string> {
  try {
    const manifest = JSON.parse(await readFile(join(projectDir, MANIFEST_FILENAME), "utf8")) as { answers?: { scope?: unknown } };
    if (typeof manifest.answers?.scope === "string") return manifest.answers.scope;
  } catch {
    // No manifest: read it off the dependency below.
  }
  const found = Object.keys(dependencies).find((name) => name.endsWith(`/${target}`));
  if (found) return found.slice(0, found.indexOf("/"));
  return "@adminigloo";
}

/**
 * Where the installed package is: the project's OWN node_modules (pnpm's
 * link there is followed to its store). Never a folder further up the disk,
 * which Node's own resolution would also search: a copy found there is some
 * other project's version.
 */
function installedPackageJson(projectDir: string, packageName: string): string | null {
  const direct = join(projectDir, "node_modules", ...packageName.split("/"), "package.json");
  return existsSync(direct) ? realpathSync(direct) : null;
}

interface InstalledManifest {
  readonly name: string;
  readonly version: string;
  readonly exports?: Readonly<Record<string, unknown>>;
  readonly dependencies?: Readonly<Record<string, string>>;
}

/** The subpaths the package exports, each to the module of the copy that serves it. */
function subpathTargets(installed: InstalledManifest, files: readonly string[]): Map<string, string> {
  const targets = new Map<string, string>();
  const modules = new Set(files.map((file) => file.split(sep).join("/").replace(/\.tsx?$/, "")));
  for (const subpath of Object.keys(installed.exports ?? { ".": {} })) {
    if (subpath === "./package.json") continue;
    const module = subpath === "." ? "index" : subpath.replace(/^\.\//, "");
    if (!modules.has(module)) {
      throw new EjectError(`${installed.name}@${installed.version} exports "${subpath}", and its published src has no ${module}.ts to serve it. Nothing was changed.`);
    }
    targets.set(subpath, module);
  }
  return targets;
}

/** Today, as the day the copy was made (UTC). */
function today(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function renderVendoredRecord(input: {
  readonly packageName: string;
  readonly version: string;
  readonly date: string;
  readonly scope: string;
  readonly files: readonly string[];
  readonly specifiers: ReadonlyMap<string, string>;
  readonly stillImports: readonly string[];
}): string {
  const { packageName, version, date, scope } = input;
  return `# Vendored packages

## ${packageName} ${version}

Copied on ${date} by \`create-adminigloo-app eject site-assistant\`, from the version this project had installed (${packageName}@${version}, from the private registry). The copy is \`src/vendor/adminigloo/site-assistant/\` (${input.files.length} files); the package is no longer a dependency.

**What changed in this project:** every import of the package now points at the copy:

${[...input.specifiers].map(([from, to]) => `- \`${from}\` → \`${to}\``).join("\n")}

The copy's own relative imports lost their \`.js\` extension; nothing else in it was changed.

### It still imports from the private registry

Owning this code means owning the assistant's source, not an app free of the registry. The copy imports ${input.stillImports.map((name) => `\`${name}\``).join(" and ")} (the ledger every answer is booked in, and the model seam the route calls through), which stay dependencies installed from the private registry (${scope}, GitHub Packages) with the same token as before.

### What is lost

- **Updates.** Fixes and changes in later releases of ${packageName} (the honesty check, the route, the signed cookie) no longer arrive with \`pnpm update\`. Each one is yours to read and copy across by hand.
- **\`create-app upgrade\` doesn't know about the copy.** It reads adminigloo.json, which still lists the site assistant, so it adds ${packageName} back to package.json. After an upgrade, take it out again (or run this eject again, which REPLACES the copy and anything you changed in it).
- **The package's own test suite.** Its tests were never published; this project's own tests of the assistant (src/assistant/__tests__, src/server/__tests__/site-assistant.test.ts) still run, against the copy.
- **Support for the copy as published.** Once you edit it, a problem in it is a problem in your code.

### License

${packageName} is published UNLICENSED. The license this copy may be used under is the owner's decision and has not been chosen yet: until it is, this copy carries no license of its own, and it isn't to be published or passed on.
`;
}

/** Plan the eject. Reads the project and the installed package; writes nothing. */
export async function planEject(projectDir: string, target: string, options: { readonly now?: Date } = {}): Promise<EjectPlan> {
  if (!(EJECTABLE as readonly string[]).includes(target)) {
    throw new EjectError(`"${target}" isn't something eject can copy into the project. One of: ${EJECTABLE.join(", ")}.`);
  }
  const what = target as Ejectable;
  const packagePath = join(projectDir, "package.json");
  if (!existsSync(packagePath)) throw new EjectError(`${projectDir} has no package.json. Run eject from the project's folder, or point --dir at it.`);
  const packageText = await readFile(packagePath, "utf8");
  const pkg = JSON.parse(packageText) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    pnpm?: { overrides?: Record<string, string> };
    [key: string]: unknown;
  };
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const scope = await scopeOf(projectDir, deps, what);
  const packageName = `${scope}/${what}`;
  const vendorRoot = join(VENDOR_DIR, what);

  if (!(packageName in deps)) {
    if (existsSync(join(projectDir, vendorRoot))) {
      throw new EjectError(`${packageName} is already ejected: the copy is ${vendorRoot.split(sep).join("/")} (src/vendor/adminigloo/VENDORED.md says which version). Nothing was changed.`);
    }
    throw new EjectError(`${packageName} isn't a dependency of this project, so there is nothing to eject. It comes with --site-assistant (\`create-app add site-assistant\`).`);
  }

  const installedPath = installedPackageJson(projectDir, packageName);
  if (installedPath === null) {
    throw new EjectError(`${packageName} is in package.json but not installed. Run \`pnpm install\` first: eject copies the version node_modules holds.`);
  }
  const installed = JSON.parse(await readFile(installedPath, "utf8")) as InstalledManifest;
  const srcDir = join(dirname(installedPath), "src");
  if (!existsSync(srcDir)) {
    throw new EjectError(
      `${packageName}@${installed.version} publishes no source (no src/ in the installed package), so there is nothing to copy. ` +
        `Releases from 0.1.0 publish it; update the package and run eject again.`,
    );
  }
  const files = await sourceFiles(srcDir);
  if (files.length === 0) throw new EjectError(`${packageName}@${installed.version}'s src/ holds no source files. Nothing was changed.`);

  // The copy, each relative import without its `.js`.
  const creates = new Map<string, string>();
  for (const file of files) {
    creates.set(join(vendorRoot, file), withoutJsExtensions(await readFile(join(srcDir, file), "utf8")));
  }

  // Each subpath the package exports, and the import of the copy that replaces it.
  const specifiers = new Map<string, string>();
  for (const [subpath, module] of subpathTargets(installed, files)) {
    const from = subpath === "." ? packageName : `${packageName}/${subpath.replace(/^\.\//, "")}`;
    specifiers.set(from, module === "index" ? `@/vendor/adminigloo/${what}` : `@/vendor/adminigloo/${what}/${module}`);
  }

  // The project's own files that import the package: every quoted specifier, in imports, mocks and requires alike.
  const quoted = new RegExp(String.raw`(["'])(${packageName.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?:\/[A-Za-z0-9_-]+)?)\1`, "g");
  const rewrites = new Map<string, string>();
  for (const rel of await codeFilesUnder(projectDir, projectDir, new Set([VENDOR_DIR]))) {
    const text = await readFile(join(projectDir, rel), "utf8");
    if (!text.includes(packageName)) continue;
    const unknown: string[] = [];
    const next = text.replace(quoted, (match, quote: string, specifier: string) => {
      const to = specifiers.get(specifier);
      if (to === undefined) {
        unknown.push(specifier);
        return match;
      }
      return `${quote}${to}${quote}`;
    });
    if (unknown.length > 0) {
      throw new EjectError(`${rel.split(sep).join("/")} imports "${unknown[0]}", which ${packageName}@${installed.version} doesn't export. Fix that import first. Nothing was changed.`);
    }
    if (next !== text) rewrites.set(rel, next);
  }

  // package.json: the package out, and what the copy imports in, if it wasn't already.
  const out = JSON.parse(packageText) as typeof pkg;
  if (out.dependencies) delete out.dependencies[packageName];
  if (out.devDependencies) delete out.devDependencies[packageName];
  if (out.pnpm?.overrides) delete out.pnpm.overrides[packageName];
  const addedDependencies: string[] = [];
  const stillImports = Object.keys(installed.dependencies ?? {}).sort();
  for (const name of stillImports) {
    if (name in deps) continue;
    out.dependencies = { ...(out.dependencies ?? {}), [name]: installed.dependencies![name]! };
    addedDependencies.push(name);
  }
  if (out.dependencies) out.dependencies = Object.fromEntries(Object.entries(out.dependencies).sort(([a], [b]) => a.localeCompare(b)));

  // The record of the copy, beside any other vendored package's.
  const recordPath = join(VENDOR_DIR, "VENDORED.md");
  const record = renderVendoredRecord({
    packageName,
    version: installed.version,
    date: today(options.now ?? new Date()),
    scope,
    files,
    specifiers,
    stillImports,
  });
  const existing = existsSync(join(projectDir, recordPath)) ? await readFile(join(projectDir, recordPath), "utf8") : null;
  creates.set(recordPath, existing === null ? record : `${existing.trimEnd()}\n\n${record.replace(/^# Vendored packages\n\n/, "")}`);

  return {
    projectDir,
    target: what,
    packageName,
    version: installed.version,
    creates,
    rewrites,
    packageJson: `${JSON.stringify(out, null, 2)}\n`,
    addedDependencies,
    specifiers,
    stillImports,
  };
}

/** Write the plan. The copy and the record first, then the imports, then package.json last. */
export async function applyEject(plan: EjectPlan): Promise<void> {
  const { mkdir, writeFile } = await import("node:fs/promises");
  for (const [rel, text] of [...plan.creates, ...plan.rewrites]) {
    const path = join(plan.projectDir, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  await writeFile(join(plan.projectDir, "package.json"), plan.packageJson);
}

/** What the person does next, and nothing they don't. */
export function ejectNextSteps(plan: EjectPlan, build: { readonly ran: boolean; readonly ok: boolean } | null): string {
  const lines = [
    "",
    `Ejected ${plan.packageName} ${plan.version} into src/vendor/adminigloo/${plan.target}/ (${[...plan.creates.keys()].length - 1} files).`,
    `  ${plan.rewrites.size} file${plan.rewrites.size === 1 ? "" : "s"} of yours now import the copy; ${plan.packageName} is out of package.json.`,
    ...(plan.addedDependencies.length > 0 ? [`  Added to package.json, because the copy imports them: ${plan.addedDependencies.join(", ")}.`] : []),
    "  src/vendor/adminigloo/VENDORED.md says what was copied, what is lost, and that the copy still imports",
    `  ${plan.stillImports.join(" and ") || "nothing"} from the private registry. Its license is the owner's decision, not yet chosen.`,
    "",
    ...(build === null
      ? ["next build was not run (--no-build). Run it before you commit: pnpm exec next build"]
      : build.ok
        ? ["next build passed with the copy."]
        : ["next build FAILED with the copy: read the error above before you commit. Every change is in git's diff."]),
    "",
    "Then: pnpm install (the lockfile drops the package), pnpm test, and commit.",
    "",
  ];
  return lines.join("\n");
}
