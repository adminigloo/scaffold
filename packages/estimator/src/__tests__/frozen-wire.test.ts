import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildFrozenWire } from "./frozen-wire-build.js";

/**
 * BACKWARDS COMPATIBILITY, BYTE FOR BYTE (0.10). Everything a 0.9.1 host or
 * widget already reads — the public config and `calculate` for every sample
 * product, a ramp lead's event snapshot and email variables, its rows after a
 * staff recompute, and the quote the customer opens — must answer exactly as
 * 0.9.1 did. The fixture was captured from origin/main before the 0.10 work
 * (frozen-wire-build.ts says how); there is no switch to rewrite it. A change
 * that moves it is a change for every existing host, and needs its own
 * decision.
 */

const fixture = join(dirname(fileURLToPath(import.meta.url)), "__fixtures__", "wire-0.9.1.json");

describe("the 0.9.1 wire is unchanged", () => {
  it("config, calculate, a lead's snapshot and emails, its rows after recompute, and its quote", async () => {
    const saved = JSON.parse(readFileSync(fixture, "utf8")) as unknown;
    expect(JSON.stringify(await buildFrozenWire())).toBe(JSON.stringify(saved));
  });
});
