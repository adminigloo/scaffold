import { describe, expect, it } from "vitest";
import { createQrShortLink, isSameSitePath } from "../qr.js";

/**
 * The printed-QR short link: a slug that passes the strict pattern resolves
 * to a tagged, same-site target; anything hostile — a slug or a path
 * `resolve` hands back — gets the safe fallback instead. Never redirects
 * off-site, whatever is thrown at it.
 */

describe("isSameSitePath", () => {
  it("accepts an ordinary site path, with or without a query or hash", () => {
    expect(isSameSitePath("/")).toBe(true);
    expect(isSameSitePath("/products/delicate-arch")).toBe(true);
    expect(isSameSitePath("/go?utm_source=qr")).toBe(true);
    expect(isSameSitePath("/page#section")).toBe(true);
  });

  it("refuses anything that isn't a plain path on this site", () => {
    expect(isSameSitePath("")).toBe(false);
    expect(isSameSitePath("relative")).toBe(false);
    expect(isSameSitePath("//evil.com")).toBe(false);
    expect(isSameSitePath("//evil.com/x")).toBe(false);
    expect(isSameSitePath("https://evil.com")).toBe(false);
    expect(isSameSitePath("/\\evil.com")).toBe(false);
    expect(isSameSitePath("/a\\..\\b")).toBe(false);
    expect(isSameSitePath("/../secret")).toBe(false);
    expect(isSameSitePath("/a/../../etc/passwd")).toBe(false);
    expect(isSameSitePath("/a/..?x=1")).toBe(false);
  });

  it("refuses a path with a control character, which the URL parser deletes before it reads the address", () => {
    // Each of these resolves to https://evil.com/ against this site's URL.
    for (const path of ["/\t/evil.com", "/\n/evil.com", "/\r/evil.com", "/\r\n/evil.com", "/\t\t/evil.com"]) {
      expect(new URL(path, "https://good.example/q/abc").origin).toBe("https://evil.com");
      expect(isSameSitePath(path), JSON.stringify(path)).toBe(false);
    }
    // Any other control character, or DEL, has no place in a path either.
    for (const path of ["/a\u0000b", "/a\u001fb", "/a\u007fb", "/trails/x\t"]) {
      expect(isSameSitePath(path), JSON.stringify(path)).toBe(false);
    }
  });

  it("only ever accepts a path that resolves to this site's own origin", () => {
    const base = "https://good.example/q/abc";
    for (const path of ["/", "/products/delicate-arch", "/go?utm_source=qr", "/page#section", "/%2F/evil.com"]) {
      expect(isSameSitePath(path), path).toBe(true);
      expect(new URL(path, base).origin, path).toBe("https://good.example");
    }
  });
});

