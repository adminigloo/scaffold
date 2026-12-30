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
 *   3. rewrites every quoted specifier of the package in the project's own
 *      code, AT ANY DEPTH, to the vendored copy: `@scope/site-assistant` and
 *      each subpath it exports (`/server`, `/check`, `/test`, ...) become
 *      `@/vendor/adminigloo/site-assistant/...`, and one it doesn't export
 *      (`/dist/x.js`, `/nope`) is refused, with every such import named;
 *   4. points the generated docs at the copy (README.md's and SCAFFOLD.md's
 *      package line, docs/assistant-testing.md's imports) and records the
 *      eject in adminigloo.json (`ejected`), which `upgrade` and `add` read so
 *      they never put the package back (ejected.ts);
 *   5. takes the package out of package.json (every dependency list, and
 *      pnpm.overrides), and adds any package the source imports that the
 *      project didn't depend on directly (@scope/ai and @scope/provider);
 *   6. writes src/vendor/adminigloo/VENDORED.md: the version, the date, what is
 *      lost, what it still imports from the private registry, and where its
 *      license is; and the license itself, LICENSE.md in the copy's folder
 *      (eject-license.ts: the owner's "internal source copy" terms, a DRAFT
 *      for a lawyer to review, the licensee, licensor, version and date filled
 *      in; the kit names no licensor);
 *   7. scans the project once more, as it will be written (everything but
 *      src/vendor/: code, styles, JSON and YAML alike), and refuses if
 *      anything still names the package as an import;
 *   8. then (in the CLI) runs `next build` WITH THE PACKAGE OUT OF
 *      node_modules (`buildWithoutPackage`), so an import that still needs it
 *      fails here and not on the next deploy.
 *
 * "OWNING THE CODE" MEANS THE ASSISTANT'S SOURCE, NOT A REGISTRY-FREE APP:
 * the copy still imports @scope/ai (the ledger) and @scope/provider (the model
 * seam) from the private registry, and VENDORED.md says so.
 */

import { existsSync, realpathSync } from "node:fs";
import { lstat, readFile, readdir, rename, rm, stat, unlink } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { DEFAULT_LICENSOR, LICENSE_FILENAME, renderSourceCopyLicense } from "./eject-license.js";
import { CODE_FILE, DOC_FILE, docThroughEjected, specifierPattern, withoutPackages } from "./ejected.js";
import { displayNameOf } from "./emit.js";
import { MANIFEST_FILENAME, manifestWithEjected, renderManifest, type EjectedPackage, type ProjectManifest } from "./manifest.js";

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
  /** Files to write (new), relative to the project: the vendored source, its LICENSE.md and VENDORED.md. */
  readonly creates: ReadonlyMap<string, string>;
  /** How many source files were copied (`creates` also holds the license and the record). */
  readonly copied: number;
  /** The license written beside the copy (its path from the project's root), and who it is between. */
  readonly license: { readonly path: string } & LicenseParties;
  /** The project's own code whose imports change, relative to the project. */
  readonly rewrites: ReadonlyMap<string, string>;
  /** The docs that name the package, pointed at the copy, and adminigloo.json with the eject recorded. */
  readonly docs: ReadonlyMap<string, string>;
  /** What adminigloo.json records for it (`ejected`). */
  readonly record: EjectedPackage;
  /** package.json as it will be written. */
  readonly packageJson: string;
  /** Dependencies added because the copied source imports them and the project didn't list them. */
  readonly addedDependencies: readonly string[];
  /** The import specifiers rewritten, from → to. */
  readonly specifiers: ReadonlyMap<string, string>;
  /** What the copy still imports from the registry (the package's own dependencies). */
  readonly stillImports: readonly string[];
}

/** Where a party's name came from, said back by eject's next steps. */
export type LicenseValueSource = "flag" | "package.json" | "default";

export interface LicenseParties {
  readonly licensee: string;
  readonly licenseeFrom: LicenseValueSource;
  readonly licensor: string;
  readonly licensorFrom: LicenseValueSource;
}

/** What eject takes besides the target: the day (tests), and the license's parties (`--licensee`, `--licensor`). */
export interface EjectOptions {
  readonly now?: Date;
  readonly licensee?: string;
  readonly licensor?: string;
}

/** The longest name a party may have: a business's legal name fits, a paragraph doesn't. */
const MAX_PARTY_NAME = 120;

