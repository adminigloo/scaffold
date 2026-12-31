// @ts-check
import { afterEach, describe, expect, it } from "vitest";
import { runDoctor } from "../lib/doctor.mjs";
import { isDailyOrMore, withoutComments } from "../lib/project-checks.mjs";
import { find, healthyProject, makeProject, nonKitProject, NOW, removeProjects } from "./fixtures.mjs";

afterEach(removeProjects);

/**
 * Run the doctor on a project folder only.
 * @param {Record<string, string | null>} changes  replaced files; null removes one
 */
async function check(changes = {}) {
  const root = makeProject({ ...healthyProject(), ...changes });
  return runDoctor({ project: root, now: () => NOW });
}

/**
 * Run the doctor on a project that uses no `@adminigloo/*` package at all.
 * @param {Record<string, string | null>} changes  replaced files; null removes one
 */
async function checkNonKit(changes = {}) {
  const root = makeProject({ ...nonKitProject(), ...changes });
  return runDoctor({ project: root, now: () => NOW });
}

describe("a healthy project", () => {
  it("has no FAIL, and every automated project step passes", async () => {
    const report = await check();
    expect(report.results.filter((result) => result.status === "FAIL")).toEqual([]);
    for (const step of ["0.3", "1.1", "1.5", "2.1", "2.3", "2.5", "2.6", "2.7", "2.8", "2.9", "3.2", "3.4", "3.5", "4.6", "5.4", "7.5"]) {
      expect(report.results.some((result) => result.step === step && result.status === "PASS"), step).toBe(true);
    }
    expect(report.requests).toBe(0);
  });

  it("lists the steps no machine can check as MANUAL, owner-only ones marked", async () => {
    const report = await check();
    expect(find(report, "6.3").status).toBe("MANUAL");
    expect(find(report, "6.3").who).toBe("business-owner");
    expect(find(report, "1.2").who).toBe("owner");
    expect(find(report, "5.1").who).toBeUndefined();
  });

  it("says a kit mode ran, naming the installed @adminigloo packages", async () => {
    const report = await check();
    expect(report.projectMode?.usesKit).toBe(true);
    expect(report.projectMode?.detail).toContain("@adminigloo/seo");
  });
});

