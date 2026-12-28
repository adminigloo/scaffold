import type { ReactNode } from "react";
import { hasEnoughQuotes, MIN_REVIEW_QUOTES, type ReviewQuote } from "./quotes.js";

/**
 * TWO DISPLAY COMPONENTS, FOR REAL REVIEWS OR NOTHING (reviews 0.1): a home
 * page strip (`HomeReviewQuotes`) and a single quote near a buy button
 * (`InlineReviewQuote`). Both are plain server components — no hooks, no
 * fetch inside them. Load `quotes` yourself with `./server`'s
 * `listReviewQuotes` (or build them from your own rows with `./quotes`'
 * `toReviewQuotes`) and pass the result in.
 *
 * BOTH RENDER NOTHING BELOW THE THRESHOLD. `listReviewQuotes` already
 * returns `[]` under `MIN_REVIEW_QUOTES`, and each component checks again
 * (`hasEnoughQuotes`) before it draws anything — never a placeholder, never
 * an empty-state message, never a made-up example quote. A page with one
 * real review shows no reviews section at all, exactly as if it had none.
 *
 * THEMEABLE. Every colour is a `--airv-*` custom property that reads the
 * app's own token first (`--color-surface`, `--color-ink`, … — the names
 * `create-app`'s globals.css defines, light and dark) and falls back to a
 * light or dark value of its own, so a host with no tokens still gets both
 * themes. Override any of it with one ordinary rule, e.g.
 * `.airv-strip { --airv-accent: #7c3aed }`.
 */

const CSS = `
.airv-strip, .airv-inline {
  --airv-surface: var(--color-surface, #ffffff);
  --airv-ink: var(--color-ink, #171717);
  --airv-muted: var(--color-ink-muted, #525252);
  --airv-line: var(--color-line, #e5e5e5);
  --airv-accent: var(--color-accent, #171717);
  --airv-star: var(--color-warn, #b45309);
  font: inherit; color: var(--airv-ink);
}
@media (prefers-color-scheme: dark) {
  .airv-strip, .airv-inline {
    --airv-surface: var(--color-surface, #12181d);
    --airv-ink: var(--color-ink, #e8edf1);
    --airv-muted: var(--color-ink-muted, #93a2ae);
    --airv-line: var(--color-line, #232d35);
    --airv-accent: var(--color-accent, #45c4ad);
    --airv-star: var(--color-warn, #d9a441);
  }
}
.airv-strip *, .airv-inline * { box-sizing: border-box; }
.airv-strip { padding: 2.5rem 0; }
.airv-strip-head { text-align: center; max-width: 40rem; margin: 0 auto 1.75rem; }
.airv-eyebrow { font-size: 0.75rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--airv-muted); margin: 0 0 0.375rem; }
.airv-heading { font-size: 1.5rem; font-weight: 700; margin: 0; color: var(--airv-ink); }
.airv-grid { display: grid; gap: 1.25rem; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); }
.airv-card { display: flex; flex-direction: column; height: 100%; gap: 0.75rem; border: 1px solid var(--airv-line); border-radius: 0.75rem; padding: 1.25rem; background: var(--airv-surface); }
.airv-quote { flex: 1; margin: 0; font-size: 1.0625rem; line-height: 1.5; color: var(--airv-ink); }
.airv-quote p { margin: 0; }
.airv-stars { display: inline-flex; gap: 0.1em; color: var(--airv-star); font-size: 1rem; line-height: 1; }
.airv-attribution { display: flex; flex-wrap: wrap; align-items: center; gap: 0.375rem; font-size: 0.875rem; color: var(--airv-muted); margin: 0; }
.airv-attribution strong { font-weight: 600; color: var(--airv-ink); }
.airv-badge { display: inline-flex; align-items: center; gap: 0.25rem; }
.airv-badge::before { content: "✓"; color: var(--airv-accent); font-weight: 700; }
.airv-footer { text-align: center; margin-top: 1.75rem; }
.airv-link { color: var(--airv-accent); text-decoration: underline; text-underline-offset: 2px; font-weight: 500; }
.airv-inline { border-left: 2px solid var(--airv-accent); padding-left: 1rem; margin: 1.5rem 0; }
.airv-inline .airv-quote { font-size: 1.0625rem; margin-bottom: 0.5rem; }
.airv-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
`;

