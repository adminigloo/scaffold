import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

/**
 * The package's reason to exist: a loop that imports the seam imports no
 * vendor. Pinned two ways — the source, so a stray `import Anthropic from` in
 * the root fails review before it fails a bundle; and the module graph at
 * run time, so even the adapter entry can be loaded by an app with no SDK
 * installed (it imports the SDK for its types only). The manifest is pinned
 * with it: no `dependencies` at all, the SDK an optional peer, and `src`
 * published, which `create-app eject` needs.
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

describe("no SDK outside the anthropic entry", () => {
  it("the source names the SDK in anthropic.ts alone, and there only as a type import", () => {
    const files = sourceFiles();
    expect(files).toEqual(["anthropic.ts", "index.ts", "provider.ts", "testing.ts"]);
    for (const file of files) {
      const text = readFileSync(`${srcDir}${file}`, "utf8");
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const mentions = code.match(new RegExp(`^.*${SDK.replace("/", "\\/")}.*$`, "gm")) ?? [];
      if (file === "anthropic.ts") {
        expect(mentions.length).toBeGreaterThan(0);
        for (const line of mentions) expect(line.trim()).toMatch(/^import type .* from "@anthropic-ai\/sdk";$/);
      } else {
        expect(mentions, `${file} names ${SDK}`).toEqual([]);
      }
    }
  });

  it("loading every entry loads no SDK code", async () => {
    vi.doMock(SDK, () => {
      throw new Error(`${SDK} was loaded`);
    });
    try {
      const root = await import("../index.js");
      expect(typeof root.replayMessages).toBe("function");
      const testing = await import("../testing.js");
      expect(typeof testing.fakeProvider).toBe("function");
      const anthropic = await import("../anthropic.js");
      expect(typeof anthropic.createAnthropicProvider).toBe("function");
    } finally {
      vi.doUnmock(SDK);
    }
  });

  it("the manifest has no dependencies, the SDK as an optional peer, and ships src", () => {
    const manifest = JSON.parse(readFileSync(`${rootDir}package.json`, "utf8")) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
      files?: string[];
      exports?: Record<string, unknown>;
    };
    expect(manifest.dependencies).toBeUndefined();
    expect(Object.keys(manifest.peerDependencies ?? {})).toEqual([SDK]);
    expect(manifest.peerDependenciesMeta?.[SDK]?.optional).toBe(true);
    expect(manifest.files).toEqual(expect.arrayContaining(["dist", "src", "README.md"]));
    expect(Object.keys(manifest.exports ?? {})).toEqual([".", "./anthropic", "./testing", "./package.json"]);
  });
});
