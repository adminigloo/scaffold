import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CopyReportButton,
  formatRankPositions,
  PagesOnGoogleCounter,
  pagesOnGoogleVerdictTone,
  pagesOnGoogleVerdictWord,
  RankCheckHistory,
  ReportLayout,
  ReportSection,
  searchPerformancePctChange,
  SearchPerformanceChart,
  Sparkline,
  toRankPositions,
} from "../report-ui.js";
import type { PagesOnGoogleRow, RankCheckComparisonRow, SearchPerformanceDay } from "../wire.js";

/**
 * The report's other panels, taking only plain data (never fetching, never
 * naming a client) — a glass company's bespoke admin page is where these
 * shapes came from, but nothing here knows that.
 */

describe("toRankPositions / formatRankPositions", () => {
  it("casts strings before counting or comparing — the Postgres integer[]-as-strings lesson (playbook 7.3)", () => {
    expect(toRankPositions(["1", "3", "7"])).toEqual([1, 3, 7]);
    expect(toRankPositions([1, 3])).toEqual([1, 3]);
    expect(toRankPositions(["0", "-1", "abc", "2.5"])).toEqual([]);
    expect(toRankPositions(null)).toEqual([]);
    expect(toRankPositions(undefined)).toEqual([]);
  });

  it("reads as not checked (null), not in the top 10 (empty), or the positions", () => {
    expect(formatRankPositions(null)).toBe("not checked");
    expect(formatRankPositions([])).toBe("not in top 10");
    expect(formatRankPositions(["1", "3"])).toBe("#1, #3");
  });
});

describe("<RankCheckHistory>", () => {
  const rows: RankCheckComparisonRow[] = [
    {
      query: "a glass company in Utah",
      googleBefore: null,
      googleAfter: ["1", "4"],
      bingBefore: ["2"],
      bingAfter: ["9"],
      latestCheckedAt: "2026-12-05T15:00:00.000Z",
      method: "Google and Bing, signed out, hl=en&gl=us",
    },
    {
      query: "shower door installation near me",
      googleBefore: [],
      googleAfter: [],
      bingBefore: null,
      bingAfter: null,
      latestCheckedAt: "2026-12-05T15:00:05.000Z",
      method: "Google and Bing, signed out, hl=en&gl=us",
    },
  ];

  it("shows every query's before and after, Google and Bing, with strings cast to numbers", () => {
    const markup = renderToStaticMarkup(
      <RankCheckHistory rows={rows} beforeLabel="Dec 2" methodNotes={[{ day: "Dec 2", method: "Google and Bing, signed out" }]} />,
    );
    expect(markup).toContain("a glass company in Utah");
    expect(markup).toContain("Google before (Dec 2)");
    expect(markup).toContain("Bing now"); // the "after" column exists for Bing too, not just Google
    expect(markup).toContain("not checked"); // googleBefore: null
    expect(markup).toContain("#1, #4"); // googleAfter cast from strings
    expect(markup).toContain("#2"); // bingBefore
    expect(markup).toContain("#9"); // bingAfter cast from strings — was silently dropped before this table had a "Bing now" column
    expect(markup).toContain("not in top 10"); // googleBefore/After: []
    expect(markup).toContain("How these were measured");
  });

  it("says plainly when there's no data yet", () => {
    const markup = renderToStaticMarkup(<RankCheckHistory rows={[]} beforeLabel="Dec 2" />);
    expect(markup).toContain("No rank checks recorded yet.");
    expect(markup).not.toContain("How these were measured");
  });
});

