import { useEffect, version as reactVersion, type ReactElement } from "react";
import { DARK_PALETTE, LIGHT_PALETTE, paletteDeclarations } from "./admin-tokens.js";

/**
 * `./admin`'s stylesheet and the two ways it reaches the page — copied from
 * `@adminigloo/feedback`'s `board-styles.tsx`, which already solved both
 * halves of this: React 19 can render a deduplicated, hoisted `<style>`
 * during SSR so the first paint is styled, and React 18 falls back to
 * injecting on mount.
 */

const STYLE_ID = "aob-styles";

const HOISTED_STYLES = Number.parseInt(reactVersion, 10) >= 19;

/**
 * Every theme-able declaration sits under `:where()` — zero specificity, so a
 * host's own `.aob-root { --aob-accent: … }` wins in either theme, whatever
 * the load order. Declared ONLY on `.aob-root`: a token set on an inner
 * element would re-declare the defaults beneath a host's override.
 */
const TOKEN_SCOPE = ":where(.aob-root)";

const CSS_TEXT = `
${TOKEN_SCOPE} { ${paletteDeclarations(LIGHT_PALETTE)} color-scheme: light; }
@media (prefers-color-scheme: dark) {
  ${TOKEN_SCOPE}:where(:not([data-aob-theme="light"])) { ${paletteDeclarations(DARK_PALETTE)} color-scheme: dark; }
}
${TOKEN_SCOPE}:where([data-aob-theme="dark"]) { ${paletteDeclarations(DARK_PALETTE)} color-scheme: dark; }

${TOKEN_SCOPE} { color: var(--aob-ink);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }

.aob-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap; border: 0; }

.aob-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 10px; }
.aob-select { border: 1px solid var(--aob-ink-faint); border-radius: 8px; padding: 8px 10px; font: inherit;
  font-size: 13px; background: var(--aob-surface); color: var(--aob-ink); min-height: 44px; box-sizing: border-box; }
.aob-select:focus-visible { outline: 2px solid var(--aob-accent); outline-offset: 1px; }
.aob-count { font-size: 12px; color: var(--aob-ink-muted); margin-left: auto; }

.aob-table-scroll { position: relative; max-width: 100%; overflow-x: auto; }
.aob-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.aob-table th { text-align: left; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em;
  color: var(--aob-ink-muted); background: var(--aob-surface-2); padding: 8px 10px; border-bottom: 1px solid var(--aob-line); }
.aob-table td { padding: 8px 10px; border-bottom: 1px solid var(--aob-line); vertical-align: top; }
.aob-row-btn { all: unset; display: block; width: 100%; cursor: pointer; color: inherit; font: inherit;
  text-align: left; overflow-wrap: anywhere; border-radius: 4px; min-height: 44px; display: flex; align-items: center; }
.aob-row-btn:hover { text-decoration: underline; }
.aob-row-btn:focus-visible { outline: 2px solid var(--aob-accent); outline-offset: 2px; }
.aob-row-selected { background: var(--aob-accent-soft); }
.aob-fp { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: var(--aob-ink-faint); }
.aob-meta { color: var(--aob-ink-muted); white-space: nowrap; }
.aob-count-cell { font-variant-numeric: tabular-nums; text-align: right; }

/* Outlined, not filled: colour-on-surface text/edge pairs are the ones
   admin-tokens.ts's CONTRAST_PAIRS proves meet AA, so the badge reuses that
   proof instead of asking a NEW on-accent-vs-danger fill to clear it too. */
.aob-badge { display: inline-flex; align-items: center; font-size: 10px; font-weight: 700; text-transform: uppercase;
  letter-spacing: .04em; border-radius: 999px; padding: 2px 8px; border: 1px solid; background: var(--aob-surface); }
.aob-badge-open { color: var(--aob-danger); border-color: var(--aob-danger); }
.aob-badge-resolved { color: var(--aob-ink-muted); border-color: var(--aob-line-strong); }

.aob-btn { border: 1px solid var(--aob-ink-faint); border-radius: 8px; background: var(--aob-surface); color: var(--aob-ink);
  font: inherit; font-size: 13px; padding: 7px 12px; cursor: pointer; min-height: 44px; min-width: 44px;
  box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; }
.aob-btn:hover { background: var(--aob-surface-2); }
.aob-btn:disabled { color: var(--aob-ink-faint); cursor: default; }
.aob-btn:focus-visible { outline: 2px solid var(--aob-accent); outline-offset: 2px; }
.aob-btn-primary { border-color: transparent; background: var(--aob-accent); color: var(--aob-on-accent); font-weight: 600; }
.aob-btn-primary:hover { background: var(--aob-accent-strong); }
.aob-btn-primary:disabled { background: var(--aob-ink-faint); color: var(--aob-on-accent); }

.aob-empty { font-size: 12px; color: var(--aob-ink-faint); text-align: center; padding: 20px 0; }

.aob-detail { display: flex; flex-direction: column; gap: 14px; }
.aob-detail-head { display: flex; align-items: flex-start; gap: 10px; }
.aob-detail-title { font-size: 14px; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; margin: 0; flex: 1; }
.aob-detail-h { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em;
  color: var(--aob-ink-muted); margin: 0 0 4px; }
.aob-pre { white-space: pre-wrap; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px; line-height: 1.5; color: var(--aob-ink); background: var(--aob-surface-2); border: 1px solid var(--aob-line);
  border-radius: 8px; padding: 10px 12px; margin: 0; max-height: 320px; overflow-y: auto; }
.aob-kv { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; font-size: 12px; color: var(--aob-ink);
  overflow-wrap: anywhere; margin: 0; }
.aob-kv dt { color: var(--aob-ink-muted); font-weight: 600; }
.aob-kv dd { margin: 0; }
.aob-detail-actions { display: flex; gap: 8px; flex-wrap: wrap; }

@media (forced-colors: active) {
  .aob-badge-open { forced-color-adjust: none; border: 1px solid CanvasText; }
}
`;

function injectStyles(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS_TEXT;
  document.head.appendChild(style);
}

export function AdminStyles(): ReactElement | null {
  if (!HOISTED_STYLES) return null;
  return (
    <style href={STYLE_ID} precedence="medium">
      {CSS_TEXT}
    </style>
  );
}

export function useAdminStyles(): void {
  useEffect(() => {
    if (!HOISTED_STYLES) injectStyles();
  }, []);
}

export { CSS_TEXT };
