import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8"));
const README = readFileSync(`${root}/README.md`, "utf8");

describe("package.json", () => {
  it("is named and scoped correctly, with a plain semver version (a changeset writes it)", () => {
    expect(pkg.name).toBe("@adminigloo/reviews");
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.publishConfig).toEqual({ registry: "https://npm.pkg.github.com", access: "public" });
  });

  it("gives `require` the CommonJS types (.d.cts) and `import` the ESM types (.d.ts), for every entry", () => {
    expect(Object.keys(pkg.exports).sort()).toEqual([".", "./moderation", "./package.json", "./review-form", "./schema", "./server", "./sql/*", "./ui"]);
    for (const entry of [".", "./schema", "./server", "./ui", "./review-form", "./moderation"]) {
      const base = entry === "." ? "index" : entry.slice(2);
      expect(pkg.exports[entry]).toEqual({
        import: { types: `./dist/${base}.d.ts`, default: `./dist/${base}.js` },
        require: { types: `./dist/${base}.d.cts`, default: `./dist/${base}.cjs` },
      });
    }
  });

  it("ships dist, sql and the docs — and nothing else it needs to publish", () => {
    expect(pkg.files.sort()).toEqual(["CHANGELOG.md", "README.md", "dist", "sql"].sort());
  });

  it("depends only on @adminigloo/db at runtime; drizzle-orm, react and zod are peers", () => {
    expect(Object.keys(pkg.dependencies)).toEqual(["@adminigloo/db"]);
    expect(Object.keys(pkg.peerDependencies).sort()).toEqual(["drizzle-orm", "react", "zod"]);
  });
});

describe("README", () => {
  it("states the no-fake-reviews rule", () => {
    expect(README).toMatch(/made-up/i);
    expect(README).toMatch(/placeholder/i);
  });

  it("names both display components", () => {
    expect(README).toContain("HomeReviewQuotes");
    expect(README).toContain("InlineReviewQuote");
  });
});
