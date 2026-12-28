import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWERS } from "../answers.js";
import { planEmit } from "../emit.js";
import { TEMPLATE_DIR } from "./configurations.js";

/**
 * A generated project's UNIT tests run on a laptop exactly as in CI: no
 * .env.local, so no keys and no network. Loading the developer's .env.local
 * for them once handed the isolation proof real Stripe test keys (Igloo Back
 * Office), and its Connect route called Stripe for real. Only the integration
 * project, which needs DATABASE_URL, loads it.
 */
describe("the unit tests never read .env.local", () => {
  it("the unit project reads only .env.local's plain settings; the integration project reads all of it", async () => {
    const config = await readFile(join(TEMPLATE_DIR, "vitest.config.ts"), "utf8");
    const unit = config.slice(config.indexOf('name: "unit"') - 200, config.indexOf('name: "unit"'));
    const integration = config.slice(config.indexOf('name: "integration"') - 200, config.indexOf('name: "integration"'));
    expect(config).not.toMatch(/const shared = \{[^}]*setupFiles/s);
    expect(unit).toContain("...loadsLocalSettings");
    expect(unit).not.toContain("...loadsLocalEnv");
    expect(integration).toContain("...loadsLocalEnv");
  });
});

describe("the unit setup keeps keys out", () => {
  it("copies plain settings and drops every key, token, secret and database address", async () => {
    const { mkdtemp, writeFile, mkdir, cp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { pathToFileURL } = await import("node:url");
    const dir = await mkdtemp(join(tmpdir(), "unit-setup-"));
    const names = ["NEXT_PUBLIC_APP_URL", "DATABASE_URL", "STRIPE_SECRET_KEY", "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "STRIPE_CONNECT_WEBHOOK_SECRET", "CLERK_SECRET_KEY", "ANTHROPIC_API_KEY", "BLOB_READ_WRITE_TOKEN", "BILLING_TRIAL_DAYS"];
    const before = Object.fromEntries(names.map((n) => [n, process.env[n]]));
    try {
      await mkdir(join(dir, "src", "test"), { recursive: true });
      await cp(join(TEMPLATE_DIR, "src", "test", "setup-unit.ts"), join(dir, "src", "test", "setup-unit.ts"));
      await writeFile(
        join(dir, ".env.local"),
        [
          "NEXT_PUBLIC_APP_URL=http://localhost:3440",
          "DATABASE_URL=postgres://x",
          "STRIPE_SECRET_KEY=sk_test_x",
          "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_x",
          "STRIPE_CONNECT_WEBHOOK_SECRET=whsec_x",
          "CLERK_SECRET_KEY=sk_test_y",
          "ANTHROPIC_API_KEY=sk-ant-x",
          "BLOB_READ_WRITE_TOKEN=t",
          "BILLING_TRIAL_DAYS=7",
        ].join("\n"),
      );
      for (const n of names) delete process.env[n];
      await import(pathToFileURL(join(dir, "src", "test", "setup-unit.ts")).href);
      expect(process.env.NEXT_PUBLIC_APP_URL).toBe("http://localhost:3440");
      expect(process.env.BILLING_TRIAL_DAYS).toBe("7");
      for (const n of names.slice(1, 8)) expect(process.env[n], n).toBeUndefined();
    } finally {
      for (const n of names) {
        if (before[n] === undefined) delete process.env[n];
        else process.env[n] = before[n];
      }
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * CI has no .env.local, so before 2026-11-23 the unit project had no
 * NEXT_PUBLIC_APP_URL at all: the invitation route built no link and five
 * unit tests failed on the runner while passing on a laptop. The setup now
 * ends by giving it the local default, after .env.local had its say.
 */
describe("the unit setup gives the app a URL when nothing else does", () => {
  const LAST_LINE = 'process.env.NEXT_PUBLIC_APP_URL ??= "http://localhost:3000";';

  it("ends the generated src/test/setup-unit.ts with the localhost default", async () => {
    const plan = await planEmit(TEMPLATE_DIR, "/out", { ...DEFAULT_ANSWERS, projectName: "igloo-back-office" });
    const setup = plan.files.get(join("src", "test", "setup-unit.ts"));
    expect(setup, "src/test/setup-unit.ts is emitted").toBeDefined();
    expect(setup!.trimEnd().split("\n").at(-1)).toBe(LAST_LINE);
    expect(setup!.indexOf("loadLocalSettings();\n")).toBeLessThan(setup!.indexOf(LAST_LINE));
  });

  it("sets it with no .env.local (as in CI), and leaves a value already set alone", async () => {
    const { mkdtemp, mkdir, cp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { pathToFileURL } = await import("node:url");
    const before = process.env.NEXT_PUBLIC_APP_URL;
    const dirs: string[] = [];
    try {
      for (const [preset, expected] of [
        [undefined, "http://localhost:3000"],
        ["https://staging.example.com", "https://staging.example.com"],
      ] as const) {
        const dir = await mkdtemp(join(tmpdir(), "unit-setup-ci-"));
        dirs.push(dir);
        await mkdir(join(dir, "src", "test"), { recursive: true });
        await cp(join(TEMPLATE_DIR, "src", "test", "setup-unit.ts"), join(dir, "src", "test", "setup-unit.ts"));
        if (preset === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
        else process.env.NEXT_PUBLIC_APP_URL = preset;
        await import(pathToFileURL(join(dir, "src", "test", "setup-unit.ts")).href);
        expect(process.env.NEXT_PUBLIC_APP_URL).toBe(expected);
      }
    } finally {
      if (before === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = before;
      for (const dir of dirs) await rm(dir, { recursive: true, force: true });
    }
  });
});