/** A party's name, trimmed, or refused: one line of words, at most MAX_PARTY_NAME characters. */
function partyName(value: unknown, where: string): string {
  if (typeof value !== "string") throw new EjectError(`${where} must be a name in words (a string). Nothing was changed.`);
  const name = value.trim().replace(/[ \t]+/g, " ");
  if (name === "") throw new EjectError(`${where} is empty. Give the name, or leave it out. Nothing was changed.`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new EjectError(`${where} must be one line, with no control characters. Nothing was changed.`);
  if (name.length > MAX_PARTY_NAME) throw new EjectError(`${where} is ${name.length} characters; a name is at most ${MAX_PARTY_NAME}. Nothing was changed.`);
  return name;
}

/**
 * Who the copy's license is between. Each party: the flag, else
 * package.json's `adminigloo` settings (`{ "licensor": "...", "licensee":
 * "..." }`, the project's own), else the default: the licensee is the
 * project's name in words, the licensor DEFAULT_LICENSOR. The kit names no
 * licensor. A value that is there but isn't a one-line name is refused, never
 * quietly replaced by the default.
 */
export function licenseParties(input: {
  readonly flags: Pick<EjectOptions, "licensee" | "licensor">;
  /** package.json's `adminigloo` field, as it was read. */
  readonly settings: unknown;
  /** The project's name in words: the licensee when nothing names one. */
  readonly projectName: string;
}): LicenseParties {
  const { flags, settings } = input;
  if (settings !== undefined && (settings === null || typeof settings !== "object" || Array.isArray(settings))) {
    throw new EjectError(`package.json's "adminigloo" must be an object, like { "licensor": "...", "licensee": "..." }. Nothing was changed.`);
  }
  const set = (settings ?? {}) as Record<string, unknown>;
  const pick = (key: "licensee" | "licensor", fallback: string): [string, LicenseValueSource] => {
    if (flags[key] !== undefined) return [partyName(flags[key], `--${key}`), "flag"];
    if (set[key] !== undefined) return [partyName(set[key], `package.json's adminigloo.${key}`), "package.json"];
    return [fallback, "default"];
  };
  const [licensee, licenseeFrom] = pick("licensee", input.projectName);
  const [licensor, licensorFrom] = pick("licensor", DEFAULT_LICENSOR);
  return { licensee, licenseeFrom, licensor, licensorFrom };
}

/** The project's name in words: adminigloo.json's `projectName`, else package.json's name (its scope off). */
function projectNameInWords(manifest: ProjectManifest | null, packageName: unknown): string {
  const fromManifest = (manifest?.answers as { projectName?: unknown } | undefined)?.projectName;
  const name = typeof fromManifest === "string" && fromManifest !== "" ? fromManifest : typeof packageName === "string" ? packageName.replace(/^@[^/]+\//, "") : "";
  return name === "" ? "the business named in your agreement" : displayNameOf(name);
}

/** Folders never read for imports to rewrite. */
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", ".vercel", "dist", "coverage", ".turbo"]);

/**
 * What the last scan reads for an import left behind: code and MDX, styles
 * (`@import "pkg/x.css"`), JSON (tsconfig's `paths` and `types`, package.json
 * as it will be written) and YAML (pnpm-workspace.yaml's overrides). Not the
 * docs, which name the package in prose, nor the records that must: the
 * manifest and the lockfiles (the next install rewrites those).
 */
const SCANNED = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|mdx|css|scss|sass|less|json|jsonc|ya?ml|html|vue|svelte|astro)$/;
const NOT_SCANNED = new Set([MANIFEST_FILENAME, "package-lock.json", "pnpm-lock.yaml", "npm-shrinkwrap.json"]);

/** Every file under `dir` whose name `test` matches, relative to `root`, never under a SKIP_DIRS folder or a path in `skip`. */
async function filesUnder(root: string, dir: string, skip: ReadonlySet<string>, test: RegExp): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    const rel = relative(root, full);
    if (skip.has(rel)) continue;
    if (entry.isDirectory()) out.push(...(await filesUnder(root, full, skip, test)));
    else if (entry.isFile() && test.test(entry.name)) out.push(rel);
  }
  return out;
}

const posix = (rel: string) => rel.split(sep).join("/");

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