describe("<PagesOnGoogleCounter>", () => {
  const rows: PagesOnGoogleRow[] = [
    { url: "https://example.com/", verdict: "PASS", lastCrawlTime: "2026-12-04T10:00:00.000Z", checkedAt: "2026-12-05T08:00:00.000Z" },
    { url: "https://example.com/prices", verdict: "PASS", lastCrawlTime: "2026-12-03T10:00:00.000Z", checkedAt: "2026-12-05T08:00:01.000Z" },
    { url: "https://example.com/contact", verdict: "NEUTRAL", lastCrawlTime: null, checkedAt: "2026-12-05T08:00:02.000Z" },
  ];

  it("counts N of M pages on Google and shows every row with its verdict", () => {
    const markup = renderToStaticMarkup(<PagesOnGoogleCounter rows={rows} />);
    expect(markup).toContain("2 of 3 pages on Google");
    expect(markup).toContain("https://example.com/");
    expect(markup).toContain("On Google");
    expect(markup).toContain("Not on Google");
  });

  it("offers a refresh control only when the host wires one, and shows its note", () => {
    const markup = renderToStaticMarkup(<PagesOnGoogleCounter rows={rows} onRefreshNow={() => {}} refreshNote="Google answered. 2 of 3 pages on Google." />);
    expect(markup).toContain("Refresh from Google now");
    expect(markup).toContain("Google answered. 2 of 3 pages on Google.");
    expect(renderToStaticMarkup(<PagesOnGoogleCounter rows={rows} />)).not.toContain("Refresh from Google now");
  });

  it("says 0 of 0 when no page has been checked yet", () => {
    const markup = renderToStaticMarkup(<PagesOnGoogleCounter rows={[]} />);
    expect(markup).toContain("0 of 0 pages on Google");
    expect(markup).toContain("No pages checked yet.");
  });

  it("a page dropping out of the index still counts correctly: 0 of N once nothing passes", () => {
    const droppedOut: PagesOnGoogleRow[] = [
      { url: "https://example.com/", verdict: "NEUTRAL", lastCrawlTime: "2026-12-04T10:00:00.000Z", checkedAt: "2026-12-05T08:00:00.000Z" },
    ];
    const markup = renderToStaticMarkup(<PagesOnGoogleCounter rows={droppedOut} />);
    expect(markup).toContain("0 of 1 pages on Google");
  });

  it("shows the not-connected panel in place of the table", () => {
    const markup = renderToStaticMarkup(<PagesOnGoogleCounter rows={rows} notConnected={<p>Search Console isn&apos;t connected yet.</p>} />);
    expect(markup).toContain("Search Console isn&#x27;t connected yet.");
    expect(markup).not.toContain("pages on Google");
  });
});

describe("pagesOnGoogleVerdictWord / pagesOnGoogleVerdictTone", () => {
  it("reads every verdict Google sends, and anything unrecognised as itself", () => {
    expect(pagesOnGoogleVerdictWord("PASS")).toBe("On Google");
    expect(pagesOnGoogleVerdictWord("FAIL")).toBe("Blocked from Google");
    expect(pagesOnGoogleVerdictWord(null)).toBe("Not checked yet");
    expect(pagesOnGoogleVerdictWord("SOMETHING_NEW")).toBe("SOMETHING_NEW");
    expect(pagesOnGoogleVerdictTone("PASS")).toBe("pass");
    expect(pagesOnGoogleVerdictTone("FAIL")).toBe("fail");
    expect(pagesOnGoogleVerdictTone(null)).toBe("neutral");
  });
});

