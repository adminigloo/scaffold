# Rank baseline template

A project's own `docs/seo/baseline-YYYY-MM-DD.md` (the SEO playbook's step
0.3) copies the method and the table below. Recording the method, not only
the numbers, is the point: without it nobody can tell a later check used the
same queries the same way.

## Method

- Engines: Google (`google.com/search?q=…&hl=en&gl=us&pws=0`), Bing
  (`bing.com/search?q=…&setlang=en-us&cc=US`).
  - `pws=0` turns off Google's personalization from this browser's own
    history; `cc=US` pins Bing's market the way `gl=us` pins Google's — both
    matter once the baseline is read back later from a different signed-in
    browser.
- **By hand, in a real signed-in browser window — never headless or
  scripted.** Google answered an automated/headless fetch of its results
  page with "unusual traffic" the same day a baseline was recorded this way;
  Bing blocks the same kind of request too. Nothing here should be a script
  that runs by itself.
- Signed out, fresh tab, a few seconds between queries. Browser: … Location:
  …
- "Site" = any top-10 organic result on `<domain>`. Competitor watched:
  `<domain>`.
- Map pack: read by eye, not by an automated detector (a detector that fires
  on a results page's "Maps" link rather than an actual map pack has to be
  thrown out).
- **Reading a competitor's real URL out of a Bing result:** Bing wraps an
  organic link as a tracking redirect,
  `https://www.bing.com/ck/a?...&u=a1<base64url>`. The real URL is the part
  after `u=a1`, base64url-encoded with the padding removed.
  `decodeBingRedirectUrl(href)` (`@adminigloo/seo`) decodes a copied link; a
  Google result's `href` is already the real URL, nothing to decode.

## Queries and results

| Bucket | Query | Google site | Google competitor | Google top 3 | Map pack (business in it?) | Bing site | Bing competitor | Bing top 3 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| brand | … | | | | | | | |
| service + region | … | | | | | | | |
| town + service | … | | | | | | | |
| near me | … | | | | | | | |

## Who else holds the name

…

## Lighthouse

| Page | Mobile perf / a11y / best practices / SEO | Desktop |
| --- | --- | --- |

## SEO doctor output

(paste)