/** The project's adminigloo.json, or null when it has none. One that isn't JSON is refused: eject records itself there. */
async function readManifest(projectDir: string): Promise<ProjectManifest | null> {
  const path = join(projectDir, MANIFEST_FILENAME);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(await readFile(path, "utf8")) as ProjectManifest;
  } catch (error) {
    throw new EjectError(`${MANIFEST_FILENAME} isn't readable JSON (${error instanceof Error ? error.message : String(error)}), and eject records itself there. Nothing was changed.`);
  }
}

/** The package's scope: the project's own (adminigloo.json), else read off its dependencies. */
function scopeOf(manifest: ProjectManifest | null, dependencies: Readonly<Record<string, string>>, target: Ejectable): string {
  const scope = (manifest?.answers as { scope?: unknown } | undefined)?.scope;
  if (typeof scope === "string") return scope;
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
  /** The copy's license, from VENDORED.md's folder: `site-assistant/LICENSE.md` unless given. */
  readonly licensePath?: string;
}): string {
  const { packageName, version, date, scope } = input;
  const licensePath = input.licensePath ?? `${packageName.slice(packageName.indexOf("/") + 1)}/${LICENSE_FILENAME}`;
  return `# Vendored packages

## ${packageName} ${version}

Copied on ${date} by \`create-adminigloo-app eject site-assistant\`, from the version this project had installed (${packageName}@${version}, from the private registry). The copy is \`src/vendor/adminigloo/site-assistant/\` (${input.files.length} files); the package is no longer a dependency, and \`adminigloo.json\` records the eject (\`ejected\`).

**What changed in this project:** every import of the package now points at the copy:

${[...input.specifiers].map(([from, to]) => `- \`${from}\` → \`${to}\``).join("\n")}

The copy's own relative imports lost their \`.js\` extension; nothing else in it was changed. The generated docs (README.md, SCAFFOLD.md, docs/assistant-testing.md) point at the copy too.

### It still imports from the private registry

Owning this code means owning the assistant's source, not an app free of the registry. The copy imports ${input.stillImports.map((name) => `\`${name}\``).join(" and ")} (the ledger every answer is booked in, and the model seam the route calls through), which stay dependencies installed from the private registry (${scope}, GitHub Packages) with the same token as before.

### What is lost

- **Updates.** Fixes and changes in later releases of ${packageName} (the honesty check, the route, the signed cookie) no longer arrive with \`pnpm update\`, and \`create-app upgrade\` doesn't bring them either. Each one is yours to read and copy across by hand.
- **The package's own test suite.** Its tests were never published; this project's own tests of the assistant (src/assistant/__tests__, src/server/__tests__/site-assistant.test.ts) still run, against the copy.
- **Support for the copy as published.** Once you edit it, a problem in it is a problem in your code.

### Upgrades leave it out

\`create-app upgrade\` and \`create-app add\` read \`ejected\` in adminigloo.json: they don't put ${packageName} back in package.json, they say so when they run, and the files they write for the assistant import this copy. What they can't do is update the copy: a later release's files may use a module this copy (${version}) doesn't have, and upgrade names any such import. Bring that module across by hand from the newer release's source, then \`pnpm exec tsc --noEmit\` and \`pnpm test\`.

### License

This copy is licensed under the Igloo source copy license, in [\`${licensePath}\`](${licensePath}): for the licensee's own business only, with no resale, sharing or sublicensing. It is a DRAFT, and a lawyer should review it before the first paid copy. ${packageName} itself is published UNLICENSED, so the copy carries no other license, and it isn't to be published or passed on.
`;
}