describe("createQrShortLink", () => {
  const qrShortLinkTarget = createQrShortLink({
    resolve: (slug) => (slug === "delicate-arch" || slug === "angels-landing" ? `/trails/${slug}` : null),
    fallbackPath: "/go",
  });

  it("resolves a valid slug to a tagged, same-site target", () => {
    const target = qrShortLinkTarget("delicate-arch");
    const [path, query] = target.split("?");
    expect(path).toBe("/trails/delicate-arch");
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
      utm_source: "qr",
      utm_medium: "physical",
      utm_content: "delicate-arch",
    });
  });

  it("lower-cases the slug before matching and tagging", () => {
    expect(qrShortLinkTarget("Delicate-Arch")).toBe(qrShortLinkTarget("delicate-arch"));
  });

  it("falls back, with no utm_content, when the slug doesn't resolve to anything", () => {
    expect(qrShortLinkTarget("not-a-real-trail")).toBe("/go?utm_source=qr&utm_medium=physical");
  });

  it("falls back on hostile slugs instead of ever redirecting off this site", () => {
    const hostile = [
      "../../etc/passwd", // path traversal
      "..%2F..%2Fetc%2Fpasswd", // encoded slashes, literal percent signs
      "%2e%2e%2f", // fully encoded traversal
      "//evil.com", // protocol-relative
      "https://evil.com/delicate-arch", // absolute URL as a "slug"
      "a\\b", // backslash
      "..\\..\\windows", // backslash traversal
      "a/b", // a literal slash inside the slug
      "a".repeat(5000), // overlong
      "DELICATE_ARCH", // underscore isn't in the pattern
      "",
      " ",
    ];
    for (const slug of hostile) {
      const target = qrShortLinkTarget(slug);
      expect(isSameSitePath(target.split("?")[0]!)).toBe(true);
      expect(target.startsWith("/go?")).toBe(true);
      expect(target).not.toContain("utm_content");
    }
  });

  it("falls back when resolve() itself returns something off-site (defense in depth, even for a slug that passed the pattern)", () => {
    const unsafe = createQrShortLink({
      resolve: () => "https://evil.com/phish",
      fallbackPath: "/go",
    });
    expect(unsafe("delicate-arch")).toBe("/go?utm_source=qr&utm_medium=physical");

    const protocolRelative = createQrShortLink({
      resolve: () => "//evil.com/phish",
      fallbackPath: "/go",
    });
    expect(protocolRelative("delicate-arch")).toBe("/go?utm_source=qr&utm_medium=physical");

    // A path with a tab, line feed or carriage return in it: a value read from
    // a database, a CMS field or a spreadsheet can carry one unseen, and the
    // route's `new URL(target, request.url)` would delete it and land off-site.
    for (const sneaky of ["/\t/evil.com", "/\n/evil.com", "/\r/evil.com"]) {
      const careless = createQrShortLink({ resolve: () => sneaky, fallbackPath: "/go" });
      const target = careless("delicate-arch");
      expect(target, JSON.stringify(sneaky)).toBe("/go?utm_source=qr&utm_medium=physical");
      expect(new URL(target, "https://good.example/q/delicate-arch").origin).toBe("https://good.example");
    }
  });

  it("refuses to be built with a fallbackPath carrying a control character", () => {
    expect(() => createQrShortLink({ resolve: () => null, fallbackPath: "/\t/evil.com" })).toThrow();
  });

  it("keeps a query string resolve() already put on the target, alongside the qr tags", () => {
    const withQuery = createQrShortLink({ resolve: (slug) => `/products/widget?variant=${slug}` });
    const [path, query] = withQuery("blue").split("?");
    expect(path).toBe("/products/widget");
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
      variant: "blue",
      utm_source: "qr",
      utm_medium: "physical",
      utm_content: "blue",
    });
  });

  it("respects a custom slug pattern and max length instead of the default", () => {
    const custom = createQrShortLink({
      resolve: (slug) => `/items/${slug}`,
      slugPattern: /^[a-z0-9]{4,8}$/, // no hyphens allowed, 4-8 characters
      fallbackPath: "/",
    });
    expect(custom("abc123").split("?")[0]).toBe("/items/abc123"); // fits the custom pattern
    expect(custom("delicate-arch").split("?")[0]).toBe("/"); // a hyphen: refused by THIS pattern, though the default would allow it
    expect(custom("toolongforthispattern").split("?")[0]).toBe("/"); // over 8 characters

    const shortMax = createQrShortLink({ resolve: (slug) => `/items/${slug}`, slugMax: 6, fallbackPath: "/" });
    expect(shortMax("short").split("?")[0]).toBe("/items/short");
    expect(shortMax("toolong").split("?")[0]).toBe("/"); // 7 characters, over slugMax: 6
  });

  it("defaults the fallback to the site root", () => {
    const basic = createQrShortLink({ resolve: () => null });
    expect(basic("anything")).toBe("/?utm_source=qr&utm_medium=physical");
  });

  it("refuses to be built with a fallbackPath that isn't itself a same-site path", () => {
    expect(() => createQrShortLink({ resolve: () => null, fallbackPath: "https://evil.com" })).toThrow();
    expect(() => createQrShortLink({ resolve: () => null, fallbackPath: "//evil.com" })).toThrow();
  });
});
