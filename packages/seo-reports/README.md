# @adminigloo/seo-reports

> **Part of the SEO & AEO bundle.** "Add SEO from the igloo" means all of `@adminigloo/seo`, `@adminigloo/seo-reports`, `@adminigloo/analytics` with `@adminigloo/audience`, `@adminigloo/search-console` and the "SEO & AEO" admin report. See [docs/seo-bundle.md](../../docs/seo-bundle.md) before installing any one of them.

The search check, per company: how search engines and AI assistants read a company's own website and pages, as a worklist in plain words — read safely (its own addresses only, no private networks, capped), with every report kept in the app's own database.

## The `./ui` entry

A React screen and a set of report panels, all drop-in, all taking plain data and fetching nothing on their own:

| Component | What it shows |
| --- | --- |
| `<SearchCheck>` | The search check itself: the latest report as a worklist in plain words, what's already good, past checks, "Check now". Talks through a `SearchCheckTransport` (`createSearchCheckTransport`, or your own). |
| `<RankCheckHistory>` | A before/after table of dated, hand-read rank checks — Google and Bing, per query — plus a note on how each sweep was measured. |
| `<PagesOnGoogleCounter>` | "N of M pages on Google", and the per-URL table behind it, from `@adminigloo/search-console`'s URL Inspection results. |
| `<SearchPerformanceChart>` | Clicks, impressions, CTR and average position over the current-vs-previous comparison window, each with its own `<Sparkline>`, plus top queries and top pages. |
| `<CopyReportButton>` | Puts plain text on the clipboard — never an AI call — with a selectable-textarea fallback for a browser that refuses. |
| `<ReportLayout>` / `<ReportSection>` | The shell: a title, lead, headline proof line and controls (the range picker, "Copy report"), with named sections underneath. |

All of it takes typed, already-queried data (see `./wire.js`'s `RankCheckComparisonRow`, `PagesOnGoogleRow`, `SearchPerformanceDay`/`Totals`/`QueryRow`/`PageRow`) — none of it knows what a tenant is, how your app talks to its database, or that `@adminigloo/search-console` exists. A sketch, for a glass company's admin report:

```tsx
import {
  CopyReportButton,
  PagesOnGoogleCounter,
  RankCheckHistory,
  ReportLayout,
  ReportSection,
  SearchCheck,
  SearchPerformanceChart,
} from "@adminigloo/seo-reports/ui";
import { gscComparisonRanges, GSC_WINDOW_DAYS } from "@adminigloo/search-console";

function SeoAeoPage() {
  const { currentFrom, currentTo, previousFrom, previousTo } = gscComparisonRanges();
  // ...fetch current/previous Search Analytics totals+rows, URL Inspection rows,
  // and your own dated rank-check rows, however your app already does.

  return (
    <ReportLayout
      title="SEO & AEO"
      lead="How people, Google and AI assistants find the site."
      headline={`Pages on Google: ${onGoogle} of ${totalPages}`}
      controls={<CopyReportButton text={reportText} />}
    >
      <ReportSection id="search-performance" title="Search performance">
        <SearchPerformanceChart current={current} previous={previous} windowDays={GSC_WINDOW_DAYS} topQueries={topQueries} topPages={topPages} />
      </ReportSection>
      <ReportSection id="pages-on-google" title="Pages on Google">
        <PagesOnGoogleCounter rows={urlStatusRows} />
      </ReportSection>
      <ReportSection id="site-health" title="Site health">
        <SearchCheck transport={transport} />
      </ReportSection>
      <ReportSection id="rank-checks" title="Rank checks, before and after">
        <RankCheckHistory rows={rankComparisonRows} beforeLabel="Dec 2" />
      </ReportSection>
    </ReportLayout>
  );
}
```

**The Postgres `integer[]`-as-strings lesson lives here too.** `toRankPositions`/`formatRankPositions` cast every position with `Number()` before counting or comparing — some drivers (Neon's HTTP driver among them) hand an `integer[]` column back as an array of strings, so `positions.includes(1)` never matches otherwise (docs/seo-playbook.md 7.3). Pass raw positions straight through; the casting is already done for you.
