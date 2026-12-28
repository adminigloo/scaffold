import { describe, expect, it } from "vitest";
import { assertUnsubscribeSecret, oneClickUnsubscribeHeaders, readUnsubscribeToken, signUnsubscribeToken } from "./tokens.js";

const SECRET = "a".repeat(40);
const OTHER_SECRET = "b".repeat(40);

describe("sign/readUnsubscribeToken", () => {
  it("round-trips the address", () => {
    const token = signUnsubscribeToken(SECRET, "sam@example.com");
    expect(readUnsubscribeToken(SECRET, token)).toEqual({ email: "sam@example.com" });
  });

  it("rejects a token signed under another secret", () => {
    const token = signUnsubscribeToken(OTHER_SECRET, "sam@example.com");
    expect(readUnsubscribeToken(SECRET, token)).toBeNull();
  });

  it("rejects a tampered payload (another address spliced in)", () => {
    const token = signUnsubscribeToken(SECRET, "sam@example.com");
    const [, signature] = token.split(".");
    const forged = `${Buffer.from("evil@example.com").toString("base64url")}.${signature}`;
    expect(readUnsubscribeToken(SECRET, forged)).toBeNull();
  });

  it("rejects malformed input without throwing", () => {
    expect(readUnsubscribeToken(SECRET, "")).toBeNull();
    expect(readUnsubscribeToken(SECRET, "not-a-token")).toBeNull();
    expect(readUnsubscribeToken(SECRET, "a.b.c")).toBeNull();
    expect(readUnsubscribeToken(SECRET, null)).toBeNull();
    expect(readUnsubscribeToken(SECRET, 12345)).toBeNull();
    expect(readUnsubscribeToken(SECRET, "x".repeat(600))).toBeNull();
  });

  it("refuses to sign an address with a newline in it", () => {
    expect(() => signUnsubscribeToken(SECRET, "sam@example.com\nBcc: evil@example.com")).toThrow(RangeError);
  });
});

describe("assertUnsubscribeSecret", () => {
  it("accepts a long secret", () => {
    expect(() => assertUnsubscribeSecret(SECRET)).not.toThrow();
  });

  it("rejects a short or missing secret", () => {
    expect(() => assertUnsubscribeSecret("short")).toThrow();
    expect(() => assertUnsubscribeSecret(undefined)).toThrow();
  });
});

describe("oneClickUnsubscribeHeaders", () => {
  it("names the url in angle brackets plus the one-click pair", () => {
    expect(oneClickUnsubscribeHeaders("https://example.com/api/signups/v1/unsubscribe?t=abc")).toEqual({
      "List-Unsubscribe": "<https://example.com/api/signups/v1/unsubscribe?t=abc>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });
});
