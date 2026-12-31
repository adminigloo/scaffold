import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { createAudience, createDrizzleAudienceStore } from "@adminigloo/audience";
import type { AnalyticsAudience, AnalyticsDb } from "../context.js";

/**
 * The package as a consumer meets it: what `require` and `import` resolve
 * types to, how the audience is declared, and that the audience's own
 * instance is checked against what analytics passes it — strictly.
 */

const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const pkg = JSON.parse(readFileSync(`${PACKAGE_ROOT}/package.json`, "utf8")) as {
  exports: Record<string, { import: { types: string; default: string }; require: { types: string; default: string } }>;
  peerDependencies: Record<string, string>;
  peerDependenciesMeta: Record<string, { optional?: boolean }>;
  dependencies: Record<string, string>;
};

describe("package.json", () => {
  it("gives `require` the CommonJS types (.d.cts) and `import` the ESM types (.d.ts), for every entry", () => {
    expect(Object.keys(pkg.exports).sort()).toEqual([".", "./ad-platforms", "./ad-spend", "./ads", "./client", "./crawlers", "./dashboard", "./qr", "./schema", "./server-conversions"]);
    for (const [entry, conditions] of Object.entries(pkg.exports)) {
      const base = entry === "." ? "index" : entry.slice(2);
      expect([entry, conditions]).toEqual([
        entry,
        {
          import: { types: `./dist/${base}.d.ts`, default: `./dist/${base}.js` },
          require: { types: `./dist/${base}.d.cts`, default: `./dist/${base}.cjs` },
        },
      ]);
    }
  });

  it("declares the audience as an OPTIONAL peer (0.2 or later: the row source's IS NULL filter), never a dependency — vendorable without it", () => {
    // The audience's current minor (a release moving it must not turn this red), and never below 0.2.
    const [major, minor, patch] = (JSON.parse(readFileSync(new URL("../../../audience/package.json", import.meta.url), "utf8")) as { version: string }).version.split(".");
    // Any patch of that minor as the floor: changesets raises it to the
    // patch just released (2026-12-15), which made a fixed ".0" red on every patch.
    const range = String(pkg.peerDependencies["@adminigloo/audience"]);
    expect(range.startsWith("^")).toBe(true);
    expect(range.slice(1).split(".").slice(0, 2).join(".")).toBe(`${major}.${minor}`);
    // The floor is never above the server it names.
    expect(Number(range.split(".")[2])).toBeLessThanOrEqual(Number(patch));
    expect(Number(minor)).toBeGreaterThanOrEqual(2);
    expect(pkg.peerDependenciesMeta["@adminigloo/audience"]).toEqual({ optional: true });
    expect(pkg.dependencies["@adminigloo/audience"]).toBeUndefined();
  });
});

describe("the audience's shape", () => {
  it("the real createAudience instance is an AnalyticsAudience", () => {
    const audience = createAudience({ store: createDrizzleAudienceStore({ db: {} as AnalyticsDb }), secret: "test-secret-0123456789-abcdefghijklmnopqrstuvwxyz" });
    const shaped: AnalyticsAudience = audience;
    expect(typeof shaped.countedVisitorSql).toBe("function");
    expect(typeof shaped.mark).toBe("function");
    // 0.3: the server-side conversion asks it, and "count my visits again" undoes a mark.
    expect(typeof shaped.classifyActor).toBe("function");
    expect(typeof shaped.unmark).toBe("function");
  });

  it("is checked strictly: an audience whose countedVisitorSql cannot take what analytics passes does not compile", () => {
    // A future audience that dropped `null` for "this read has no time column".
    const narrower = {
      countedVisitorSql: (_column: SQLWrapper, _extra: { time: SQLWrapper; session: SQLWrapper }): SQL => sql`true`,
      excludedBreakdown: async () => ({ total: 0, byReason: {}, unit: "sessions" }),
    };
    // @ts-expect-error — parameters are checked contravariantly (property syntax), so this is refused
    const refused: AnalyticsAudience = narrower;
    expect(refused).toBe(narrower);
  });
});