describe("<SearchPerformanceChart>", () => {
  const days = (n: number): SearchPerformanceDay[] =>
    Array.from({ length: n }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, "0")}`, clicks: i + 1, impressions: (i + 1) * 10, ctr: 0.1, position: 5 }));

  it("shows totals, deltas and sparklines for a connected, populated window", () => {
    const markup = renderToStaticMarkup(
      <SearchPerformanceChart
        current={{ totals: { clicks: 120, impressions: 2400, ctr: 0.05, position: 8.4 }, rows: days(28) }}
        previous={{ totals: { clicks: 100, impressions: 2000, ctr: 0.05, position: 9 } }}
        windowDays={28}
        topQueries={[{ query: "glass shower doors", clicks: 40, impressions: 800, ctr: 0.05, position: 6.2 }]}
        topPages={[{ page: "/services/shower-doors", clicks: 30, impressions: 500, ctr: 0.06, position: 5.1 }]}
        freshness="Data through Dec 5 · Search Console data can lag a few days."
      />,
    );
    expect(markup).toContain("Last 28 days vs the 28 before that");
    expect(markup).toContain("120"); // clicks total
    expect(markup).toContain("+20%"); // (120-100)/100
    expect(markup).toContain("glass shower doors");
    expect(markup).toContain("/services/shower-doors");
    expect(markup).toContain("Data through Dec 5");
  });

  it("says there's no prior period instead of a delta when there's nothing to compare", () => {
    const markup = renderToStaticMarkup(
      <SearchPerformanceChart current={{ totals: { clicks: 5, impressions: 80, ctr: 0.06, position: 7 }, rows: days(3) }} previous={null} windowDays={28} />,
    );
    expect(markup).toContain("No prior period to compare");
  });

  it("says there's no data yet instead of drawing an empty chart", () => {
    const markup = renderToStaticMarkup(
      <SearchPerformanceChart
        current={{ totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 }, rows: [] }}
        previous={null}
        windowDays={28}
        topQueries={[]}
        topPages={[]}
      />,
    );
    expect(markup).toContain("No Search Console rows yet for this range");
    expect(markup).toContain("No queries in this range yet.");
    expect(markup).toContain("No pages in this range yet.");
    expect(markup).toContain("—"); // average position with no impressions
  });

  it("shows the not-connected panel instead of the charts", () => {
    const markup = renderToStaticMarkup(
      <SearchPerformanceChart
        current={{ totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 }, rows: [] }}
        previous={null}
        windowDays={28}
        notConnected={<p>Google Search Console isn&apos;t connected yet.</p>}
      />,
    );
    expect(markup).toContain("Search Console isn&#x27;t connected yet.");
    expect(markup).not.toContain("Last 28 days vs the 28 before that");
  });
});

describe("searchPerformancePctChange", () => {
  it("is null with nothing to compare against, otherwise the percent change", () => {
    expect(searchPerformancePctChange(10, 0)).toBeNull();
    expect(searchPerformancePctChange(10, -5)).toBeNull();
    expect(searchPerformancePctChange(120, 100)).toBe(20);
    expect(searchPerformancePctChange(80, 100)).toBe(-20);
  });
});

describe("<Sparkline>", () => {
  it("draws the trend as an accessible summary", () => {
    const markup = renderToStaticMarkup(<Sparkline values={[1, 5, 3, 9]} label="Clicks, last 28 days" />);
    expect(markup).toContain("Clicks, last 28 days: trended up over this period, from 1 to 9.");
  });

  it("says there's not enough data instead of drawing a single point", () => {
    expect(renderToStaticMarkup(<Sparkline values={[4]} label="Clicks" />)).toContain("Not enough days yet for a trend line.");
    expect(renderToStaticMarkup(<Sparkline values={[]} label="Clicks" />)).toContain("Not enough days yet for a trend line.");
  });
});

describe("<CopyReportButton>", () => {
  it("renders the plain-text copy button, with no AI call anywhere near it", () => {
    const markup = renderToStaticMarkup(<CopyReportButton text="Pages on Google: 2 of 3." />);
    expect(markup).toContain("Copy report");
    expect(markup).not.toContain("textarea"); // the clipboard fallback hasn't shown yet
  });

  it("takes its own label and disabled state", () => {
    const markup = renderToStaticMarkup(<CopyReportButton text="" label="Copy summary" disabled />);
    expect(markup).toContain("Copy summary");
    expect(markup).toContain("disabled");
  });
});

describe("<ReportLayout> / <ReportSection>", () => {
  it("composes a title, lead, headline and controls around its sections", () => {
    const markup = renderToStaticMarkup(
      <ReportLayout title="SEO & AEO" lead="How people and search find the site." headline="Pages on Google: 2 of 3." controls={<button type="button">Copy report</button>}>
        <ReportSection id="search-performance" title="Search performance" lead="Last 28 days vs the 28 before that.">
          <p>content</p>
        </ReportSection>
      </ReportLayout>,
    );
    expect(markup).toContain("SEO &amp; AEO");
    expect(markup).toContain("How people and search find the site.");
    expect(markup).toContain("Pages on Google: 2 of 3.");
    expect(markup).toContain("Search performance");
    expect(markup).toContain("Last 28 days vs the 28 before that.");
    expect(markup).toContain("content");
  });
});
