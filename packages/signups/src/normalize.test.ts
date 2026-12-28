import { describe, expect, it } from "vitest";
import { emailDomain, normalizeEmail } from "./normalize.js";

describe("normalizeEmail", () => {
  it("trims and lower-cases", () => {
    expect(normalizeEmail("  Sam@Example.COM  ")).toBe("sam@example.com");
  });
});

describe("emailDomain", () => {
  it("returns the domain only, never the local part", () => {
    expect(emailDomain("sam@example.com")).toBe("example.com");
  });

  it("lower-cases the domain", () => {
    expect(emailDomain("sam@Example.COM")).toBe("example.com");
  });

  it("is null for anything with no usable @", () => {
    expect(emailDomain("not-an-email")).toBeNull();
    expect(emailDomain("@example.com")).toBeNull();
    expect(emailDomain("sam@")).toBeNull();
  });
});