/** Plan the eject. Reads the project and the installed package; writes nothing. */
export async function planEject(projectDir: string, target: string, options: EjectOptions = {}): Promise<EjectPlan> {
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
    [key: string]: unknown;
  };
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const manifest = await readManifest(projectDir);
  const scope = scopeOf(manifest, deps, what);
  const packageName = `${scope}/${what}`;
  const vendorRoot = join(VENDOR_DIR, what);

  if (manifest?.ejected?.[packageName] !== undefined || (!(packageName in deps) && existsSync(join(projectDir, vendorRoot)))) {
    throw new EjectError(`${packageName} is already ejected: the copy is ${posix(vendorRoot)} (src/vendor/adminigloo/VENDORED.md says which version). Nothing was changed.`);
  }
  if (!(packageName in deps)) {
    throw new EjectError(`${packageName} isn't a dependency of this project, so there is nothing to eject. It comes with --site-assistant (\`create-app add site-assistant\`).`);
  }
  const parties = licenseParties({ flags: options, settings: pkg["adminigloo"], projectName: projectNameInWords(manifest, pkg["name"]) });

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

  // The project's own code: EVERY quoted specifier of the package, at any depth, in imports, mocks and requires
  // alike. One the package exports goes to the copy; one it doesn't (a deep `/dist/x.js`, a subpath that never
  // existed) has nothing in the copy to go to, so the eject is refused with each one named.
  const skipVendor = new Set([VENDOR_DIR]);
  const pattern = specifierPattern(packageName);
  const rewrites = new Map<string, string>();
  const unknown: string[] = [];
  for (const rel of await filesUnder(projectDir, projectDir, skipVendor, CODE_FILE)) {
    const text = await readFile(join(projectDir, rel), "utf8");
    if (!text.includes(packageName)) continue;
    const next = text.replace(pattern, (match, quote: string, specifier: string) => {
      const to = specifiers.get(specifier);
      if (to === undefined) {
        unknown.push(`${posix(rel)} imports "${specifier}"`);
        return match;
      }
      return `${quote}${to}${quote}`;
    });
    if (next !== text) rewrites.set(rel, next);
  }
  if (unknown.length > 0) {
    throw new EjectError(
      `${unknown.length === 1 ? "An import names" : `${unknown.length} imports name`} a path ${packageName}@${installed.version} doesn't export, so the copy has nothing to point ${unknown.length === 1 ? "it" : "them"} at:\n` +
        unknown.map((line) => `  ${line}`).join("\n") +
        `\nIt exports ${[...specifiers.keys()].join(", ")}. Fix ${unknown.length === 1 ? "that import" : "those imports"} first. Nothing was changed.`,
    );
  }

  // The generated docs, pointed at the copy, and the record in adminigloo.json (`ejected`), which upgrade and add read.
  const record: EjectedPackage = { version: installed.version, into: posix(vendorRoot), on: today(options.now ?? new Date()) };
  const ejected = { [packageName]: record };
  const docs = new Map<string, string>();
  for (const rel of await filesUnder(projectDir, projectDir, skipVendor, DOC_FILE)) {
    const text = await readFile(join(projectDir, rel), "utf8");
    if (!text.includes(packageName)) continue;
    const next = docThroughEjected(text, ejected);
    if (next !== text) docs.set(rel, next);
  }
  if (manifest !== null) docs.set(MANIFEST_FILENAME, renderManifest(manifestWithEjected(manifest, ejected)));

  // package.json: the package out of every list (and pnpm.overrides), and what the copy imports in, if it wasn't already.
  const out = JSON.parse(withoutPackages(packageText, [packageName])) as typeof pkg;
  const addedDependencies: string[] = [];
  const stillImports = Object.keys(installed.dependencies ?? {}).sort();
  for (const name of stillImports) {
    if (name in deps) continue;
    out.dependencies = { ...(out.dependencies ?? {}), [name]: installed.dependencies![name]! };
    addedDependencies.push(name);
  }
  if (out.dependencies) out.dependencies = Object.fromEntries(Object.entries(out.dependencies).sort(([a], [b]) => a.localeCompare(b)));
  const packageJson = `${JSON.stringify(out, null, 2)}\n`;

  // The license, beside the copied source: who it is between, the version and the day filled in.
  const licensePath = join(vendorRoot, LICENSE_FILENAME);
  creates.set(
    licensePath,
    renderSourceCopyLicense({ packageName, version: installed.version, date: record.on, into: posix(vendorRoot), licensee: parties.licensee, licensor: parties.licensor }),
  );

  // The record of the copy, beside any other vendored package's.
  const recordPath = join(VENDOR_DIR, "VENDORED.md");
  const vendored = renderVendoredRecord({
    packageName,
    version: installed.version,
    date: record.on,
    scope,
    files,
    specifiers,
    stillImports,
    licensePath: posix(relative(VENDOR_DIR, licensePath)),
  });
  const existing = existsSync(join(projectDir, recordPath)) ? await readFile(join(projectDir, recordPath), "utf8") : null;
  creates.set(recordPath, existing === null ? vendored : `${existing.trimEnd()}\n\n${vendored.replace(/^# Vendored packages\n\n/, "")}`);

  // THE LAST LOOK, at the project as it will be written: anything outside the copy still naming the package as an
  // import (a stylesheet's @import, tsconfig's paths or types, a YAML override, a file the rewrite above can't read)
  // would fail the build, or put the package back on the next install. Refused, each one named.
  const left = await importsLeft(projectDir, packageName, new Map([...rewrites, ["package.json", packageJson]]));
  if (left.length > 0) {
    throw new EjectError(
      `After every import was pointed at the copy, ${left.length === 1 ? "this still names" : "these still name"} ${packageName}:\n` +
        left.map((line) => `  ${line}`).join("\n") +
        `\nWith the package gone, ${left.length === 1 ? "it" : "each"} would fail the build or put the package back. Point ${left.length === 1 ? "it" : "each one"} at src/vendor/adminigloo/${what} ` +
        `(@/vendor/adminigloo/${what}/...) or take it out, then run eject again. Nothing was changed.`,
    );
  }

  return {
    projectDir,
    target: what,
    packageName,
    version: installed.version,
    creates,
    copied: files.length,
    license: { path: posix(licensePath), ...parties },
    rewrites,
    docs,
    record,
    packageJson,
    addedDependencies,
    specifiers,
    stillImports,
  };
}

