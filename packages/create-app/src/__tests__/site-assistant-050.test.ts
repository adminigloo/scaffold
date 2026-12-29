/**
 * THE PUBLIC SITE ASSISTANT, AS THE GENERATOR WRITES IT (create-app 0.50):
 * `--site-assistant`, part of the --ai configuration. Read from the PLAN as
 * text; the generated project's own suite and `next build` run the files
 * (scripts/verify-generated.mjs). Eject is eject-050.test.ts.
 */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertAnswersCompatible,
  capabilitiesFor,
  DEFAULT_ANSWERS,
  IncompatibleAnswersError,
  optionalEnvFor,
  overlayNamesFor,
  packagesFor,
  requiredEnvFor,
  type Answers,
} from "../answers.js";
import { collectAnswers, HELP, nextSteps, parseArgs } from "../cli.js";
import { planEmit, renderEnvLocal, versionRangeFor, type EmitPlan } from "../emit.js";
import { defaultsOnlyPrompter } from "../prompt.js";
import { renderSiteAssistantSlot } from "../site-assistant-emit.js";
import { TEMPLATE_DIR } from "./configurations.js";

function answers(overrides: Partial<Answers> = {}): Answers {
  return { ...DEFAULT_ANSWERS, projectName: "kit-garden", ...overrides };
}

const ON = answers({ includeAi: true, includeSiteAssistant: true, includeMarketing: true });
const file = (plan: EmitPlan, path: string): string | undefined => plan.files.get(join(...path.split("/")));

let planned: Promise<EmitPlan> | null = null;
function onPlan(): Promise<EmitPlan> {
  planned ??= planEmit(TEMPLATE_DIR, "/out", ON);
  return planned;
}

describe("--site-assistant: the flag and the answer", () => {
  it("parses both ways, and is absent when not given", () => {
    expect(parseArgs(["--site-assistant"]).siteAssistant).toBe(true);
    expect(parseArgs(["--no-site-assistant"]).siteAssistant).toBe(false);
    expect("siteAssistant" in parseArgs(["--ai"])).toBe(false);
    expect(HELP).toContain("--site-assistant");
    expect(HELP).toContain("eject site-assistant");
  });

  it("is off by default and never prompted for, even with --ai", async () => {
    expect(DEFAULT_ANSWERS.includeSiteAssistant).toBe(false);
    const got = await collectAnswers(parseArgs(["acme", "--ai"]), defaultsOnlyPrompter());
    expect(got.includeSiteAssistant).toBe(false);
  });

  it("brings --ai with it when --ai isn't given, and is refused with --no-ai, with the reason", async () => {
    const got = await collectAnswers(parseArgs(["acme", "--site-assistant"]), defaultsOnlyPrompter());
    expect(got.includeAi).toBe(true);
    expect(got.includeSiteAssistant).toBe(true);
    await expect(collectAnswers(parseArgs(["acme", "--site-assistant", "--no-ai"]), defaultsOnlyPrompter())).rejects.toThrow(IncompatibleAnswersError);
    expect(() => assertAnswersCompatible(answers({ includeSiteAssistant: true, includeAi: false }))).toThrow(/needs --ai/);
  });

  it("installs the route's package, the model seam and the panel's, each once, at pinned ranges", () => {
    const on = packagesFor(answers({ includeAi: true, includeSiteAssistant: true, includeAssistant: true }));
    for (const pkg of ["@adminigloo/site-assistant", "@adminigloo/provider", "@adminigloo/assistant-widget"]) {
      expect(on.filter((name) => name === pkg), pkg).toHaveLength(1);
      expect(versionRangeFor(pkg)).toMatch(/^\^0\.\d+\.\d+$/);
    }
    expect(packagesFor(answers({ includeAi: true }))).not.toContain("@adminigloo/site-assistant");
    expect(overlayNamesFor(ON)).toContain("site-assistant");
    expect(capabilitiesFor(ON)).toContain("site-assistant.public-chat");
  });

  it("names its three variables as optional — a deployment boots without them, and the assistant stays off", () => {
    expect(optionalEnvFor(ON)).toEqual(expect.arrayContaining(["SITE_ASSISTANT_PUBLIC", "SITE_ASSISTANT_SECRET", "SITE_ASSISTANT_MODEL"]));
    expect(requiredEnvFor(ON)).not.toContain("SITE_ASSISTANT_SECRET");
  });
});

