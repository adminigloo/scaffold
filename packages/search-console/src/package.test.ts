import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8"));
const README = readFileSync(`${root}/README.md`, "utf8");

describe("package.json", () => {
  it("is named and scoped correctly", () => {
    expect(pkg.name).toBe("@adminigloo/search-console");
    expect(pkg.publishConfig).toEqual({ registry: "https://npm.pkg.github.com", access: "public" });
  });

  it("gives `require` the CommonJS types (.d.cts) and `import` the ESM types (.d.ts), for every entry", () => {
    expect(Object.keys(pkg.exports).sort()).toEqual([".", "./env", "./package.json", "./schema", "./sql/*"]);
    for (const entry of [".", "./env", "./schema"]) {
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

  it("has no runtime dependencies — drizzle-orm is a peer, nothing else is needed", () => {
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(Object.keys(pkg.peerDependencies)).toEqual(["drizzle-orm"]);
  });
});

describe("README", () => {
  it("says it's part of the SEO & AEO bundle", () => {
    expect(README).toMatch(/Part of the SEO & AEO bundle/);
  });

  it("names the three env vars", () => {
    for (const name of ["GSC_SERVICE_ACCOUNT_EMAIL", "GSC_PRIVATE_KEY", "GSC_PROPERTY"]) expect(README).toContain(name);
  });

  it("says there is no googleapis SDK", () => {
    expect(README).toMatch(/no `?googleapis`?/i);
  });
});
