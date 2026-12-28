/**
 * "Skip to content": the first thing on every page for someone on a keyboard
 * or a screen reader, so they can jump past the header and its links to the
 * page itself (WCAG 2.4.1, "Bypass Blocks"). Hidden until it has focus, then
 * shown over the header's corner.
 *
 * Its target is the element with `id={SKIP_TARGET}` and `tabIndex={-1}`,
 * which every frame wraps around the page (SiteFrame's public site and work
 * area, a company's home page). `tabIndex={-1}` lets the jump move focus
 * there, so the next Tab starts inside the page and not back at the top;
 * `focus:outline-none` on it because nothing there was clicked.
 *
 * Plain markup with no hooks, so a server component and a client one can
 * both draw it. Restyle it freely; keep it first in the page and keep it
 * visible on focus.
 */
export const SKIP_TARGET = "content";

/** The classes for the element the link jumps to. */
export const SKIP_TARGET_CLASS = "focus:outline-none";

export function SkipLink() {
  return (
    <a
      href={`#${SKIP_TARGET}`}
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-control focus:border focus:border-line-strong focus:bg-surface focus:px-4 focus:text-sm focus:font-medium focus:text-ink focus:no-underline focus:shadow-card"
    >
      Skip to content
    </a>
  );
}
