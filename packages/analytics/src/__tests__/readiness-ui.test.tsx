import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarketReadiness } from "../dashboard.js";
import type { MarketReadinessReport } from "../readiness.js";

/**
 * The readiness panel as the SEO & AEO page first paints it: what to fix
 * first, the owner's lines marked, the fix only where there is one.
 */

const REPORT: MarketReadinessReport = {
  checkedAt: "2026-12-20T18:00:00.000Z",
  fails: 2,
  ready: false,
  checks: [
    { step: "10.1", title: "/ loads fast enough for real visitors", status: "pass", detail: "The largest content shows in 2.1 s or less for 3 in 4 page loads (240 measured).", next: "never shown on a pass" },
    { step: "10.1", title: "/pricing loads fast enough for real visitors", status: "fail", detail: "The slowest quarter of page loads wait 6.6 s for the largest content.", next: "Fix what holds it back (10.1)." },
    { step: "10.3", title: "Every purchase comes with the visit it came from", status: "waiting", detail: "None in these days to compare (0 recorded)." },
    { step: "10.4", title: "Ad tags have their IDs", status: "manual", who: "owner", detail: "No ad ID is set, so the ad tags load nothing.", next: "Set them a month before the first ad (10.4)." },
    { step: "10.7", title: "Search Console is connected, and current", status: "fail", who: "owner", detail: "Search Console is not connected.", next: "Playbook 1.3 to 1.5 (10.7)." },
  ],
};

describe("<MarketReadiness>", () => {
  const html = renderToStaticMarkup(<MarketReadiness report={REPORT} stepHref={(step) => `https://example.test/playbook#step-${step.replace(".", "-")}`} />);
  const rows = html.split('<li class="aim-ready-row">').slice(1);

  it("counts what to fix, and lists fixes first, then to-dos, then waiting, then done", () => {
    expect(html).toContain("2 to fix before any ad, outreach push or marketing report.");
    expect(rows.map((row) => /aim-ready-status[^>]*>([^<]+)</.exec(row)?.[1])).toEqual(["Fix first", "Fix first", "To do", "Waiting", "Done"]);
    expect(rows[0]).toContain("/pricing loads fast enough");
    expect(rows[1]).toContain("Search Console");
  });

  it("marks the owner's lines, links each step, and shows a fix only where something is left to do", () => {
    expect(rows[1]).toContain("Owner only");
    expect(rows[0]).not.toContain("Owner only");
    expect(rows[0]).toContain('href="https://example.test/playbook#step-10-1"');
    expect(rows[0]).toContain("Fix what holds it back (10.1).");
    expect(rows[4]).not.toContain("never shown on a pass");
  });

  it("says so when nothing is left to fix", () => {
    const ready = renderToStaticMarkup(<MarketReadiness report={{ ...REPORT, fails: 0, ready: true, checks: REPORT.checks.filter((check) => check.status !== "fail") }} />);
    expect(ready).toContain("Nothing to fix before ads, outreach or a marketing report.");
  });
});
