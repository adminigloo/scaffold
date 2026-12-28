import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PUBLIC_ERROR_COPY } from "../site/client.js";

/**
 * The public wire is written once, in @adminigloo/site-assistant, and copied
 * here between the same markers. These fail when the copies drift, and when
 * the widget's copy for a visitor forgets a code the server can answer with.
 */
const here = dirname(fileURLToPath(import.meta.url));

function wireRegion(source: string): string | null {
  const text = source.replace(/\r\n/g, "\n");
  if (text.split("// WIRE:BEGIN").length !== 2 || text.split("// WIRE:END").length !== 2) return null;
  return text.slice(text.indexOf("// WIRE:BEGIN"), text.indexOf("// WIRE:END") + "// WIRE:END".length);
}

describe("wire parity with @adminigloo/site-assistant", () => {
  const mine = wireRegion(readFileSync(resolve(here, "../site/wire.ts"), "utf8"));
  const theirs = wireRegion(readFileSync(resolve(here, "../../../site-assistant/src/wire.ts"), "utf8"));

  it("the WIRE regions are byte-identical", () => {
    expect(mine).not.toBeNull();
    expect(theirs).not.toBeNull();
    expect(mine).toBe(theirs);
  });

  it("has a visitor's sentence for every error code the wire names, and none says permission", () => {
    const codes = [...(theirs ?? "").matchAll(/^\s+\| "([a-z_]+)"/gm)].map((m) => m[1]!);
    expect(codes.length).toBeGreaterThan(5);
    for (const code of codes) expect(PUBLIC_ERROR_COPY[code as keyof typeof PUBLIC_ERROR_COPY], code).toBeTruthy();
    for (const sentence of Object.values(PUBLIC_ERROR_COPY)) expect(sentence).not.toMatch(/permission/i);
  });
});
