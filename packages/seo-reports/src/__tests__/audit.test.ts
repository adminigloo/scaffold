import { describe, expect, it } from "vitest";
import { AI_CRAWLERS, auditPage, queryCopyOf, robotsBlocks, runSeoReport } from "../index.js";
import { fakeNetwork } from "./fake-network.js";

const GOOD_PAGE = `<!doctype html><html><head>
<title>Feedback that fixes itself — adminigloo</title>
<meta name="description" content="Customer feedback with screenshots, click trails and browser errors attached, triaged on a board your team already understands.">
<link rel="canonical" href="https://example.com/">
<meta property="og:title" content="adminigloo">
<meta property="og:image" content="https://example.com/og.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"adminigloo"}</script>
</head><body>
<h1>Admin features your app is missing</h1>
<h2>The feedback loop</h2><h2>Three ways to buy</h2>
<img src="/board.png" alt="The triage board">
</body></html>`;

const BAD_PAGE = `<html><head><meta name="robots" content="noindex"></head><body>
<h1>One</h1><h1>Two</h1>
<img src="/naked.png">
<script type="application/ld+json">{not json</script>
</body></html>`;

function statusOf(page: ReturnType<typeof auditPage>, id: string) {
  return page.checks.find((c) => c.id === id)?.status;
}