/**
 * Every place outside src/vendor/ that still names the package as a quoted
 * specifier, in the project as the plan will leave it (`planned` holds the
 * files the plan rewrites): `path:line  the line`. Empty is what an eject
 * needs.
 */
export async function importsLeft(projectDir: string, packageName: string, planned: ReadonlyMap<string, string> = new Map()): Promise<string[]> {
  const escaped = packageName.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const named = new RegExp(String.raw`["'\x60]${escaped}(?=[/"'\x60@])`);
  const out: string[] = [];
  const files = (await filesUnder(projectDir, projectDir, new Set([VENDOR_DIR]), SCANNED)).sort((a, b) => posix(a).localeCompare(posix(b)));
  for (const rel of files) {
    if (NOT_SCANNED.has(posix(rel))) continue;
    let text = planned.get(rel);
    if (text === undefined) {
      const full = join(projectDir, rel);
      if ((await stat(full)).size > 4 * 1024 * 1024) continue;
      text = await readFile(full, "utf8");
    }
    if (!text.includes(packageName)) continue;
    text.split(/\r?\n/).forEach((line, index) => {
      if (named.test(line)) out.push(`${posix(rel)}:${index + 1}  ${line.trim().slice(0, 120)}`);
    });
  }
  return out;
}

/** Write the plan. The copy and the record first, then the imports and the docs, then package.json last. */
export async function applyEject(plan: EjectPlan): Promise<void> {
  const { mkdir, writeFile } = await import("node:fs/promises");
  for (const [rel, text] of [...plan.creates, ...plan.rewrites, ...plan.docs]) {
    const path = join(plan.projectDir, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  await writeFile(join(plan.projectDir, "package.json"), plan.packageJson);
}

/** What `buildWithoutPackage` did. */
export interface EjectBuild {
  /** Whether the build ran at all (it doesn't when the package can't be moved aside for it). */
  readonly ran: boolean;
  readonly ok: boolean;
  /** Why it didn't run, or what was left behind. */
  readonly note?: string;
}

async function present(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** A link (pnpm's, a junction on Windows) is unlinked, never followed: the store it points at is other projects' too. */
async function removeLinkOrFolder(path: string): Promise<void> {
  if ((await lstat(path)).isSymbolicLink()) await unlink(path);
  else await rm(path, { recursive: true, force: true });
}

/**
 * PROVE THE COPY BUILDS WITHOUT THE PACKAGE (step 8). Until `pnpm install`
 * runs, the package is still in node_modules, and a build would pass with an
 * import of it left anywhere. So it's moved aside (renamed within its scope
 * folder: pnpm's link, not the store it points at) for the build:
 *
 *   - the build passes: the package stays out (the link is removed, the
 *     store untouched), as package.json now says;
 *   - the build fails, or throws: it's put back where it was, so the project
 *     is the eject's files and nothing else changed.
 *
 * Not there at all: the build runs as it is. Can't be moved: the build isn't
 * run, and `note` says why, since a build with the package present proves
 * nothing.
 */
export async function buildWithoutPackage(projectDir: string, packageName: string, build: () => boolean | Promise<boolean>): Promise<EjectBuild> {
  const installed = join(projectDir, "node_modules", ...packageName.split("/"));
  const aside = join(dirname(installed), `.${basename(installed)}.ejecting`);
  const shown = `node_modules/${packageName}`;
  if (await present(aside)) await removeLinkOrFolder(aside);
  const moved = await present(installed);
  if (moved) {
    try {
      await rename(installed, aside);
    } catch (error) {
      return { ran: false, ok: false, note: `${shown} couldn't be moved aside for the build (${error instanceof Error ? error.message : String(error)}).` };
    }
  }
  let ok = false;
  try {
    ok = await build();
  } finally {
    if (moved && !ok) await rename(aside, installed);
  }
  if (moved && ok) {
    try {
      await removeLinkOrFolder(aside);
    } catch (error) {
      return { ran: true, ok, note: `${posix(relative(projectDir, aside))} couldn't be removed (${error instanceof Error ? error.message : String(error)}); delete it.` };
    }
  }
  return { ran: true, ok };
}

/** The license's lines in the next steps: who it names, where each name came from, and that it is a draft. */
function licenseLines(license: EjectPlan["license"]): string[] {
  const from = (source: LicenseValueSource, key: "licensee" | "licensor") =>
    source === "flag" ? `--${key}` : source === "package.json" ? `package.json's adminigloo.${key}` : key === "licensee" ? "the project's name" : "the default wording";
  const lines = [
    `  ${license.path} licenses the copy (the Igloo source copy license, a DRAFT for a lawyer to review before the first paid copy):`,
    `    licensee: ${license.licensee} (${from(license.licenseeFrom, "licensee")}); licensor: ${license.licensor} (${from(license.licensorFrom, "licensor")}).`,
  ];
  if (license.licenseeFrom === "default") {
    lines.push("    If the business's legal name is different, change the Licensee line there (--licensee, or adminigloo.licensee in package.json, sets it at eject).");
  }
  if (license.licensorFrom === "default") {
    lines.push("    To name the licensor, change the Licensor line there (--licensor, or adminigloo.licensor in package.json, sets it at eject).");
  }
  return lines;
}

/** What the person does next, and nothing they don't. */
export function ejectNextSteps(plan: EjectPlan, build: EjectBuild | null): string {
  const docs = [...plan.docs.keys()].map(posix).sort();
  const lines = [
    "",
    `Ejected ${plan.packageName} ${plan.version} into src/vendor/adminigloo/${plan.target}/ (${plan.copied} files).`,
    `  ${plan.rewrites.size} file${plan.rewrites.size === 1 ? "" : "s"} of yours now import the copy; ${plan.packageName} is out of package.json.`,
    ...(docs.length > 0 ? [`  Pointed at the copy: ${docs.join(", ")}${docs.includes(MANIFEST_FILENAME) ? " (which records the eject, so upgrade and add leave the package out)" : ""}.`] : []),
    ...(plan.addedDependencies.length > 0 ? [`  Added to package.json, because the copy imports them: ${plan.addedDependencies.join(", ")}.`] : []),
    "  src/vendor/adminigloo/VENDORED.md says what was copied, what is lost, and that the copy still imports",
    `  ${plan.stillImports.join(" and ") || "nothing"} from the private registry.`,
    ...licenseLines(plan.license),
    "",
    ...(build === null
      ? ["next build was not run (--no-build). Before you commit: pnpm install (it takes the package out of node_modules), then pnpm exec next build."]
      : !build.ran
        ? [`next build was not run: ${build.note ?? "the package couldn't be moved aside"} Before you commit: pnpm install (it takes the package out of node_modules), then pnpm exec next build.`]
        : build.ok
          ? [`next build passed with the copy, and with ${plan.packageName} out of node_modules.`, ...(build.note ? [`  ${build.note}`] : [])]
          : [
              `next build FAILED with the copy and ${plan.packageName} out of node_modules: read the error above before you commit.`,
              `  The package was put back in node_modules; every change eject made is in git's diff.`,
            ]),
    "",
    "Then: pnpm install (the lockfile drops the package), pnpm test, and commit.",
    "",
  ];
  return lines.join("\n");
}
