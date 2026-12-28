import { describe, expect, it } from "vitest";
import { GSC_ENV_VARS } from "./env.js";
import { getGscConfig, normalizePrivateKey, resolveGscConfig } from "./config.js";

describe("resolveGscConfig", () => {
  const full = {
    email: "svc@project.iam.gserviceaccount.com",
    privateKey: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
    property: "sc-domain:example.com",
  };

  it("is configured when all three values are present", () => {
    const config = resolveGscConfig(full);
    expect(config.configured).toBe(true);
    if (config.configured) {
      expect(config.email).toBe(full.email);
      expect(config.property).toBe(full.property);
    }
  });

  it("names every missing env var when nothing is set", () => {
    const config = resolveGscConfig({});
    expect(config.configured).toBe(false);
    if (!config.configured) expect(config.missing).toEqual([...GSC_ENV_VARS]);
  });

  it("names only the missing var when partially configured", () => {
    const config = resolveGscConfig({ ...full, privateKey: undefined });
    expect(config.configured).toBe(false);
    if (!config.configured) expect(config.missing).toEqual(["GSC_PRIVATE_KEY"]);
  });

  it("normalizes escaped newlines in the private key (a host env paste)", () => {
    const config = resolveGscConfig({
      ...full,
      privateKey: "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----",
    });
    expect(config.configured).toBe(true);
    if (config.configured) expect(config.privateKey).toContain("\nabc\n");
  });
});

describe("normalizePrivateKey", () => {
  it("replaces literal backslash-n with real newlines", () => {
    expect(normalizePrivateKey("a\\nb\\nc")).toBe("a\nb\nc");
  });

  it("leaves real newlines untouched", () => {
    expect(normalizePrivateKey("a\nb")).toBe("a\nb");
  });
});

describe("getGscConfig", () => {
  it("is not configured when the env object has none of the three vars", () => {
    expect(getGscConfig({}).configured).toBe(false);
  });

  it("is configured once all three are set, and trims whitespace off email/property", () => {
    const config = getGscConfig({
      GSC_SERVICE_ACCOUNT_EMAIL: "  svc@project.iam.gserviceaccount.com  ",
      GSC_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
      GSC_PROPERTY: "  sc-domain:example.com  ",
    });
    expect(config.configured).toBe(true);
    if (config.configured) {
      expect(config.email).toBe("svc@project.iam.gserviceaccount.com");
      expect(config.property).toBe("sc-domain:example.com");
    }
  });

  it("defaults to process.env when no env object is given", () => {
    const prior = {
      email: process.env.GSC_SERVICE_ACCOUNT_EMAIL,
      key: process.env.GSC_PRIVATE_KEY,
      property: process.env.GSC_PROPERTY,
    };
    try {
      process.env.GSC_SERVICE_ACCOUNT_EMAIL = "svc@project.iam.gserviceaccount.com";
      process.env.GSC_PRIVATE_KEY = "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----";
      process.env.GSC_PROPERTY = "sc-domain:example.com";
      expect(getGscConfig().configured).toBe(true);
    } finally {
      for (const [k, v] of [
        ["GSC_SERVICE_ACCOUNT_EMAIL", prior.email],
        ["GSC_PRIVATE_KEY", prior.key],
        ["GSC_PROPERTY", prior.property],
      ] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
