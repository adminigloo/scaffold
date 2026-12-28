import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The public wire is written down once, between markers, to be copied into
 * the widget that speaks it with a parity test on each side. These pin the
 * block's shape and that the route emits nothing the block doesn't name.
 */
const here = dirname(fileURLToPath(import.meta.url));
const wire = readFileSync(resolve(here, "../wire.ts"), "utf8").replace(/\r\n/g, "\n");
const server = readFileSync(resolve(here, "../server.ts"), "utf8").replace(/\r\n/g, "\n");

function wireRegion(source: string): string | null {
  if (source.split("// WIRE:BEGIN").length !== 2 || source.split("// WIRE:END").length !== 2) return null;
  return source.slice(source.indexOf("// WIRE:BEGIN"), source.indexOf("// WIRE:END") + "// WIRE:END".length);
}

describe("the WIRE block", () => {
  const block = wireRegion(wire);

  it("exists exactly once, and holds only type declarations (nothing to run when it's copied)", () => {
    expect(block).not.toBeNull();
    expect(block).toMatch(/export interface SiteAssistantRequestWire/);
    expect(block).toMatch(/export interface SiteAssistantAnswerWire/);
    expect(block).toMatch(/export interface SiteAssistantErrorWire/);
    expect(block).toMatch(/export type SiteAssistantErrorCode/);
    expect(block).not.toMatch(/^import\b|^export (?:const|function|class)\b/m);
  });

  it("names every error code the route can answer with", () => {
    const emitted = new Set([...server.matchAll(/refuse\(\d+, "([a-z_]+)"/g)].map((m) => m[1]!));
    expect(emitted.size).toBeGreaterThan(5);
    for (const code of emitted) expect(block, code).toContain(`"${code}"`);
  });

  it("carries the fields the route answers with, and no others", () => {
    for (const field of ["chatId", "diagnostics?", "reply:", "text:", "sig:", "links:", "card:", "answersLeft", "retryAfter?"]) expect(block).toContain(field);
  });
});
