import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

/**
 * What this package must never hold: a key, an environment read, a vendor
 * SDK, a real contact detail, or a site's recorded replies. The app owns its
 * key, its switch and its secret; the package is handed them. Pinned on the
 * source, on the module graph at run time, and on the manifest.
 */
const srcDir = fileURLToPath(new URL("..", import.meta.url));
const rootDir = fileURLToPath(new URL("../..", import.meta.url));
const SDK = "@anthropic-ai/sdk";

function sourceFiles(): string[] {
  return readdirSync(srcDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => entry.name)
    .sort();
}

const source = (file: string) => readFileSync(`${srcDir}${file}`, "utf8");

const code = (file: string) =>
  source(file)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

/** Every comment in a file: the block comments and the whole-line `//` comments (the source has no `//` after code). */
const comments = (file: string) => [...source(file).matchAll(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm)].map((m) => m[0]).join("\n");

/**
 * The package ships its source (`files` includes `src`), so a comment is published too. None may carry the
 * history of the site the check was shaped on: no test-run wave or round, no chat id, no date, no QA path, no
 * owner quote, no page title of that site's. A rule's comment says what it catches and why, with a made-up
 * example if one helps.
 */
const HISTORY = /wave \d|\bc0\d\d\b|20\d\d-\d\d-\d\d|docs\/qa|round \d|the owner|studio or in-house/i;
/**
 * The names of the people, clients and projects of the site the check was shaped on: in no file, comment or
 * code. The list itself stays out of this public repository: hand it in as SITE_ASSISTANT_PRIVATE_NAMES (the
 * alternatives of a regular expression, `|`-separated) to run that check; without it the check is skipped.
 */
const PRIVATE_NAMES = process.env.SITE_ASSISTANT_PRIVATE_NAMES;
const NAMES = PRIVATE_NAMES ? new RegExp(PRIVATE_NAMES, "i") : null;

describe("the source", () => {
  it("is the modules the entries name, plus the page type and the cost arithmetic they share, and the voice kit ./test carries", () => {
    expect(sourceFiles()).toEqual(["capabilities.ts", "check.ts", "cost.ts", "index.ts", "knowledge.ts", "language.ts", "profile.ts", "server.ts", "site-page.ts", "test.ts", "visitor.ts", "voice-kit.ts", "wire.ts"]);
  });

  it.each(sourceFiles())("%s reads no environment and names no vendor SDK", (file) => {
    const text = code(file);
    expect(text).not.toMatch(/process\.env/);
    expect(text).not.toContain(SDK);
    expect(text).not.toMatch(/\bnew Anthropic\b|\bapiKey\b/);
  });

  it.each(sourceFiles())("%s holds no phone number, email address or web address of anyone's", (file) => {
    const text = code(file);
    expect(text).not.toMatch(/\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/);
    expect(text).not.toMatch(/\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i);
    expect(text).not.toMatch(/https?:\/\/(?!\$\{)[a-z]/i);
  });

  it.each(sourceFiles())("%s's comments carry no site's history (no wave, round, chat id, date, QA path or owner quote)", (file) => {
    const text = comments(file);
    const hit = HISTORY.exec(text);
    expect(hit ? `${file}: "${text.slice(Math.max(0, hit.index - 40), hit.index + 60).replace(/\s+/g, " ")}"` : null).toBeNull();
  });

  (NAMES ? it : it.skip).each(sourceFiles())("%s names no person, client or project of the site the check was shaped on", (file) => {
    const text = source(file);
    const hit = NAMES!.exec(text);
    expect(hit ? `${file}: "${text.slice(Math.max(0, hit.index - 40), hit.index + 60).replace(/\s+/g, " ")}"` : null).toBeNull();
  });

  it("the check, the capabilities, the knowledge and the language helpers import only each other and the profile", () => {
    for (const file of ["capabilities.ts", "check.ts", "knowledge.ts", "language.ts", "profile.ts", "wire.ts", "site-page.ts"]) {
      const imports = [...code(file).matchAll(/from "([^"]+)"/g)].map((m) => m[1]!);
      for (const spec of imports) expect(spec, `${file} imports ${spec}`).toMatch(/^\.\//);
    }
  });

  it("the server imports the provider seam and the rate arithmetic as types and pure functions only", () => {
    const imports = [...code("server.ts").matchAll(/^import (type )?[^;]*? from "(@[^"]+)"/gm)];
    expect(imports.map((m) => [m[1] === undefined ? "value" : "type", m[2]])).toEqual([
      ["type", "@adminigloo/ai"],
      ["type", "@adminigloo/provider"],
    ]);
    const cost = [...code("cost.ts").matchAll(/from "(@[^"]+)"/g)].map((m) => m[1]);
    expect(cost).toEqual(["@adminigloo/ai"]);
  });
});

describe("the module graph", () => {
  it("loading every entry loads no SDK code", async () => {
    vi.doMock(SDK, () => {
      throw new Error(`${SDK} was loaded`);
    });
    try {
      expect(typeof (await import("../index.js")).createSiteCheck).toBe("function");
      expect(typeof (await import("../check.js")).createSiteCheck).toBe("function");
      expect(typeof (await import("../capabilities.js")).createCapabilities).toBe("function");
      expect(typeof (await import("../knowledge.js")).createSiteKnowledge).toBe("function");
      expect(typeof (await import("../language.js")).guessLanguage).toBe("function");
      expect(typeof (await import("../visitor.js")).signReply).toBe("function");
      expect(typeof (await import("../server.js")).createSiteAssistantRoute).toBe("function");
      expect(typeof (await import("../test.js")).replay).toBe("function");
      expect(Object.keys(await import("../wire.js"))).toEqual([]);
    } finally {
      vi.doUnmock(SDK);
    }
  });
});

describe("the manifest", () => {
  const manifest = JSON.parse(readFileSync(`${rootDir}package.json`, "utf8")) as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    files?: string[];
    exports?: Record<string, unknown>;
  };

  it("depends on the seam and the rate arithmetic only, ships src for eject, and exports each subpath", () => {
    expect(Object.keys(manifest.dependencies ?? {}).sort()).toEqual(["@adminigloo/ai", "@adminigloo/provider"]);
    expect(manifest.peerDependencies).toBeUndefined();
    expect(manifest.files).toEqual(["dist", "src", "!src/__tests__", "README.md"]);
    expect(Object.keys(manifest.exports ?? {})).toEqual([".", "./check", "./capabilities", "./knowledge", "./language", "./visitor", "./server", "./wire", "./test", "./package.json"]);
  });
});