describe("a project that does not use the kit (like two earlier apps)", () => {
  it("says a non-kit mode ran, and why", async () => {
    const report = await checkNonKit();
    expect(report.projectMode?.usesKit).toBe(false);
    expect(report.projectMode?.detail).toContain("no @adminigloo package in package.json");
  });

  it("finds each kit-only step's own equivalent, with no FAIL among them", async () => {
    // Phase 10 (ready to market) is its own, separate gate with its own
    // FAILs (no ad tags wired, say) that have nothing to do with the kit:
    // only the kit-function-noise steps are asserted clean here.
    const report = await checkNonKit();
    const kitOnlySteps = ["1.1", "2.1", "2.3", "2.5", "2.6", "2.7", "2.9", "3.2", "3.4", "3.5"];
    expect(report.results.filter((result) => kitOnlySteps.includes(result.step) && result.status === "FAIL")).toEqual([]);
    for (const step of ["2.3", "2.5", "2.6", "2.7", "3.2", "3.4", "3.5"]) {
      const result = find(report, step);
      expect(result.status, `${step}: ${result.detail}`).toBe("PASS");
      expect(result.detail, step).toContain("own equivalent");
    }
    // 1.1 and 2.1 have no real substitute for the kit's own registry/package
    // setup, so a non-kit project reports them MANUAL, never a FAIL and
    // never a false PASS.
    expect(find(report, "1.1").status).toBe("MANUAL");
    expect(find(report, "1.1").detail).toContain("kit isn't used here");
    expect(find(report, "2.1", "installed").status).toBe("MANUAL");
    expect(find(report, "2.9", "upkeep").status).toBe("PASS");
    expect(find(report, "2.9", "upkeep").detail).toContain("own equivalent");
  });

  it("never blames the missing kit for a FAIL reason", async () => {
    const report = await checkNonKit();
    for (const result of report.results) {
      if (result.status !== "FAIL") continue;
      expect(result.detail ?? "", `${result.step} ${result.title}`).not.toMatch(/written by hand, not with @adminigloo\/seo/);
      expect(result.detail ?? "", `${result.step} ${result.title}`).not.toMatch(/is not installed/);
    }
  });

  describe("1.1 and 2.1: no equivalent exists, so a non-kit project is MANUAL, not FAIL", () => {
    it("is MANUAL with no .npmrc at all", async () => {
      const result = find(await checkNonKit({ ".npmrc": null }), "1.1");
      expect(result.status).toBe("MANUAL");
    });

    it("still FAILs a real secret committed in .npmrc, kit or not", async () => {
      const token = ["ghp", "doctortestvalue0000000000000000000000"].join("_");
      const report = await checkNonKit({ ".npmrc": `@adminigloo:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${token}\n` });
      const result = find(report, "1.1");
      expect(result.status).toBe("FAIL");
      expect(JSON.stringify(report)).not.toContain(token);
    });

    it("is MANUAL with none of the bundle's packages installed", async () => {
      expect(find(await checkNonKit(), "2.1", "installed").status).toBe("MANUAL");
    });
  });

  describe("2.3: per-page metadata via the framework's own API", () => {
    it("still FAILs a public page with no metadata at all, kit or not", async () => {
      const result = find(await checkNonKit({ "src/app/(marketing)/terms/page.tsx": "export default function Terms() { return <h1>Terms</h1>; }\n" }), "2.3");
      expect(result.status).toBe("FAIL");
      expect(result.detail).not.toContain("pageMetadata");
    });
  });

  describe("2.5 to 2.7: analytics beacon, crawler log, conversions", () => {
    it("is MANUAL when no own beacon, crawler log or conversion call is found", async () => {
      const report = await checkNonKit({ "src/components/Beacon.tsx": null, "src/middleware.ts": null, "src/components/LeadForm.tsx": null });
      for (const step of ["2.5", "2.6", "2.7"]) {
        const result = find(report, step);
        expect(result.status, step).toBe("MANUAL");
        expect(result.detail, step).toContain("kit isn't used here");
      }
    });
  });

  describe("3.2: robots.txt's own AI-crawler rules and sitemap line", () => {
    it("is MANUAL when the hand-rolled robots route names no AI crawler", async () => {
      const result = find(await checkNonKit({ "src/app/robots.ts": 'export default function robots() {\n  return { rules: [{ userAgent: "*", disallow: ["/admin"] }], sitemap: "https://example.com/sitemap.xml" };\n}\n' }), "3.2");
      expect(result.status).toBe("MANUAL");
    });

    it("still FAILs a fixed public/robots.txt file, kit or not", async () => {
      const result = find(await checkNonKit({ "public/robots.txt": "User-agent: *\nAllow: /\n" }), "3.2");
      expect(result.status).toBe("FAIL");
      expect(result.detail).toContain("public/robots.txt is a fixed file");
    });
  });

  describe("3.4: the sitemap's own real dates", () => {
    it("still FAILs a hand-rolled sitemap that revalidates or writes new Date(), kit or not", async () => {
      const result = find(await checkNonKit({ "src/app/sitemap.ts": "export const revalidate = 3600;\nexport default function sitemap() { return [{ url: \"/\", lastModified: new Date() }]; }\n" }), "3.4");
      expect(result.status).toBe("FAIL");
      expect(result.detail).toContain("exports revalidate");
      expect(result.detail).toContain("writes new Date()");
    });
  });

  describe("3.5: llms.txt and llms-full.txt", () => {
    it("still FAILs a hand-rolled llms.txt with no llms-full.txt sibling, kit or not", async () => {
      const result = find(await checkNonKit({ "src/app/llms-full.txt/route.ts": null }), "3.5");
      expect(result.status).toBe("FAIL");
      expect(result.detail).toContain("no llms-full.txt sibling");
    });
  });
});

describe("step 0.3: the baseline", () => {
  it("fails with no dated baseline file", async () => {
    const result = find(await check({ "docs/seo/baseline-2026-12-01.md": null }), "0.3");
    expect(result.status).toBe("FAIL");
    expect(result.next).toContain("docs/seo/baseline-YYYY-MM-DD.md");
  });
});

describe("step 1.1: .npmrc", () => {
  it("fails with no .npmrc", async () => {
    expect(find(await check({ ".npmrc": null }), "1.1").detail).toBe("No .npmrc.");
  });

  it("fails a committed token, without ever printing it", async () => {
    const token = ["ghp", "doctortestvalue0000000000000000000000"].join("_");
    const report = await check({ ".npmrc": `@adminigloo:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${token}\n` });
    const result = find(report, "1.1");
    expect(result.status).toBe("FAIL");
    expect(result.next).toContain("revoke");
    expect(JSON.stringify(report)).not.toContain(token);
  });

  it("fails with the registry line but no token line", async () => {
    expect(find(await check({ ".npmrc": "@adminigloo:registry=https://npm.pkg.github.com\n" }), "1.1").detail).toContain("_authToken");
  });
});