describe("--site-assistant: what is written", () => {
  it("writes the route, the glue, the four config files and the profile, the launcher, the tests and the docs", async () => {
    const plan = await onPlan();
    for (const path of [
      "app/api/assistant/route.ts",
      "src/server/site-assistant.ts",
      "src/assistant/persona.ts",
      "src/assistant/facts.ts",
      "src/assistant/capabilities.ts",
      "src/assistant/lines.ts",
      "src/assistant/profile.ts",
      "src/assistant/launcher.ts",
      "src/components/SiteAssistantLauncher.tsx",
      "src/components/SiteAssistantSlot.tsx",
      "src/assistant/__tests__/profile.test.ts",
      "src/server/__tests__/site-assistant.test.ts",
      "docs/assistant-testing.md",
      "scripts/assistant-prompt.ts",
      // The guard every --ai project carries, which covers these files too.
      "src/__tests__/no-unmetered-ai.test.ts",
    ]) {
      expect(file(plan, path), path).toBeDefined();
    }
  });

  it("builds the route on createSiteAssistantRoute, JSON in and out", async () => {
    const route = file(await onPlan(), "app/api/assistant/route.ts")!;
    expect(route).toContain('import { createSiteAssistantRoute } from "@adminigloo/site-assistant/server"');
    expect(route).toContain("export const POST = route.POST;");
    expect(route).not.toMatch(/__SCOPE__/);
  });

  it("ships dark: the switch exactly \"on\", the key required with no fallback, the limiter and network key injected", async () => {
    const glue = file(await onPlan(), "src/server/site-assistant.ts")!;
    expect(glue).toContain('return value === "on";');
    expect(glue).toContain("if (!secret || secret.length < MIN_SECRET_LENGTH) return null;");
    expect(glue).toContain('deriveKey(secret, "site-assistant:visitor:v1")');
    expect(glue).toContain("limiter: failClosedLimiter");
    expect(glue).toContain("networkKey,");
    expect(glue).toContain("deployed: isDeployed()");
    expect(glue).toContain("diagnostics: () => false");
    // Booked before the model is asked, failing closed with no database.
    expect(glue).toContain('if (!isDbConfigured(db)) return { ok: false, reason: "unavailable" };');
  });

  it("names the booking card's call and length from the one place the demo's facts state them", async () => {
    const plan = await onPlan();
    const glue = file(plan, "src/server/site-assistant.ts")!;
    expect(glue).toContain("typeName: FIRST_CALL.name, durationMinutes: FIRST_CALL.minutes");
    expect(glue).not.toMatch(/typeName: "|durationMinutes: \d/);
    const facts = file(plan, "src/assistant/facts.ts")!;
    expect(facts).toContain('export const FIRST_CALL = { name: "First call", minutes: 20 } as const;');
    // The /book page and the facts block are written from it, never a number of their own.
    expect(facts).toContain("takes ${FIRST_CALL.minutes} minutes");
    expect(facts).not.toMatch(/takes \d+ minutes/);
  });

  it("writes a random dev secret into .env.local, a fresh one each time, and leaves the switch unset", async () => {
    const env = file(await onPlan(), ".env.local")!;
    const secret = /^SITE_ASSISTANT_SECRET=(\S+)$/m.exec(env)?.[1];
    expect(secret?.length).toBeGreaterThanOrEqual(32);
    expect(env).toMatch(/^# SITE_ASSISTANT_PUBLIC=on$/m);
    expect(env).not.toMatch(/^SITE_ASSISTANT_PUBLIC=/m);
    expect(renderEnvLocal(ON)).not.toContain(`SITE_ASSISTANT_SECRET=${secret}`);
    expect(renderEnvLocal(ON, { siteAssistant: "x".repeat(40) })).toContain(`SITE_ASSISTANT_SECRET=${"x".repeat(40)}`);
    // And never a model key.
    expect(env).not.toMatch(/^ANTHROPIC_API_KEY=/m);
    expect(renderEnvLocal(answers({ includeAi: true }))).not.toContain("SITE_ASSISTANT_SECRET");
  });

  it("declares the three variables in src/env.ts, the secret at 32 characters or more", async () => {
    const env = file(await onPlan(), "src/env.ts")!;
    expect(env).toContain("SITE_ASSISTANT_PUBLIC: z.string().max(20).optional()");
    expect(env).toContain('SITE_ASSISTANT_SECRET: z.string().min(32, "at least 32 characters (openssl rand -base64 48)").optional()');
    expect(env).toContain("SITE_ASSISTANT_MODEL: z.string().min(1).max(120).optional()");
  });

  it("prices its default model in the one rate table", async () => {
    const ai = file(await onPlan(), "src/server/ai.ts")!;
    expect(ai).toContain('"claude-sonnet-5": {');
    expect(file(await onPlan(), "src/server/site-assistant.ts")).toContain('env.SITE_ASSISTANT_MODEL ?? "claude-sonnet-5"');
  });

  it("names the model provider to the visitor: in the launcher, and in the privacy page's paragraph", async () => {
    const plan = await onPlan();
    expect(file(plan, "src/assistant/launcher.ts")).toContain('export const SITE_ASSISTANT_PROVIDER = "Anthropic";');
    const legal = file(plan, "src/legal.ts")!;
    expect(legal).toContain('heading: "The chat on this site"');
    expect(legal).toMatch(/sent to Anthropic, .*the model provider/);
  });

  it("mounts the launcher in every project's (site) layout through a slot: the launcher while on, nothing without", async () => {
    const plan = await onPlan();
    expect(file(plan, "app/(site)/layout.tsx")).toContain("<SiteAssistantSlot />");
    expect(file(plan, "src/components/SiteAssistantSlot.tsx")).toContain("if (!siteAssistantAvailable()) return null;");
    expect(renderSiteAssistantSlot(answers())).toMatch(/return null;\n\}\n$/);
    expect(renderSiteAssistantSlot(answers())).not.toContain("@/server/site-assistant");
    const off = await planEmit(TEMPLATE_DIR, "/out", answers({ includeAi: true }));
    expect(file(off, "app/api/assistant/route.ts")).toBeUndefined();
    expect(file(off, "src/components/SiteAssistantSlot.tsx")).toContain("return null;");
  });

  it("adds the prompt dump to package.json, and the packages", async () => {
    const pkg = JSON.parse(file(await onPlan(), "package.json")!) as { scripts: Record<string, string>; dependencies: Record<string, string> };
    expect(pkg.scripts["assistant:prompt"]).toBe("tsx scripts/assistant-prompt.ts");
    for (const name of ["@adminigloo/site-assistant", "@adminigloo/provider", "@adminigloo/assistant-widget", "@adminigloo/ai", "@anthropic-ai/sdk"]) expect(pkg.dependencies[name], name).toBeDefined();
  });

  it("passes the generated project's own guard: no file builds a client of its own or reads the key", async () => {
    // The same two patterns src/__tests__/no-unmetered-ai.test.ts applies, over every file this overlay writes.
    const BUILDS_CLIENT = /new\s+Anthropic\s*\(/;
    const READS_KEY = /env\s*\.\s*ANTHROPIC_API_KEY|\[\s*["'`]ANTHROPIC_API_KEY["'`]\s*\]|ANTHROPIC_API_KEY\s*=/;
    const plan = await onPlan();
    const guard = file(plan, "src/__tests__/no-unmetered-ai.test.ts")!;
    expect(guard).toContain(`const BUILDS_CLIENT = /${BUILDS_CLIENT.source}/;`);
    for (const [path, text] of plan.files) {
      if (!/site-assistant|[\\/]assistant[\\/]|SiteAssistant/.test(path)) continue;
      expect(BUILDS_CLIENT.test(text) || READS_KEY.test(text), path).toBe(false);
    }
  });

  it("says in the next steps that it is off, about a made-up business, and untested", () => {
    const steps = nextSteps(ON, "/out/kit-garden");
    expect(steps).toContain("The public site assistant is OFF until you turn it on");
    expect(steps).toContain("MADE-UP");
    expect(steps).toContain("\"untested\"");
    expect(nextSteps(answers({ includeAi: true }), "/out")).not.toContain("public site assistant");
  });

  it("describes it in the generated README, not-included list and all", async () => {
    const readme = file(await onPlan(), "README.md")!;
    expect(readme).toContain("### Public site assistant");
    expect(readme).toContain("It ships OFF");
  });
});
