/**
 * AN EJECTED PACKAGE, AS EVERY COMMAND THAT WRITES THE PROJECT SEES IT
 * (create-app 0.50).
 *
 * `create-app eject` copies a package's source into src/vendor/adminigloo/ and
 * records it in adminigloo.json (`ejected`). From then on, what the generator
 * writes is read THROUGH that record: by eject itself, on the project's own
 * files, and by `upgrade` and `add`, on the generator's output before they
 * compare it with the disk:
 *
 *   package.json             the package out of every dependency list and pnpm.overrides
 *   adminigloo.json            the record kept, the package out of `packages`
 *   README.md, SCAFFOLD.md   its "Installed packages" line says where the copy is
 *   every code file and doc  each quoted specifier of it, at any depth, points at the copy
 *
 * ONE FUNCTION FOR BOTH SIDES is what keeps an upgrade's three-way honest: a
 * file eject rewrote, and nobody touched since, is exactly what the older
 * generator wrote read through the record, so it is brought up to date
 * rather than set aside as an edit of yours, and nothing it writes puts the
 * package back.
 */

import { sep } from "node:path";
import { MANIFEST_FILENAME, manifestWithEjected, renderManifest, type EjectedPackage, type ProjectManifest } from "./manifest.js";

export type EjectedRecord = Readonly<Record<string, EjectedPackage>>;

/** The files whose imports are rewritten: code, and MDX (which imports too). */
export const CODE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|mdx)$/;
/** The docs whose "Installed packages" line and quoted specifiers are rewritten. */
export const DOC_FILE = /\.md$/;

/** The dependency lists of package.json a package is taken out of. */
const DEPENDENCY_LISTS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** How the project imports the copy: `src/vendor/adminigloo/site-assistant` is `@/vendor/adminigloo/site-assistant`. */
export function vendoredSpecifier(entry: EjectedPackage): string {
  return `@/${entry.into.replace(/^src\//, "")}`;
}

/**
 * Every quoted specifier of the package, at ANY depth: `"pkg"`, `'pkg/server'`,
 * `` `pkg/dist/x.js` `` (the same quote on both sides). The second group is
 * the specifier.
 */
export function specifierPattern(packageName: string): RegExp {
  return new RegExp(String.raw`(["'\x60])(${escapeRegExp(packageName)}(?:\/[^"'\x60\s]*)?)\1`, "g");
}

/** Each quoted specifier of an ejected package, pointed at its copy: `pkg/sub` is `@/vendor/adminigloo/<name>/sub`. */
export function pointAtCopy(text: string, ejected: EjectedRecord): string {
  let out = text;
  for (const [name, entry] of Object.entries(ejected)) {
    if (!out.includes(name)) continue;
    out = out.replace(specifierPattern(name), (_match, quote: string, specifier: string) => `${quote}${vendoredSpecifier(entry)}${specifier.slice(name.length)}${quote}`);
  }
  return out;
}

/** The line a doc's "Installed packages" list has for an ejected package: where the copy is, instead of a range. */
export function ejectedPackageLine(name: string, entry: EjectedPackage): string {
  const record = `${entry.into.slice(0, entry.into.lastIndexOf("/"))}/VENDORED.md`;
  return `- ${name} ${entry.version}: ejected, no longer installed. Its source is \`${entry.into}/\` (${record}).`;
}

/** A doc read through the record: each ejected package's list line, then its quoted specifiers. */
export function docThroughEjected(text: string, ejected: EjectedRecord): string {
  let out = text;
  for (const [name, entry] of Object.entries(ejected)) {
    if (!out.includes(name)) continue;
    out = out.replace(new RegExp(String.raw`^- \x60${escapeRegExp(name)}\x60 \S+[ \t]*(?=\r?$)`, "gm"), ejectedPackageLine(name, entry));
  }
  return pointAtCopy(out, ejected);
}

/** package.json with the packages out of every dependency list and pnpm.overrides; the text itself when none was there. */
export function withoutPackages(packageJson: string, names: readonly string[]): string {
  const pkg = JSON.parse(packageJson) as Record<string, unknown> & { pnpm?: { overrides?: Record<string, string> } };
  let changed = false;
  for (const list of DEPENDENCY_LISTS) {
    const deps = pkg[list] as Record<string, string> | undefined;
    for (const name of names) {
      if (deps && name in deps) {
        delete deps[name];
        changed = true;
      }
    }
  }
  for (const name of names) {
    if (pkg.pnpm?.overrides && name in pkg.pnpm.overrides) {
      delete pkg.pnpm.overrides[name];
      changed = true;
    }
  }
  return changed ? `${JSON.stringify(pkg, null, 2)}\n` : packageJson;
}

/** One file of the generator's output (or the project's), read through the record. */
export function throughEjected(relPath: string, text: string, ejected: EjectedRecord): string {
  const names = Object.keys(ejected);
  if (names.length === 0) return text;
  const path = relPath.split(sep).join("/");
  if (path === "package.json") return withoutPackages(text, names);
  if (path === MANIFEST_FILENAME) return renderManifest(manifestWithEjected(JSON.parse(text) as ProjectManifest, ejected));
  if (DOC_FILE.test(path)) return docThroughEjected(text, ejected);
  if (CODE_FILE.test(path)) return pointAtCopy(text, ejected);
  return text;
}

/** A whole plan's files read through the record (upgrade and add, on both the old and the new output). */
export function withEjected(files: ReadonlyMap<string, string>, ejected: EjectedRecord): ReadonlyMap<string, string> {
  if (Object.keys(ejected).length === 0) return files;
  return new Map([...files].map(([relPath, text]) => [relPath, throughEjected(relPath, text, ejected)]));
}

/**
 * The modules of each copy these files import, with the files importing
 * them: what `upgrade` checks the copy still has (a newer release's files
 * may use a module an older copy doesn't).
 */
export function copyModulesImported(files: ReadonlyMap<string, string>, ejected: EjectedRecord): Map<string, { readonly name: string; readonly entry: EjectedPackage; readonly module: string; readonly files: string[] }> {
  const found = new Map<string, { name: string; entry: EjectedPackage; module: string; files: string[] }>();
  for (const [name, entry] of Object.entries(ejected)) {
    const base = vendoredSpecifier(entry);
    const pattern = specifierPattern(base);
    for (const [relPath, text] of files) {
      if (!CODE_FILE.test(relPath) || !text.includes(base)) continue;
      for (const match of text.matchAll(pattern)) {
        const module = (match[2] ?? base).slice(base.length).replace(/^\//, "") || "index";
        const key = `${base}/${module}`;
        const seen = found.get(key) ?? { name, entry, module, files: [] };
        if (!seen.files.includes(relPath)) seen.files.push(relPath);
        found.set(key, seen);
      }
    }
  }
  return found;
}