describe("step 1.5: no key on disk", () => {
  it("fails a downloaded service-account key, naming the file and not its contents", async () => {
    const secret = "NOT-A-REAL-KEY-0001";
    const report = await check({ "keys/sg-search-console.json": JSON.stringify({ type: "service_account", private_key: secret, client_email: "x@y.iam.gserviceaccount.com" }) });
    const result = find(report, "1.5", "on disk");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("keys/sg-search-console.json");
    expect(JSON.stringify(report)).not.toContain(secret);
  });

  it("fails a Search Console key in .env.local, but not an empty example file", async () => {
    expect(find(await check({ ".env.local": "GSC_PRIVATE_KEY=abc\n" }), "1.5", "on disk").status).toBe("FAIL");
    expect(find(await check({ ".env.example": "GSC_PRIVATE_KEY=your key here\n" }), "1.5", "on disk").status).toBe("PASS");
  });
});

describe("step 2.1: the packages, installed not copied", () => {
  it("fails a missing package and names it in the install command", async () => {
    const pkg = { name: "x", dependencies: { "@adminigloo/seo": "0.4.0", "@adminigloo/seo-reports": "0.3.1" } };
    const result = find(await check({ "package.json": JSON.stringify(pkg) }), "2.1", "installed");
    expect(result.status).toBe("FAIL");
    expect(result.next).toContain("npm install @adminigloo/analytics @adminigloo/audience");
  });

  it("passes caret ranges but says they are not pinned exactly", async () => {
    const pkg = { name: "x", dependencies: { "@adminigloo/seo": "^0.4.0", "@adminigloo/seo-reports": "^0.3.1", "@adminigloo/analytics": "^0.5.0", "@adminigloo/audience": "^0.3.0" } };
    const result = find(await check({ "package.json": JSON.stringify(pkg) }), "2.1", "installed");
    expect(result.status).toBe("PASS");
    expect(result.detail).toContain("Not pinned exactly");
  });

  it("fails a hand-copied kit, like SG's src/lib/seo/kit", async () => {
    const result = find(await check({ "src/lib/seo/kit/robots.ts": "export function robotsPolicy(site, options) { return {}; }\n" }), "2.1", "copy");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("src/lib/seo/kit/robots.ts (robotsPolicy)");
  });
});

describe("step 2.3: every public page sets its own metadata", () => {
  it("fails a public page with none, like SG's privacy and terms pages", async () => {
    const result = find(await check({ "src/app/(marketing)/terms/page.tsx": "export default function Terms() { return <h1>Terms</h1>; }\n" }), "2.3");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("src/app/(marketing)/terms/page.tsx");
  });

  it("ignores private pages, token pages and redirect-only pages", async () => {
    const report = await check({
      "src/app/(marketing)/appointment/[token]/page.tsx": "export default function A() { return <p>Your visit</p>; }\n",
      "src/app/my-account/page.tsx": "export default function M() { return <p>Account</p>; }\n",
    });
    expect(find(report, "2.3").status).toBe("PASS");
  });

  it("ignores a page under an ancestor noindex layout, like one earlier app's event builder (public, but not indexable)", async () => {
    const report = await check({
      "src/app/event-builder/layout.tsx":
        'export const metadata = { robots: { index: false, follow: false } };\nexport default function L({ children }) { return children; }\n',
      "src/app/event-builder/[eventId]/page.tsx": "export default function Event() { return <p>Your event</p>; }\n",
    });
    const result = find(report, "2.3");
    expect(result.status).toBe("PASS");
    expect(result.detail).not.toContain("event-builder");
  });

  it("still catches a page with no metadata two levels under a layout with no noindex", async () => {
    const report = await check({
      "src/app/event-builder/layout.tsx": "export default function L({ children }) { return children; }\n",
      "src/app/event-builder/[eventId]/page.tsx": "export default function Event() { return <p>Your event</p>; }\n",
    });
    expect(find(report, "2.3").detail).toContain("src/app/event-builder/[eventId]/page.tsx");
  });

  it("fails when nothing uses pageMetadata", async () => {
    const report = await check({
      "src/app/(marketing)/page.tsx": 'export const metadata = { title: "Home" };\nexport default function Home() { return <h1>Home</h1>; }\n',
      "src/app/(marketing)/estimate/layout.tsx": 'export const metadata = { title: "Estimate" };\nexport default function L({ children }) { return children; }\n',
      "src/app/(marketing)/privacy/page.tsx": 'export const metadata = { title: "Privacy" };\nexport default function P() { return <p>We count visits without cookies.</p>; }\n',
    });
    expect(find(report, "2.3").detail).toContain("nothing calls pageMetadata");
  });
});

