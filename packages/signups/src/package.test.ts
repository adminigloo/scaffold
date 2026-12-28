import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8"));
const README = readFileSync(`${root}/README.md`, "utf8");

describe("package.json", () => {
  it("is named and scoped correctly", () => {
    expect(pkg.name).toBe("@adminigloo/signups");
    expect(pkg.publishConfig).toEqual({ registry: "https://npm.pkg.github.com", access: "public" });
  });

  it("has a plain semver version (a changeset writes it)", () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("gives `require` the CommonJS types (.d.cts) and `import` the ESM types (.d.ts), for every entry", () => {
    expect(Object.keys(pkg.exports).sort()).toEqual([".", "./admin", "./package.json", "./schema", "./sql/*", "./ui"]);
    for (const entry of [".", "./admin", "./schema", "./ui"]) {
      const base = entry === "." ? "index" : entry.slice(2);
      expect(pkg.exports[entry]).toEqual({
        import: { types: `./dist/${base}.d.ts`, default: `./dist/${base}.js` },
        require: { types: `./dist/${base}.d.cts`, default: `./dist/${base}.cjs` },
      });
    }
  });

  it("ships dist, sql and README — and nothing else it needs to publish", () => {
    expect(pkg.files.sort()).toEqual(["README.md", "dist", "sql"].sort());
  });

  it("depends only on @adminigloo/db at runtime — drizzle/zod/react are peers", () => {
    expect(Object.keys(pkg.dependencies)).toEqual(["@adminigloo/db"]);
    expect(Object.keys(pkg.peerDependencies).sort()).toEqual(["drizzle-orm", "react", "zod"]);
  });

  it("names this package apart from @adminigloo/audience, which is a different concept", () => {
    expect(pkg.description).toMatch(/@adminigloo\/audience/);
  });
});

describe("README", () => {
  it("states the honest-copy rule", () => {
    expect(README).toMatch(/honest copy/i);
  });

  it("documents the lead-magnet-from-your-own-data pattern", () => {
    expect(README).toMatch(/lead magnet/i);
  });

  it("tells a caller leaving the rate limit unset that it's a real decision", () => {
    expect(README).toMatch(/leave it unset only on purpose/i);
  });
});