/** Filled/empty stars, with the rating spelled out for anyone not seeing the glyphs. */
function ReviewStars({ rating }: { readonly rating: number }) {
  const whole = Math.max(0, Math.min(5, Math.round(rating)));
  return (
    <span className="airv-stars" aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (i < whole ? "★" : "☆")).join("")}
      <span className="airv-sr-only">{`Rated ${whole} out of 5`}</span>
    </span>
  );
}

function Attribution({ quote, children }: { readonly quote: ReviewQuote; readonly children?: ReactNode }) {
  return (
    <p className="airv-attribution">
      <strong>{quote.name}</strong>
      {quote.isVerifiedBuyer && (
        <>
          <span aria-hidden="true">·</span>
          <span className="airv-badge">Verified buyer</span>
        </>
      )}
      {children}
    </p>
  );
}

export interface HomeReviewQuotesProps {
  readonly quotes: readonly ReviewQuote[];
  /** Default "Reviews". */
  readonly eyebrow?: string;
  /** Default "In their words." */
  readonly heading?: string;
  /** A page section (or full list) to link to, e.g. "#reviews". Omit for no link. */
  readonly reviewsHref?: string | null;
  /** How many of the quotes to show, at most. Default 3. */
  readonly max?: number;
  readonly minimum?: number;
  readonly className?: string;
}

/** The home page's strip of real review quotes — renders nothing below the threshold. */
export function HomeReviewQuotes({ quotes, eyebrow = "Reviews", heading = "In their words.", reviewsHref = null, max = 3, minimum = MIN_REVIEW_QUOTES, className }: HomeReviewQuotesProps) {
  if (!hasEnoughQuotes(quotes, minimum)) return null;
  const shown = quotes.slice(0, Math.max(1, max));
  return (
    <section className={["airv-strip", className].filter(Boolean).join(" ")} aria-labelledby="airv-home-heading">
      <style>{CSS}</style>
      <div className="airv-strip-head">
        <p className="airv-eyebrow">{eyebrow}</p>
        <h2 id="airv-home-heading" className="airv-heading">
          {heading}
        </h2>
      </div>
      <ul className="airv-grid" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {shown.map((quote) => (
          <li key={quote.id}>
            <figure className="airv-card">
              <ReviewStars rating={quote.rating} />
              <blockquote className="airv-quote">
                <p>“{quote.quote}”</p>
              </blockquote>
              <figcaption>
                <Attribution quote={quote} />
              </figcaption>
            </figure>
          </li>
        ))}
      </ul>
      {reviewsHref && (
        <p className="airv-footer">
          <a className="airv-link" href={reviewsHref}>
            Read all reviews
          </a>
        </p>
      )}
    </section>
  );
}

export interface InlineReviewQuoteProps {
  readonly quotes: readonly ReviewQuote[];
  /** A reviews section to link to, e.g. "#reviews". Omit for no link. */
  readonly reviewsHref?: string | null;
  readonly minimum?: number;
  readonly className?: string;
}

/** One short quote, for beside a buy button or sign-up form — renders nothing below the threshold. */
export function InlineReviewQuote({ quotes, reviewsHref = null, minimum = MIN_REVIEW_QUOTES, className }: InlineReviewQuoteProps) {
  if (!hasEnoughQuotes(quotes, minimum)) return null;
  const quote = quotes[0]!;
  return (
    <figure className={["airv-inline", className].filter(Boolean).join(" ")}>
      <style>{CSS}</style>
      <ReviewStars rating={quote.rating} />
      <blockquote className="airv-quote">
        <p>“{quote.quote}”</p>
      </blockquote>
      <figcaption>
        <Attribution quote={quote}>
          {reviewsHref && (
            <>
              <span aria-hidden="true">·</span>
              <a className="airv-link" href={reviewsHref}>
                Read the reviews
              </a>
            </>
          )}
        </Attribution>
      </figcaption>
    </figure>
  );
}

/** The two components' styles, as a string — for a host that wants to hoist one `<style>` instead of the one each component already injects. */
export const reviewsCss = CSS;
