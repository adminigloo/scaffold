import { describe, expect, it } from "vitest";
import { decodeBingRedirectUrl } from "../index.js";

// "https://example.com/trail", base64url, no padding.
const ENCODED = "aHR0cHM6Ly9leGFtcGxlLmNvbS90cmFpbA";

describe("decodeBingRedirectUrl", () => {
  it("decodes the real URL out of a bing.com/ck/a redirect link", () => {
    expect(decodeBingRedirectUrl(`https://www.bing.com/ck/a?!&&p=abc&u=a1${ENCODED}&ntb=1`)).toBe("https://example.com/trail");
  });

  it("works on any bing.com subdomain", () => {
    expect(decodeBingRedirectUrl(`https://cn.bing.com/ck/a?u=a1${ENCODED}`)).toBe("https://example.com/trail");
  });

  it("is null for a link with no u=a1... parameter", () => {
    expect(decodeBingRedirectUrl("https://www.bing.com/ck/a?p=abc")).toBeNull();
  });

  it("is null for a link not on bing.com at all (a plain Google result href, nothing to decode)", () => {
    expect(decodeBingRedirectUrl(`https://example.com/trail`)).toBeNull();
    expect(decodeBingRedirectUrl(`https://notbing.com/ck/a?u=a1${ENCODED}`)).toBeNull();
  });

  it("is null for text that is not a URL at all", () => {
    expect(decodeBingRedirectUrl("not a url")).toBeNull();
  });

  it("is null when the decoded bytes are not a URL", () => {
    // base64url for the plain text "hello", not a URL.
    expect(decodeBingRedirectUrl("https://www.bing.com/ck/a?u=a1aGVsbG8")).toBeNull();
  });

  it("is null for a u parameter that isn't valid base64", () => {
    expect(decodeBingRedirectUrl("https://www.bing.com/ck/a?u=a1!!!not-base64!!!")).toBeNull();
  });
});
