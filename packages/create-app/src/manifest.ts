/**
 * `adminigloo.json` — what this project is, written down by the thing that
 * built it.
 *
 * Until now the only record of a generated project's shape was the shape
 * itself: which packages are in `package.json`, which directories exist under
 * `app/`. Every tool that needed the answer re-derived it, so "does this
 * project have an admin panel?" had one implementation in the emitter, another
 * in a test, and a third in whatever script asked next — and they drifted. The
 * generated `/admin` link that 404'd in a `--admin none` project was that drift
 * reaching a customer.
 *
 * This file is the single derived answer. The matrix CI reads it to label a
 * run, a `doctor` command will read it to check the project still matches what
 * it was generated as, and the private component registry will read
 * `capabilities` to decide whether a component's requirements are met.
 *
 * PURELY DERIVED, and that is the load-bearing property rather than a
 * simplification. Every field is a function of `answers`, so the manifest can
 * be rebuilt from scratch and compared byte for byte against the copy on disk —
 * which is how drift gets detected at all. One hand-edited field anywhere in
 * here would make that comparison meaningless for the whole file. That is why
 * there is nowhere in this manifest to record a forked module: a fork is real
 * and worth recording, no tool can infer it, and it therefore belongs in
 * `SCAFFOLD.md`, which is prose and says plainly which part a human owns.
 *
 * ONE FIELD ISN'T DERIVED FROM `answers`, and a tool writes it: `ejected`
 * (create-app 0.50), the packages `create-app eject` copied into
 * src/vendor/adminigloo/. A tool did the copying, so a tool records it, and the
 * manifest can still be rebuilt and compared: `buildManifest(answers,
 * version, ejected)` reproduces it. `upgrade` and `add` read it, and leave an
 * ejected package out of what they write (ejected.ts). A project with nothing
 * ejected has no such field, so its manifest is what it always was.
 */

import {
  capabilitiesFor,
  optionalEnvFor,
  overlayNamesFor,
  packagesFor,
  requiredEnvFor,
  type Answers,
} from "./answers.js";
import { versionRangeFor } from "./versions.js";

/** Written at the project root, beside `package.json`. */
export const MANIFEST_FILENAME = "adminigloo.json";

/**
 * Bumped only when the SHAPE changes in a way a reader cannot absorb.
 *
 * Adding a capability key is not a shape change; removing a field or changing
 * what one means is. A reader that finds a version it does not know should say
 * so and stop, rather than guessing at fields that may have moved.
 */
export const MANIFEST_VERSION = 1;

/**
 * A package `create-app eject` copied into the project (create-app 0.50),
 * recorded under `ejected` by that command, never by hand.
 */
export interface EjectedPackage {
  /** The version that was copied: the one the project's node_modules held. */
  readonly version: string;
  /** Where the copy is, from the project's root, with forward slashes (`src/vendor/adminigloo/site-assistant`). */
  readonly into: string;
  /** The day it was copied (UTC, YYYY-MM-DD). */
  readonly on: string;
}

export interface ProjectManifest {
  /**
   * Addressed to whoever opens the file. JSON has no comments and this file
   * will be opened by people, not only by tools.
   */
  readonly "//": readonly string[];
  readonly manifestVersion: number;
  readonly generator: {
    readonly name: string;
    readonly version: string;
  };
  /**
   * The complete input. Feeding these back to the generator reproduces the
   * project, which is the first thing anyone wants when a generated app
   * misbehaves — and the reason the answers are stored whole rather than
   * summarised into the fields below.
   */
  readonly answers: Answers;
  /** Scoped package name -> the range this project depends on. An ejected package isn't one. */
  readonly packages: Readonly<Record<string, string>>;
  /**
   * The packages whose source `create-app eject` copied into the project, by
   * name: the one field not derived from `answers` (see the top of this
   * file). Absent until something is ejected.
   */
  readonly ejected?: Readonly<Record<string, EjectedPackage>>;
  /** Overlay directories copied in, in the order they were applied. */
  readonly overlays: readonly string[];
  /** Stable keys naming what the project can be expected to do. */
  readonly capabilities: readonly string[];
  readonly env: {
    /** The app will not boot until every one of these is set. */
    readonly required: readonly string[];
    /** Each changes documented behaviour; none is needed to boot. */
    readonly optional: readonly string[];
  };
}

const PREAMBLE: readonly string[] = [
  "GENERATED FILE. Nobody maintains this by hand, and nobody should be asked to.",
  "Written by @adminigloo/create-app at generation time, and rewritten by its",
  "tooling — never edited in place.",
  "Every field here is derived from `answers` below, which is what makes the",
  "file useful: it can be rebuilt from those answers and compared against this",
  "copy, so drift between what the project claims and what it is becomes a",
  "thing a tool can find. A single hand-edited field would end that for the",
  "whole file.",
  "That is also why there is nowhere here to record a module you have forked",
  "from a base package. Forking is legitimate and worth writing down, but no",
  "tool can infer it — so it goes in SCAFFOLD.md, which says which part a",
  "person owns.",
];

/** Said in the preamble only when something is ejected, so no other project's manifest changes. */
const EJECTED_PREAMBLE: readonly string[] = [
  "One field is not derived from `answers`: `ejected`, which `create-app eject`",
  "writes. Each package named there was copied into src/vendor/adminigloo/ and is",
  "no longer installed; `upgrade` and `add` leave it out of what they write.",
];

export function buildManifest(
  answers: Answers,
  generatorVersion: string,
  ejected: Readonly<Record<string, EjectedPackage>> = {},
): ProjectManifest {
  const packages: Record<string, string> = {};
  for (const name of packagesFor(answers)) {
    packages[name] = versionRangeFor(name);
  }

  return manifestWithEjected({
    "//": PREAMBLE,
    manifestVersion: MANIFEST_VERSION,
    generator: { name: "@adminigloo/create-app", version: generatorVersion },
    answers,
    packages,
    overlays: overlayNamesFor(answers),
    capabilities: capabilitiesFor(answers),
    env: {
      required: requiredEnvFor(answers),
      optional: optionalEnvFor(answers),
    },
  }, ejected);
}

/**
 * The manifest with packages recorded as ejected (create-app 0.50): each one
 * out of `packages`, the record (`ejected`, by name) right after it, and the
 * preamble saying what that field is. Merged with any record already there;
 * the other fields, and their order, as they were. With nothing ejected, the
 * manifest itself.
 */
export function manifestWithEjected(manifest: ProjectManifest, ejected: Readonly<Record<string, EjectedPackage>>): ProjectManifest {
  const all: Record<string, EjectedPackage> = { ...(manifest.ejected ?? {}), ...ejected };
  const names = Object.keys(all).sort();
  if (names.length === 0) return manifest;
  const record = Object.fromEntries(names.map((name) => [name, all[name]!]));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(manifest)) {
    if (key === "ejected") continue;
    if (key === "//" && Array.isArray(value)) {
      out[key] = value.includes(EJECTED_PREAMBLE[0]) ? value : [...(value as string[]), ...EJECTED_PREAMBLE];
    } else if (key === "packages" && value !== null && typeof value === "object") {
      out[key] = Object.fromEntries(Object.entries(value as Record<string, string>).filter(([name]) => !(name in all)));
      out["ejected"] = record;
    } else {
      out[key] = value;
    }
  }
  if (!("ejected" in out)) out["ejected"] = record;
  return out as unknown as ProjectManifest;
}

export function renderManifest(manifest: ProjectManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
