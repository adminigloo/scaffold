/**
 * What a back office's first deploy taught (#6, #7, #10):
 *
 *   - its Neon project was in aws-us-west-2 and Vercel ran the functions in
 *     iad1, about 1.6 s per imported row: `--neon-region` now writes the
 *     matching `regions` into vercel.json (pdx1 there), and DEPLOYMENT.md has
 *     the table for setting it by hand;
 *   - a brand-new Vercel project's first deploy (the staging job's) became the
 *     production deployment, built with the Preview variables;
 *   - `vercel link` rewrote `.env.local` with only VERCEL_OIDC_TOKEN.
 *
 * Without the flag every file is what it was.
 */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ANSWERS,
  IncompatibleAnswersError,
  NEON_REGIONS,
  VERCEL_REGION_FOR_NEON,
  assertAnswersCompatible,
  vercelRegionFor,
  type Answers,
  type NeonRegion,
} from "../answers.js";
import { collectAnswers, HELP, parseArgs, UnknownFlagValueError } from "../cli.js";
import { planEmit, renderVercelJson, type EmitPlan } from "../emit.js";
import { defaultsOnlyPrompter } from "../prompt.js";

const TEMPLATE_DIR = join(__dirname, "..", "..", "template");

function answers(overrides: Partial<Answers> = {}): Answers {
  return { ...DEFAULT_ANSWERS, projectName: "acme-windows", ...overrides };
}

function file(p: EmitPlan, ...segments: string[]): string {
  const contents = p.files.get(join(...segments));
  if (contents === undefined) throw new Error(`the plan has no ${segments.join("/")}`);
  return contents;
}

describe("--neon-region: the server functions next to the database", () => {
  it("parses both spellings, never takes the value as the project name, and refuses a region it doesn't know", () => {
    expect(parseArgs(["acme", "--neon-region", "aws-us-west-2"])).toMatchObject({ name: "acme", neonRegion: "aws-us-west-2" });
    expect(parseArgs(["--neon-region=aws-us-east-1", "acme"])).toMatchObject({ name: "acme", neonRegion: "aws-us-east-1" });
    expect(parseArgs(["acme"])).not.toHaveProperty("neonRegion");
    expect(() => parseArgs(["acme", "--neon-region", "us-west-2"])).toThrow(UnknownFlagValueError);
    expect(HELP).toContain("--neon-region <r>");
    const block = HELP.slice(HELP.indexOf("  --neon-region"), HELP.indexOf("  --ai / --no-ai"));
    expect(block).toContain("aws-sa-east-1");
    for (const line of block.split("\n")) expect(line.length, line).toBeLessThanOrEqual(80);
  });

  it("maps each Neon region to the Vercel region beside it", () => {
    expect(VERCEL_REGION_FOR_NEON["aws-us-west-2"]).toBe("pdx1");
    expect(VERCEL_REGION_FOR_NEON["aws-us-east-1"]).toBe("iad1");
    expect(VERCEL_REGION_FOR_NEON["aws-us-east-2"]).toBe("cle1");
    expect(vercelRegionFor(undefined)).toBeNull();
    expect(vercelRegionFor("mars-north-1")).toBeNull();
    for (const region of NEON_REGIONS) expect(vercelRegionFor(region)).toMatch(/^[a-z]{3}1$/);
  });

  it("writes regions into vercel.json, and nothing at all without the flag", () => {
    const pinned = JSON.parse(renderVercelJson(answers({ neonRegion: "aws-us-west-2" }))) as Record<string, unknown>;
    expect(pinned.regions).toEqual(["pdx1"]);
    expect(Object.keys(pinned)).toEqual(["$schema", "framework", "regions", "git", "crons"]);
    const east = JSON.parse(renderVercelJson(answers({ neonRegion: "aws-us-east-1" }))) as Record<string, unknown>;
    expect(east.regions).toEqual(["iad1"]);
    const plain = renderVercelJson(answers());
    expect(plain).not.toContain("regions");
    expect(Object.keys(JSON.parse(plain) as object)).toEqual(["$schema", "framework", "git", "crons"]);
  });

  it("the CLI's answers carry it, the manifest and SCAFFOLD.md record it, and the plan's vercel.json has it", async () => {
    const flags = parseArgs(["acme-windows", "--yes", "--neon-region", "aws-us-west-2"]);
    const got = await collectAnswers(flags, defaultsOnlyPrompter());
    expect(got.neonRegion).toBe("aws-us-west-2");
    const p = await planEmit(TEMPLATE_DIR, "/out", got);
    expect(JSON.parse(file(p, "vercel.json")).regions).toEqual(["pdx1"]);
    expect(JSON.parse(file(p, "adminigloo.json")).answers.neonRegion).toBe("aws-us-west-2");
    expect(file(p, "SCAFFOLD.md")).toMatch(/\| Neon region \| `?aws-us-west-2`? \|/);

    const without = await collectAnswers(parseArgs(["acme-windows", "--yes"]), defaultsOnlyPrompter());
    expect(without).not.toHaveProperty("neonRegion");
    const q = await planEmit(TEMPLATE_DIR, "/out", without);
    expect(file(q, "vercel.json")).not.toContain("regions");
    expect(JSON.parse(file(q, "adminigloo.json")).answers).not.toHaveProperty("neonRegion");
    expect(file(q, "SCAFFOLD.md")).not.toContain("Neon region");
  });

  it("a manifest naming a region it doesn't know is refused, not silently left in iad1", () => {
    expect(() => assertAnswersCompatible(answers({ neonRegion: "aws-mars-1" as NeonRegion }))).toThrow(IncompatibleAnswersError);
    expect(() => assertAnswersCompatible(answers({ neonRegion: "aws-us-west-2" }))).not.toThrow();
  });
});

describe("DEPLOYMENT.md: the region, the first deploy, and vercel link", async () => {
  const deployment = file(await planEmit(TEMPLATE_DIR, "/out", answers()), "DEPLOYMENT.md");

  it("says why the functions belong next to the database, with the table to set it by hand", () => {
    expect(deployment).toContain("### `vercel.json` regions: the functions next to the database");
    expect(deployment).toContain("--neon-region");
    for (const region of NEON_REGIONS) {
      expect(deployment).toContain(region);
      expect(deployment).toContain(`\`["${VERCEL_REGION_FOR_NEON[region]}"]\``);
    }
  });

  it("warns that a new Vercel project's first deployment becomes production, and says to push main first", () => {
    expect(deployment).toContain("A new Vercel project's first deployment becomes its production");
    expect(deployment).toContain("KeyModeMismatchError");
    expect(deployment).toContain("push `main` before the first push to\n`staging`");
  });

  it("warns that vercel link can overwrite .env.local", () => {
    expect(deployment).toContain("**`vercel link` can overwrite `.env.local`.**");
    expect(deployment).toContain("VERCEL_OIDC_TOKEN");
  });
});
