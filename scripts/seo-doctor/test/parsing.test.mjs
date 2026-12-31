// @ts-check
import { describe, expect, it } from "vitest";
import { canonicalOf, h1Count, h1TextOf, imagesOf, jsonLdBlocks, metaContent, noindexIn, samePage, titleOf, typedNodes } from "../lib/html.mjs";
import { isAllowed, namesAgent, parseRobots } from "../lib/robots.mjs";
import { dnsNames, normalizedText, spread } from "../lib/site-checks.mjs";

describe("robots.txt as a crawler reads it", () => {
  it("lets the longest rule win, and Allow win a tie", () => {
    const robots = parseRobots("User-agent: *\nDisallow: /\nAllow: /$\nAllow: /services\nDisallow: /services/private\n");
    expect(isAllowed(robots, "Googlebot", "/")).toBe(true);
    expect(isAllowed(robots, "Googlebot", "/about")).toBe(false);
    expect(isAllowed(robots, "Googlebot", "/services/doors")).toBe(true);
    expect(isAllowed(robots, "Googlebot", "/services/private/x")).toBe(false);
    expect(isAllowed(parseRobots("User-agent: *\nDisallow: /\nAllow: /\n"), "Bingbot", "/")).toBe(true);
  });

  it("uses an agent's own group over *, and merges its groups", () => {
    const robots = parseRobots("User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nDisallow: /a\n\nUser-agent: googlebot\nDisallow: /b\n");
    expect(isAllowed(robots, "Googlebot", "/a")).toBe(false);
    expect(isAllowed(robots, "Googlebot", "/b")).toBe(false);
    expect(isAllowed(robots, "Bingbot", "/a")).toBe(true);
  });

  it("reads * and $ in rules, and ignores an empty Disallow and comments", () => {
    const robots = parseRobots("# hi\nUser-agent: *\nDisallow:\nDisallow: /t/*/quote$ # token pages\n");
    expect(isAllowed(robots, "Googlebot", "/t/acme/quote")).toBe(false);
    expect(isAllowed(robots, "Googlebot", "/t/acme/quote/x")).toBe(true);
    expect(isAllowed(robots, "Googlebot", "/")).toBe(true);
  });

  it("reads several agents in one group, and the Sitemap lines", () => {
    const robots = parseRobots("User-agent: GPTBot\nUser-agent: ClaudeBot\nAllow: /\nSitemap: https://www.example.com/sitemap.xml\n");
    expect(namesAgent(robots, "ClaudeBot")).toBe(true);
    expect(namesAgent(robots, "PerplexityBot")).toBe(false);
    expect(robots.sitemaps).toEqual(["https://www.example.com/sitemap.xml"]);
  });

  it("allows everything when no group applies", () => {
    expect(isAllowed(parseRobots("User-agent: GPTBot\nDisallow: /\n"), "Googlebot", "/")).toBe(true);
  });
});

describe("reading served HTML", () => {
  it("reads the page's title, not an SVG's, with entities decoded", () => {
    expect(titleOf("<svg><title>icon</title></svg><head><title>Doors &amp; Mirrors</title></head>")).toBe("Doors & Mirrors");
    expect(titleOf("<p>none</p>")).toBeNull();
  });

  it("counts h1s outside scripts only", () => {
    expect(h1Count('<h1>One</h1><script>var x = "<h1>two</h1>";</script><!-- <h1>three</h1> -->')).toBe(1);
  });

  it("reads the first h1's text, tags stripped, outside scripts only", () => {
    expect(h1TextOf('<h1>Frameless <b>Shower</b> Doors</h1><h1>Second</h1><script>var x = "<h1>not this</h1>";</script>')).toBe("Frameless Shower Doors");
    expect(h1TextOf("<p>none</p>")).toBeNull();
    expect(h1TextOf("<h1></h1>")).toBeNull();
  });

  it("tells a missing alt from an empty one", () => {
    expect(imagesOf('<img src="a"><img src="b" alt=""><img alt="c" src="c"><img src="d" alt>').map((image) => image.alt)).toEqual([null, "", "c", ""]);
  });

  it("reads meta by name or property, and the canonical", () => {
    const html = '<meta property="og:title" content="X"><meta name="Description" content="Y"><link href="/a" rel="canonical">';
    expect(metaContent(html, "og:title")).toBe("X");
    expect(metaContent(html, "description")).toBe("Y");
    expect(canonicalOf(html)).toBe("/a");
  });

  it("parses JSON-LD blocks, keeps an error for a broken one, and walks @graph", () => {
    const blocks = jsonLdBlocks('<script type="application/ld+json">{"@graph":[{"@type":"A","x":{"@type":"B"}}]}</script><script type="application/ld+json">{oops</script><script>{}</script>');
    expect(blocks).toHaveLength(2);
    expect(blocks[1]?.error).toBeTruthy();
    expect(typedNodes(blocks[0]?.value).map((node) => node["@type"])).toEqual(["A", "B"]);
  });

  it("reads noindex in every form a header or tag uses", () => {
    expect(noindexIn("noindex")).toBe(true);
    expect(noindexIn("NOINDEX, nofollow")).toBe(true);
    expect(noindexIn("googlebot: noindex")).toBe(true);
    expect(noindexIn("none")).toBe(true);
    expect(noindexIn("index, follow, max-snippet:-1")).toBe(false);
  });

  it("treats a trailing slash as the same page, and another host as not", () => {
    expect(samePage("https://www.x.com/a/", "https://www.x.com/a")).toBe(true);
    expect(samePage("https://x.com/a", "https://www.x.com/a")).toBe(false);
  });
});

describe("small helpers", () => {
  it("looks up the bare domain first, never more than three names", () => {
    expect(dnsNames("www.example.com")).toEqual(["example.com"]);
    expect(dnsNames("shop.example.co.uk")).toEqual(["shop.example.co.uk", "example.co.uk", "co.uk"]);
  });

  it("spreads a sample across a list", () => {
    expect(spread([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3)).toEqual([1, 4, 7]);
    expect(spread([1, 2], 5)).toEqual([1, 2]);
  });

  it("normalizes whitespace and case for a near-identical comparison (3.15)", () => {
    expect(normalizedText("Shower   Doors\n in Provo")).toBe("shower doors in provo");
    expect(normalizedText("SHOWER DOORS IN PROVO")).toBe("shower doors in provo");
  });
});
