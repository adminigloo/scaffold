import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GSC_ENV_VARS, GSC_PRIVATE_KEY, GSC_PROPERTY, GSC_SERVICE_ACCOUNT_EMAIL, missingEnv } from "./env.js";

describe("env.ts — import-free, safe for a client component", () => {
  it("has zero import statements in its own source", () => {
    // The whole point of this file (see its module comment): an earlier
    // app crashed an admin page by importing these names from a module
    // that also imported the database client. Parse this file's own
    // source so that failure mode can never come back unnoticed.
    const source = readFileSync(join(__dirname, "env.ts"), "utf8");
    expect(source).not.toMatch(/^\s*import\b/m);
  });

  it("names the three env vars, in order", () => {
    expect(GSC_ENV_VARS).toEqual([GSC_SERVICE_ACCOUNT_EMAIL, GSC_PRIVATE_KEY, GSC_PROPERTY]);
    expect(GSC_SERVICE_ACCOUNT_EMAIL).toBe("GSC_SERVICE_ACCOUNT_EMAIL");
    expect(GSC_PRIVATE_KEY).toBe("GSC_PRIVATE_KEY");
    expect(GSC_PROPERTY).toBe("GSC_PROPERTY");
  });
});

describe("missingEnv", () => {
  it("names every var missing from an explicit env object", () => {
    expect(missingEnv({})).toEqual([GSC_SERVICE_ACCOUNT_EMAIL, GSC_PRIVATE_KEY, GSC_PROPERTY]);
  });

  it("names only the ones that are unset or empty", () => {
    expect(
      missingEnv({
        GSC_SERVICE_ACCOUNT_EMAIL: "svc@project.iam.gserviceaccount.com",
        GSC_PRIVATE_KEY: "",
        GSC_PROPERTY: "sc-domain:example.com",
      }),
    ).toEqual([GSC_PRIVATE_KEY]);
  });

  it("returns an empty array when all three are set", () => {
    expect(
      missingEnv({
        GSC_SERVICE_ACCOUNT_EMAIL: "svc@project.iam.gserviceaccount.com",
        GSC_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----",
        GSC_PROPERTY: "sc-domain:example.com",
      }),
    ).toEqual([]);
  });

  it("falls back to process.env when no env object is given", () => {
    const prior = process.env.GSC_PROPERTY;
    try {
      delete process.env.GSC_SERVICE_ACCOUNT_EMAIL;
      delete process.env.GSC_PRIVATE_KEY;
      process.env.GSC_PROPERTY = "sc-domain:example.com";
      expect(missingEnv()).toEqual([GSC_SERVICE_ACCOUNT_EMAIL, GSC_PRIVATE_KEY]);
    } finally {
      if (prior === undefined) delete process.env.GSC_PROPERTY;
      else process.env.GSC_PROPERTY = prior;
    }
  });
});