describe("auditPage", () => {
  it("passes a well-formed page on every check", () => {
    const page = auditPage("/", GOOD_PAGE);
    for (const c of page.checks) {
      expect(c.status, `${c.id}: ${c.detail}`).toBe("pass");
    }
  });

  it("names each defect on a hostile page, and never false-passes", () => {
    const page = auditPage("/bad", BAD_PAGE);
    expect(statusOf(page, "page.title")).toBe("fail");
    expect(statusOf(page, "page.description")).toBe("fail");
    expect(statusOf(page, "page.h1")).toBe("warn");
    // 0.2: a page asking to be left out of search FAILS (0.1 only warned).
    expect(statusOf(page, "page.noindex")).toBe("fail");
    expect(statusOf(page, "page.img-alt")).toBe("warn");
    // Present-but-broken JSON-LD is a warn, not a pass — the block exists,
    // the machine-readability it promises does not.
    expect(statusOf(page, "page.structured-data")).toBe("warn");
  });

  it("treats an image-free page as passing alt coverage", () => {
    const page = auditPage("/text", "<html><head><title>A perfectly reasonable title</title></head><body><h1>x</h1></body></html>");
    expect(statusOf(page, "page.img-alt")).toBe("pass");
  });

  // A page's hero photo behind the headline and a band along the bottom,
  // marked as decoration the way the reference site marks them: empty alt, inside an
  // element hidden from screen readers (0.4.1).
  const DECORATED = (content: string) =>
    `<html><head><title>A perfectly reasonable title</title></head><body>
<div class="scene" aria-hidden="true"><picture><source srcset="/hero.avif"><img src="/hero.webp" alt=""></picture></div>
<h1>x</h1>${content}
<picture class="band" aria-hidden="true"><img src="/band.webp" alt="" loading="lazy"></picture>
</body></html>`;
  const imgAlt = (page: ReturnType<typeof auditPage>) => page.checks.find((c) => c.id === "page.img-alt")!;

  it("leaves pictures marked as decoration out of the description count", () => {
    const none = auditPage("/plain", DECORATED(""));
    expect(imgAlt(none).status).toBe("pass");
    expect(imgAlt(none).detail).toBe("No pictures that need a description: all 2 are marked as decoration.");

    const one = auditPage("/one", DECORATED('<img src="/shot.png" alt="The quote screen">'));
    expect(imgAlt(one).status).toBe("pass");
    expect(imgAlt(one).detail).toBe("1 of 1 picture has an image description; 2 more are marked as decoration.");
  });

  it("still counts a picture with an empty description that screen readers can reach", () => {
    const page = auditPage("/forgot", DECORATED('<img src="/team.jpg" alt=""><img src="/van.jpg" alt="">'));
    expect(imgAlt(page).status).toBe("warn");
    expect(imgAlt(page).detail).toBe("Only 0 of 2 pictures have image descriptions; 2 more are marked as decoration.");
  });

  it("takes aria-hidden or role=presentation on the picture itself, but never a missing alt", () => {
    expect(imgAlt(auditPage("/a", '<img src="/a.png" alt="" aria-hidden="true">')).status).toBe("pass");
    expect(imgAlt(auditPage("/b", '<img src="/b.png" alt="" role="presentation">')).status).toBe("pass");
    // No alt at all is undescribed, hidden or not.
    expect(imgAlt(auditPage("/c", '<div aria-hidden="true"><img src="/c.png"></div>')).status).toBe("warn");
  });

  it("ends a hidden element at its own closing tag, nesting included", () => {
    // The hidden <div> holds a <div> of its own; the picture after both is outside.
    const page = auditPage("/nest", '<div aria-hidden="true"><div><span></span></div><img src="/in.png" alt=""></div><img src="/out.png" alt="">');
    expect(imgAlt(page).detail).toBe("Only 0 of 1 picture has an image description; 1 more is marked as decoration.");
    // aria-hidden="false" hides nothing.
    expect(imgAlt(auditPage("/f", '<div aria-hidden="false"><img src="/f.png" alt=""></div>')).status).toBe("warn");
  });

  // Each of these once read a real, reachable picture as decoration (review
  // of 0.4.1 before release). The check must fail toward "warn".
  it("never lets broken or look-alike markup hide a real picture", () => {
    const reachable = (body: string) => imgAlt(auditPage("/x", body));
    // A hidden wrapper that never closes hides nothing, not the rest of the page.
    expect(reachable('<div aria-hidden="true"><img src="/deco.png" alt=""><p>copy</p><img src="/team.jpg" alt=""><img src="/van.jpg" alt="The van">').detail).toBe(
      "Only 1 of 3 pictures have image descriptions.",
    );
    // Sample markup in a comment, a script or a style is not an element.
    expect(reachable('<!-- old: <div aria-hidden="true"> --><img src="/real.png" alt="">').status).toBe("warn");
    expect(reachable(`<script>var s = '<div aria-hidden="true">';</script><img src="/real.png" alt="">`).status).toBe("warn");
    expect(reachable(`<style>.x::before{content:'<div aria-hidden="true">'}</style><img src="/real.png" alt="">`).status).toBe("warn");
    // "aria-hidden=true" inside another attribute's value is that value's text.
    expect(reachable('<div data-note="set aria-hidden=true for overlays"><img src="/real.png" alt=""></div>').status).toBe("warn");
    // <a-icon> is not a nested <a>: the hidden <a> ends at its own </a>.
    expect(reachable('<a aria-hidden="true"><a-icon></a-icon></a><img src="/real.png" alt=""><a href="/x">next</a>').status).toBe("warn");
    // Pictures inside a comment aren't pictures on the page.
    expect(reachable('<!-- <img src="/old.png"> --><img src="/new.png" alt="The new sign">').detail).toBe("1 of 1 picture has an image description.");
  });

  it("reads a 2 MB page full of hidden icons and pictures in linear time", () => {
    const pair = '<span aria-hidden="true"><svg><path d="M0 0"/></svg></span><img src="/p.png" alt="">';
    const page = pair.repeat(Math.floor((2 * 1024 * 1024) / pair.length));
    const started = performance.now();
    const check = imgAlt(auditPage("/big", page));
    expect(check.status).toBe("warn");
    // The quadratic first draft took ~7 s here; linear is well under one.
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe("queryCopyOf", () => {
  it("names the main address of a page that is that page with a query", () => {
    expect(queryCopyOf("https://example.com/estimate", "https://example.com/estimate?trade=glass")).toBe("/estimate");
    expect(queryCopyOf("/estimate/", "https://example.com/estimate?trade=glass")).toBe("/estimate");
  });

  it("is null for a different page, a different host, a query on the main address, or no query at all", () => {
    expect(queryCopyOf("https://example.com/", "https://example.com/prices?x=1")).toBeNull();
    expect(queryCopyOf("https://other.example/estimate", "https://example.com/estimate?trade=glass")).toBeNull();
    expect(queryCopyOf("https://example.com/estimate?trade=glass", "https://example.com/estimate?trade=stairs")).toBeNull();
    expect(queryCopyOf("https://example.com/estimate", "https://example.com/estimate")).toBeNull();
    expect(queryCopyOf("http://[bad", "https://example.com/estimate?x=1")).toBeNull();
  });

  it("passes the main-address check for such a page, and still warns for a page naming another page", () => {
    const glass = auditPage("/estimate?trade=glass", '<link rel="canonical" href="https://example.com/estimate">', { url: "https://example.com/estimate?trade=glass" });
    expect(glass.checks.find((c) => c.id === "page.canonical")?.status).toBe("pass");
    expect(glass.checks.find((c) => c.id === "page.canonical")?.detail).toContain("search engines show /estimate instead");
    const prices = auditPage("/prices", '<link rel="canonical" href="https://example.com/">', { url: "https://example.com/prices" });
    expect(prices.checks.find((c) => c.id === "page.canonical")?.status).toBe("warn");
  });
});

describe("robotsBlocks", () => {
  it("reads a full disallow under a matching agent", () => {
    const txt = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow:";
    expect(robotsBlocks(txt, "GPTBot")).toBe(true);
    expect(robotsBlocks(txt, "ClaudeBot")).toBe(false);
  });

  it("reads a wildcard disallow as blocking everyone", () => {
    const txt = "User-agent: *\nDisallow: /";
    for (const agent of AI_CRAWLERS) expect(robotsBlocks(txt, agent)).toBe(true);
  });

  it("path-scoped disallows do not count as blocked", () => {
    expect(robotsBlocks("User-agent: *\nDisallow: /admin", "GPTBot")).toBe(false);
  });
});

describe("runSeoReport", () => {
  /** A whole site served from a map — the crawl with the network removed (0.2: through the safe fetcher). */
  function site(routes: Record<string, string>) {
    const pages: Record<string, { body: string; headers?: Record<string, string> }> = {};
    for (const [path, body] of Object.entries(routes)) {
      pages[`https://example.com${path}`] = { body, ...(path.endsWith(".txt") || path.endsWith(".xml") ? { headers: { "content-type": "text/plain" } } : {}) };
    }
    const net = fakeNetwork(pages);
    return { resolve: net.resolve, transport: net.transport };
  }

  const ROUTES = {
    "/robots.txt": "User-agent: *\nDisallow:",
    "/llms.txt": "# adminigloo\n- /: the offer",
    "/sitemap.xml": `<urlset><url><loc>https://example.com/</loc></url><url><loc>https://example.com/bad</loc></url><url><loc>https://elsewhere.com/x</loc></url></urlset>`,
    "/": GOOD_PAGE,
    "/bad": BAD_PAGE,
  };

  it("crawls the sitemap, same-origin only, and scores both halves", async () => {
    const report = await runSeoReport({
      baseUrl: "https://example.com",
      ...site(ROUTES),
    });
    // The foreign origin in the sitemap must not be crawled.
    expect(report.pages.map((p) => p.path)).toEqual(["/", "/bad"]);
    expect(report.pageCount).toBe(2);
    // A perfect page plus a hostile one: both scores strictly between the poles.
    expect(report.seoScore).toBeGreaterThan(0);
    expect(report.seoScore).toBeLessThan(100);
    expect(report.aeoScore).toBeGreaterThan(0);
    expect(report.aeoScore).toBeLessThan(100);
    expect(report.score).toBe(Math.round((report.seoScore + report.aeoScore) / 2));
    // Site-level truths.
    const ids = report.siteChecks.map((c) => `${c.id}:${c.status}`);
    expect(ids).toContain("site.robots:pass");
    expect(ids).toContain("site.llms-txt:pass");
    expect(ids).toContain("site.sitemap:pass");
    expect(ids).toContain("site.ai-crawlers:pass");
  });

  it("fails llms.txt when absent and records a sitemap-listed page that 404s", async () => {
    const { "/llms.txt": _omitted, "/bad": _gone, ...rest } = ROUTES;
    const report = await runSeoReport({
      baseUrl: "https://example.com",
      ...site(rest),
    });
    expect(report.siteChecks.find((c) => c.id === "site.llms-txt")?.status).toBe("fail");
    const bad = report.pages.find((p) => p.path === "/bad");
    expect(bad?.checks[0]?.id).toBe("page.fetch");
    expect(bad?.checks[0]?.status).toBe("fail");
  });

  it("caps the crawl and says so instead of silently sampling", async () => {
    const locs = Array.from({ length: 5 }, (_, i) => `<url><loc>https://example.com/p${i}</loc></url>`);
    const routes: Record<string, string> = {
      ...ROUTES,
      "/sitemap.xml": `<urlset>${locs.join("")}</urlset>`,
    };
    for (let i = 0; i < 5; i++) routes[`/p${i}`] = GOOD_PAGE;
    const report = await runSeoReport({
      baseUrl: "https://example.com",
      ...site(routes),
      maxPages: 2,
    });
    expect(report.pageCount).toBe(2);
    expect(report.stopped).toBe("pages");
    expect(report.siteChecks.find((c) => c.id === "site.crawl-cap")?.status).toBe("warn");
  });
});
