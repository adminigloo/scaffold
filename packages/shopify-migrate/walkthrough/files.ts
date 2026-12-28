import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWalkthrough, type AiAnswersFile, type BuildOutput, type Platform } from "./build.js";
import { FIXTURE_FILES } from "./generate.js";

/**
 * Where the walkthrough's files live, and reading and writing them. The data
 * belongs to the site (adminigloo-studio, checked out beside this repo):
 *
 *   <dir>/fixtures/<export file>         the three sample exports
 *   <dir>/ai-requests/<platform>.json    every question the engine would send
 *   <dir>/ai-answers/<platform>.json     the recorded answers
 *   <dir>/<platform>.json                the walkthrough the page renders
 *   <dir>/downloads/<platform>/…         the files the page offers
 *
 * `WALKTHROUGH_DIR` points somewhere else.
 */

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const WALKTHROUGH_DIR = process.env["WALKTHROUGH_DIR"] ?? resolve(PACKAGE, "../../../adminigloo-studio/src/demo/import-walkthrough");

export function versions(): { intake: string; shopifyMigrate: string } {
  const version = (dir: string) => (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version: string }).version;
  return { intake: version(resolve(PACKAGE, "../intake")), shopifyMigrate: version(PACKAGE) };
}

export const paths = (dir: string, platform: Platform) => ({
  fixture: join(dir, "fixtures", FIXTURE_FILES[platform]),
  requests: join(dir, "ai-requests", `${platform}.json`),
  answers: join(dir, "ai-answers", `${platform}.json`),
  walkthrough: join(dir, `${platform}.json`),
});

export function readAnswers(dir: string, platform: Platform): AiAnswersFile | null {
  const file = paths(dir, platform).answers;
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as AiAnswersFile) : null;
}

/** The build, from the files on disk. */
export async function buildFromDisk(dir: string, platform: Platform): Promise<BuildOutput> {
  return buildWalkthrough({ platform, fixtureText: readFileSync(paths(dir, platform).fixture, "utf8"), answers: readAnswers(dir, platform), versions: versions() });
}

export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

export function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, "utf8");
}