describe("step 2.5: the beacon on public pages only", () => {
  it("fails a beacon in the root layout, which also wraps admin and sign-in", async () => {
    const result = find(
      await check({
        "src/app/layout.tsx": 'import { SiteBeacon } from "@/components/SiteBeacon";\nexport default function R({ children }) { return <html><body>{children}<SiteBeacon /></body></html>; }\n',
      }),
      "2.5",
    );
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("root layout");
  });

  it("fails a beacon mounted in an admin layout", async () => {
    const result = find(
      await check({ "src/app/admin/layout.tsx": 'import { AnalyticsBeacon } from "@adminigloo/analytics/client";\nexport default function A({ children }) { return <>{children}<AnalyticsBeacon /></>; }\n' }),
      "2.5",
    );
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("src/app/admin/layout.tsx");
  });

  it("does not count a comment that mentions the beacon (SG's api route)", async () => {
    const report = await check({ "src/app/api/analytics/route.ts": "/** The beacon: <SiteBeacon> in the marketing layout. */\nexport function POST() {}\n" });
    expect(find(report, "2.5").status).toBe("PASS");
  });

  it("follows a beacon loaded through next/dynamic in a wrapper component", async () => {
    const report = await check({
      "src/components/SiteBeacon.tsx": '"use client";\nconst AnalyticsBeacon = dynamic(() => import("@adminigloo/analytics/client").then((m) => m.AnalyticsBeacon));\nexport function SiteBeacon() { return <AnalyticsBeacon />; }\n',
    });
    expect(find(report, "2.5").detail).toBe("Mounted in src/app/(marketing)/layout.tsx.");
  });

  it("fails when nothing mounts it", async () => {
    expect(find(await check({ "src/app/(marketing)/layout.tsx": "export default function L({ children }) { return children; }\n" }), "2.5").status).toBe("FAIL");
  });
});

describe("steps 2.6 to 2.9: crawler log, conversions, Search Console, the daily job", () => {
  it("fails when the crawler log is only mentioned in a comment", async () => {
    expect(find(await check({ "src/middleware.ts": "// TODO: analytics.recordCrawlerHit(...)\nexport function middleware() { indexNowKeyFile(k); }\n" }), "2.6").status).toBe("FAIL");
  });

  it("fails each wiring step when analytics is not installed", async () => {
    const pkg = { name: "x", dependencies: { "@adminigloo/seo": "0.4.0" } };
    const report = await check({ "package.json": JSON.stringify(pkg) });
    for (const step of ["2.5", "2.6", "2.7"]) expect(find(report, step).detail).toBe("@adminigloo/analytics is not installed.");
  });

  it("names the missing Search Console variable", async () => {
    const result = find(await check({ "src/server/gsc.ts": "const email = process.env.GSC_SERVICE_ACCOUNT_EMAIL; const p = process.env.GSC_PROPERTY;\n" }), "2.8");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toBe("No app code reads GSC_PRIVATE_KEY.");
  });

  it("fails with no vercel.json, a weekly cron, or a cron with no route", async () => {
    expect(find(await check({ "vercel.json": null }), "2.9", "cron").detail).toBe("No vercel.json.");
    expect(find(await check({ "vercel.json": JSON.stringify({ crons: [{ path: "/api/cron/daily", schedule: "0 0 * * 1" }] }) }), "2.9", "cron").status).toBe("FAIL");
    expect(find(await check({ "vercel.json": JSON.stringify({ crons: [{ path: "/api/cron/nightly", schedule: "0 0 * * *" }] }) }), "2.9", "cron").detail).toContain("no route file");
  });

  it("fails when nothing runs analytics upkeep", async () => {
    expect(find(await check({ "src/app/api/cron/daily/route.ts": "export async function GET() {}\n" }), "2.9", "upkeep").status).toBe("FAIL");
  });

  it("reads cron schedules", () => {
    expect(isDailyOrMore("0 0 * * *")).toBe(true);
    expect(isDailyOrMore("*/30 * * * *")).toBe(true);
    expect(isDailyOrMore("0 0 * * 1")).toBe(false);
    expect(isDailyOrMore("0 0 1 * *")).toBe(false);
    expect(isDailyOrMore(undefined)).toBe(false);
  });
});

describe("steps 3.2 to 3.5: the routes", () => {
  it("fails a fixed public/robots.txt and a hand-written robots route", async () => {
    const result = find(await check({ "public/robots.txt": "User-agent: *\nAllow: /\n", "src/app/robots.ts": "export default function robots() { return { rules: [] }; }\n" }), "3.2");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("public/robots.txt is a fixed file");
    expect(result.detail).toContain("written by hand");
  });

  it("fails a sitemap that revalidates or writes new Date()", async () => {
    const result = find(
      await check({ "src/app/sitemap.ts": "export const revalidate = 3600;\nexport default function sitemap() { return toNextSitemap(sitemapEntries(site, [{ url: \"/\", lastModified: new Date() }])); }\n" }),
      "3.4",
    );
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("exports revalidate");
    expect(result.detail).toContain("writes new Date()");
    // The message describes a risk ("can report the fetch time"), not a
    // certainty: a file can call new Date() for an unrelated reason (a query
    // filter, a rare fallback) while most of its dates are real. Overstating
    // it as "every date reads now" was flatly wrong whenever that happened.
    expect(result.detail).not.toContain("every date reads");
  });

  it("fails llms.txt without its llms-full.txt sibling", async () => {
    expect(find(await check({ "src/app/llms-full.txt/route.ts": null }), "3.5").detail).toContain("no llms-full.txt sibling");
  });
});

describe("steps 4.6, 5.4 and 7.5", () => {
  it("fails a privacy page that never mentions the analytics (read from source with no --url)", async () => {
    expect(find(await check({ "src/app/(marketing)/privacy/page.tsx": "export const metadata = pageMetadata(site, {});\nexport default function P() { return <p>Email only.</p>; }\n" }), "4.6").status).toBe("FAIL");
  });

  it("fails when IndexNow is not wired", async () => {
    expect(find(await check({ "src/middleware.ts": "export function middleware() { after(() => analytics.recordCrawlerHit({})); }\n" }), "5.4").status).toBe("FAIL");
  });

  it("recognizes a working IndexNow setup that predates the kit, like one store's own key file and submit script", async () => {
    const report = await check({
      "src/middleware.ts": "export function middleware() { after(() => analytics.recordCrawlerHit({})); }\n",
      "public/0123456789abcdef0123456789abcdef.txt": "0123456789abcdef0123456789abcdef\n",
      "scripts/indexnow-submit.mjs": 'export async function submit(urls) {\n  return fetch("https://api.indexnow.org/indexnow", { method: "POST", body: JSON.stringify({ urls }) });\n}\n',
    });
    const result = find(report, "5.4");
    expect(result.status).toBe("PASS");
    expect(result.detail).toContain("wired, not through the kit's indexNowKeyFile/submitUrls");
  });

  it("still fails with only the key file and no script that posts to IndexNow", async () => {
    const report = await check({
      "src/middleware.ts": "export function middleware() { after(() => analytics.recordCrawlerHit({})); }\n",
      "public/0123456789abcdef0123456789abcdef.txt": "0123456789abcdef0123456789abcdef\n",
    });
    expect(find(report, "5.4").status).toBe("FAIL");
  });

  it("marks @adminigloo/aeo as an owner decision, never a pass", async () => {
    const pkg = JSON.parse(healthyProject()["package.json"] ?? "{}");
    pkg.dependencies["@adminigloo/aeo"] = "0.3.0";
    const result = find(await check({ "package.json": JSON.stringify(pkg) }), "7.5");
    expect(result.status).toBe("MANUAL");
    expect(result.who).toBe("owner");
  });
});

describe("the folder itself", () => {
  it("fails once for a folder with no package.json", async () => {
    const root = makeProject({ "README.md": "hello" });
    const report = await runDoctor({ project: root, now: () => NOW });
    expect(report.results.filter((result) => result.status === "FAIL").map((result) => result.title)).toEqual(["The project folder has a package.json"]);
  });

  it("keeps URLs and strings when dropping comments", () => {
    expect(withoutComments('const a = "https://x.test/y"; // note\n/* block */ b();')).toBe('const a = "https://x.test/y"; \n  b();');
  });
});
