/**
 * THE QUEUE'S LOOK (social 0.2). Plain class names prefixed `social-`, every
 * colour and radius from a `--social-*` variable: the app's Tailwind never
 * scans node_modules, so a package screen that leaned on utility classes
 * would arrive unstyled.
 *
 * COLOURS COME FROM THE APP'S THEME. Each `--social-*` token reads the app's
 * own token first (`--color-surface`, `--color-ink`, … — the names
 * create-app's globals.css defines, light and dark) and falls back to a light
 * or dark value of its own under `prefers-color-scheme`, so a host with no
 * tokens still gets both themes. An app with other names sets the
 * `--social-*` variables on a wrapper. A surface always sets its background
 * AND its text colour together — never a fixed background over an inherited
 * text colour, which is how white-on-white happens in dark mode.
 *
 * Every screen renders <SocialStyles /> itself (once is enough; twice is
 * harmless), so an app imports nothing to get it.
 *
 * MOBILE FIRST (social 0.2, from Almanac: the founder works the queue on a
 * phone): one column, every button and tab at least 44 px tall, inputs at
 * 16 px so iOS doesn't zoom on focus, and only the tabs and the image strips
 * scroll sideways, inside their card; the page itself never does.
 */
export const socialCss = `
.social {
  --_ink: var(--social-ink, var(--color-ink, #14181f));
  --_muted: var(--social-muted, var(--color-ink-muted, #5b6472));
  --_surface: var(--social-surface, var(--color-surface, #ffffff));
  --_canvas: var(--social-canvas, var(--color-canvas, #f5f6f8));
  --_line: var(--social-line, var(--color-line, #dfe3e8));
  --_accent: var(--social-accent, var(--color-accent, #1e3a5f));
  --_accent-ink: var(--social-accent-ink, var(--color-surface, #ffffff));
  /* The accent as words on the surface (social 0.10.1): links, the folding summaries, a preview's tags. An app whose
     accent is too light to read as text (a brand green) sets a darker one here; none: the accent. */
  --_accent-text: var(--social-accent-text, var(--social-accent, var(--color-accent, #1e3a5f)));
  --_ok: var(--social-ok, var(--color-ok, #1c6b3a));
  --_ok-soft: var(--social-ok-soft, var(--color-ok-soft, #dff1e5));
  --_warn: var(--social-warn, var(--color-warn, #8a5a00));
  --_warn-soft: var(--social-warn-soft, var(--color-warn-soft, #f9efd6));
  --_danger: var(--social-danger, var(--color-danger, #a3302a));
  --_radius: var(--social-radius, var(--radius-card, 10px));
  --_mono: var(--social-mono, var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace));
  --_pad: 14px;
  min-width: 0;
  color: var(--_ink);
  font-size: 14px;
  line-height: 1.5;
  /* A long link (a tagged first comment) breaks rather than pushing a phone's page sideways. */
  overflow-wrap: anywhere;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  .social {
    color-scheme: dark;
    --_ink: var(--social-ink, var(--color-ink, #e8edf1));
    --_muted: var(--social-muted, var(--color-ink-muted, #93a2ae));
    --_surface: var(--social-surface, var(--color-surface, #12181d));
    --_canvas: var(--social-canvas, var(--color-canvas, #0b0f13));
    --_line: var(--social-line, var(--color-line, #232d35));
    --_accent: var(--social-accent, var(--color-accent, #45c4ad));
    --_accent-ink: var(--social-accent-ink, var(--color-surface, #12181d));
    --_accent-text: var(--social-accent-text, var(--social-accent, var(--color-accent, #45c4ad)));
    --_ok: var(--social-ok, var(--color-ok, #56c586));
    --_ok-soft: var(--social-ok-soft, var(--color-ok-soft, #10301d));
    --_warn: var(--social-warn, var(--color-warn, #cfa14e));
    --_warn-soft: var(--social-warn-soft, var(--color-warn-soft, #32270f));
    --_danger: var(--social-danger, var(--color-danger, #e08272));
  }
}

.social-queue {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 860px;
}

/* ---- One post ---------------------------------------------------------- */

.social-post {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: var(--_pad);
  border: 1px solid var(--_line);
  border-radius: var(--_radius);
  background: var(--_surface);
}

.social-post-head {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.social-post-meta,
.social-post-title {
  margin: 0;
  color: var(--_muted);
  font-size: 13px;
  overflow-wrap: anywhere;
}

.social-post-kind {
  color: var(--_ink);
  font-weight: 600;
}

.social-post-hook {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.social-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
}

/* The Look picker (social 0.6): a 44px select beside its label, and (0.7) the switch's button after it. */
.social-look-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
.social-look { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.social-look label { font-weight: 600; color: var(--_ink); }
.social-select { min-height: 44px; min-width: 12rem; max-width: 100%; padding: 0 12px; border: 1px solid var(--_line); border-radius: var(--_radius); background: var(--_surface); color: var(--_ink); font: inherit; }
.social-select:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }

.social-post-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

/* Each different set of images once: the square card, the carousels. */
.social-sets {
  display: flex;
  gap: 10px;
  margin: 0 calc(var(--_pad) * -1);
  padding: 0 var(--_pad) 4px;
  overflow-x: auto;
  list-style: none;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
}

.social-set {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 4px;
  width: 148px;
  color: var(--_muted);
  font-size: 12px;
  line-height: 1.35;
  scroll-snap-align: start;
}

.social-set img,
.social-image img {
  display: block;
  width: 100%;
  height: auto;
  border: 1px solid var(--_line);
  border-radius: calc(var(--_radius) - 2px);
}

/* ---- Platform tabs ----------------------------------------------------- */

.social-tabs {
  display: flex;
  gap: 6px;
  margin: 0 calc(var(--_pad) * -1);
  padding: 2px var(--_pad) 4px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
  scrollbar-width: thin;
}

.social-tab {
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 7px;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--_line);
  border-radius: 999px;
  background: var(--_surface);
  color: var(--_ink);
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  scroll-snap-align: start;
}

.social-tab[aria-selected="true"] {
  border-color: var(--_accent);
  box-shadow: inset 0 0 0 1px var(--_accent);
  font-weight: 600;
}

.social-tab-mark {
  flex: 0 0 auto;
  width: 9px;
  height: 9px;
  border: 1.5px solid var(--_muted);
  border-radius: 50%;
}

.social-tab[data-status="approved"] .social-tab-mark {
  border-color: var(--_ok);
  background: var(--_ok);
}

.social-tab[data-status="posted"] .social-tab-mark {
  border-color: var(--_accent);
  background: var(--_accent);
}

.social-tab[data-status="skipped"] .social-tab-mark,
.social-tab[data-status="expired"] .social-tab-mark {
  border-style: dashed;
}

.social-tab[data-status="skipped"],
.social-tab[data-status="expired"] {
  color: var(--_muted);
}

.social-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding-top: 12px;
  border-top: 1px solid var(--_line);
}

.social-panel-head {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

/* Read by a screen reader, not shown. */
.social-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ---- Chips --------------------------------------------------------------- */

.social-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 9px;
  border: 1px solid var(--_line);
  border-radius: 999px;
  color: var(--_muted);
  font-size: 12px;
}

.social-chip[data-status="approved"] {
  border-color: transparent;
  background: var(--_ok-soft);
  color: var(--_ok);
}

/* Small words on the accent (social 0.11.1): the accent-text shade behind them, readable where the accent is a light brand color. */
.social-chip[data-status="posted"] {
  border-color: transparent;
  background: var(--_accent-text);
  color: var(--_accent-ink);
}

.social-chip[data-status="expired"],
.social-chip[data-writer="template"] {
  border-color: transparent;
  background: var(--_warn-soft);
  color: var(--_warn);
}

.social-chip[data-status="skipped"] {
  border-style: dashed;
}

/* ---- A platform's draft --------------------------------------------------- */

.social-text {
  box-sizing: border-box;
  width: 100%;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--_line);
  border-radius: calc(var(--_radius) - 2px);
  background: var(--_canvas);
  color: var(--_ink);
  /* 16px: iOS zooms the page into any field set smaller. */
  font: 16px/1.5 var(--_mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  resize: vertical;
}

.social-text-done {
  font-size: 14px;
}

.social-count,
.social-note,
.social-link,
.social-posted,
.social-empty {
  margin: 0;
  color: var(--_muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.social-empty {
  font-size: 14px;
}

.social-count {
  font-variant-numeric: tabular-nums;
}

.social-count[data-over] {
  color: var(--_danger);
  font-weight: 600;
}

.social-post a,
.social-compose a {
  color: var(--_accent-text);
}

/* A platform's images in posting order: small, a strip that scrolls sideways for a carousel. */
.social-images {
  display: flex;
  gap: 8px;
  margin: 0;
  padding: 0 0 4px;
  overflow-x: auto;
  list-style: none;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
}

.social-image {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 4px;
  width: 96px;
  color: var(--_muted);
  font-size: 12px;
  scroll-snap-align: start;
}

.social-hook {
  color: var(--_ink);
  font-size: 14px;
  font-weight: 600;
}

.social-comment,
.social-posted-form {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
}

.social-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  color: var(--_muted);
  font-size: 12px;
}

/* Beside a button (the first comment, the posted link) a field takes the row's room, and wraps under it on a phone. */
.social-comment .social-field,
.social-posted-form .social-field {
  flex: 1 1 220px;
}

.social-field input,
.social-hook-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--_line);
  border-radius: calc(var(--_radius) - 2px);
  background: var(--_surface);
  color: var(--_ink);
  font: inherit;
  font-size: 16px;
}

.social-hook-input {
  resize: none;
  line-height: 1.35;
}

.social-field input[aria-invalid],
.social-hook-input[aria-invalid] {
  border-color: var(--_danger);
}

.social-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* ---- Buttons --------------------------------------------------------------- */

.social-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--_line);
  border-radius: calc(var(--_radius) - 2px);
  background: var(--_surface);
  color: var(--_ink);
  font: inherit;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
  touch-action: manipulation;
}

.social-button:hover {
  border-color: var(--_muted);
}

.social-button:disabled {
  cursor: default;
  opacity: 0.55;
}

.social-button-primary {
  border-color: var(--_accent);
  background: var(--_accent);
  color: var(--_accent-ink);
}

.social-button-primary:hover {
  border-color: var(--_accent);
  filter: brightness(1.1);
}

.social-button-quiet {
  border-color: transparent;
  background: transparent;
  color: var(--_muted);
}

.social-tab:focus-visible,
.social-button:focus-visible,
.social-field input:focus-visible,
.social-hook-input:focus-visible,
.social-text:focus-visible {
  outline: 2px solid var(--_accent);
  outline-offset: 2px;
}

/* On a phone the post's main button takes the row. */
@media (max-width: 479px) {
  .social-post-actions .social-button-primary {
    flex: 1 1 100%;
  }
}

/* ---- Writing a post from your own facts -------------------------------------- */

.social-group-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.social-compose {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: var(--_pad);
  border: 1px solid var(--_line);
  border-radius: var(--_radius);
  background: var(--_surface);
}

.social-error {
  margin: 0;
  color: var(--_danger);
  font-size: 13px;
}


/* The package page (PostsAdmin) and the card formats (CardFormats). */
/* The whole page paints its own ground, so its titles never sit on a host's background of the other theme. */
.social-admin { display: flex; flex-direction: column; gap: 32px; padding: 16px; border-radius: var(--_radius); background: var(--_canvas); color: var(--_ink); }
/* A person's own photo or video (social 0.8): the upload button and what it says, then a plain warning when its shape isn't the platform's. */
.social-media-row { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }
.social-own-media { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.social-own-media .social-note, .social-own-media .social-warning, .social-own-media .social-error { flex: 1 1 100%; }
.social-own { display: flex; flex-direction: column; gap: 6px; margin: 0; }
.social-warning { margin: 0; padding: 8px 10px; border-radius: calc(var(--_radius) - 2px); background: var(--_warn-soft); color: var(--_warn); font-size: 13px; }
.social-set video { display: block; width: 100%; height: auto; border: 1px solid var(--_line); border-radius: calc(var(--_radius) - 2px); background: #000; }
/* A made video: its preview, then what to do with it. */
.social-video-made { display: flex; flex-direction: column; gap: 10px; width: 100%; }
/* The clip's own shape (social 0.5: 9:16, 4:5 or 1:1), from its width and height attributes. */
.social-video { display: block; width: 220px; max-width: 100%; height: auto; border-radius: var(--_radius); background: #000; }
/* A plain link (the posting session's) in the theme's accent, not the browser's blue. */
.social a { color: var(--_accent-text); }
.social-section { display: flex; flex-direction: column; gap: 12px; }
.social-section-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px 12px; }
.social-section-title { margin: 0; font-size: 16px; font-weight: 600; color: var(--_ink); }
.social-section-hint { margin: 0; max-width: 72ch; color: var(--_muted); font-size: 13px; }
.social-formats { display: flex; flex-direction: column; gap: 24px; }
.social-formats > summary { cursor: pointer; font-weight: 600; color: var(--_accent-text); }
.social-format-set { display: flex; flex-direction: column; gap: 6px; }
.social-format-images { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 16px; margin: 0; padding: 0; list-style: none; }
.social-format-images li { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--_muted); font-variant-numeric: tabular-nums; }
.social-format-images img { display: block; height: auto; border: 1px solid var(--_line); border-radius: calc(var(--_radius) - 2px); }
.social-sample-chip { margin-left: 6px; padding: 1px 8px; border: 1px solid var(--_line); border-radius: 999px; color: var(--_muted); font-size: 12px; font-weight: 500; }

/* The image viewer (./viewer.tsx, social 0.5): a native modal dialog, the panel in it. */
.social-viewer {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  height: 100%;
  max-height: 100%;
  margin: 0;
  padding: 16px;
  border: 0;
  background: transparent;
  color: var(--_ink);
}

.social-viewer[open] {
  display: flex;
  align-items: center;
  justify-content: center;
}

.social-viewer::backdrop {
  background: rgba(10, 12, 16, 0.72);
}

.social-viewer-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-sizing: border-box;
  width: min(1200px, 100%);
  max-height: 100%;
  padding: 12px 14px 14px;
  border-radius: var(--_radius);
  background: var(--_surface);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.35);
}

.social-viewer-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.social-viewer-title {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.social-viewer-label {
  color: var(--_muted);
  font-size: 14px;
  font-weight: 500;
}

.social-viewer-modes {
  display: inline-flex;
  gap: 6px;
}

.social-viewer-modes .social-button[aria-pressed="true"] {
  border-color: var(--_accent);
  box-shadow: inset 0 0 0 1px var(--_accent);
}

.social-viewer-close,
.social-viewer-step {
  width: 44px;
  padding: 0;
  font-size: 22px;
  line-height: 1;
}

.social-viewer-stage {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-items: center;
  gap: 10px;
  min-height: 0;
}

.social-viewer-stage[data-steps] {
  grid-template-columns: auto minmax(0, 1fr) auto;
}

.social-viewer-stage img {
  display: block;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: calc(100dvh - 160px);
  border-radius: 8px;
  background: var(--_canvas);
}

.social-viewer-strip {
  display: flex;
  gap: 12px;
  margin: 0;
  padding: 0 0 8px;
  overflow-x: auto;
  list-style: none;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
}

.social-viewer-strip li {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 6px;
  color: var(--_muted);
  font-size: 13px;
  scroll-snap-align: start;
}

.social-viewer-pick {
  display: block;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: none;
  cursor: zoom-in;
}

.social-viewer-pick:focus-visible {
  outline: 2px solid var(--_accent);
  outline-offset: 2px;
}

.social-viewer-strip img {
  display: block;
  width: auto;
  height: min(calc(100dvh - 190px), 720px);
  border-radius: 8px;
  background: var(--_canvas);
}

@media (max-width: 640px) {
  .social-viewer {
    padding: 8px;
  }

  .social-viewer-stage img {
    max-height: calc(100dvh - 200px);
  }

  .social-viewer-strip img {
    height: min(52dvh, 420px);
  }
}

/* ---- The post builder (social 0.9) ------------------------------------------ */

/* The editor and its checklist beside the phone preview where the panel is wide enough (its own width, not the page's); one column on a phone. */
.social-panel { container-type: inline-size; }
.social-builder { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; align-items: start; }
.social-builder-edit { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
@container (min-width: 640px) {
  .social-builder { grid-template-columns: minmax(0, 1fr) 272px; }
}

/* Where a draft stands: Draft → Ready → Posted, the step it's at marked. */
.social-steps { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; margin: 0; padding: 0; list-style: none; color: var(--_muted); font-size: 12px; }
.social-steps li { display: inline-flex; align-items: center; gap: 4px; }
.social-steps-name { padding: 1px 9px; border: 1px solid transparent; border-radius: 999px; }
.social-steps li[data-done] .social-steps-name { color: var(--_ink); }
.social-steps li[aria-current="step"] .social-steps-name { border-color: var(--_line); color: var(--_ink); font-weight: 600; }
.social-steps li[aria-current="step"][data-status="approved"] .social-steps-name { border-color: transparent; background: var(--_ok-soft); color: var(--_ok); }
.social-steps li[aria-current="step"][data-status="posted"] .social-steps-name { border-color: transparent; background: var(--_accent-text); color: var(--_accent-ink); }

/* The caption checklist: a line a check, its mark drawn (fine, a tip, worth a look). */
.social-checklist { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px solid var(--_line); border-radius: calc(var(--_radius) - 2px); background: var(--_canvas); color: var(--_ink); }
.social-checklist-title { margin: 0; color: var(--_ink); font-size: 13px; font-weight: 600; }
.social-checklist-sub { color: var(--_muted); font-weight: 400; }
.social-checklist ul { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
.social-checklist li { display: flex; align-items: flex-start; gap: 8px; color: var(--_muted); font-size: 13px; line-height: 1.45; }
.social-checklist strong { color: var(--_ink); font-weight: 600; }
.social-check-mark { display: inline-grid; flex: none; place-items: center; width: 18px; height: 18px; margin-top: 1px; border-radius: 50%; background: var(--_line); color: var(--_ink); font-size: 11px; font-weight: 700; line-height: 1; }
.social-checklist li[data-level="ok"] .social-check-mark { background: var(--_ok-soft); color: var(--_ok); }
.social-checklist li[data-level="warn"] .social-check-mark { background: var(--_warn-soft); color: var(--_warn); }

/* The phone preview: a plain mock in the theme's own colors (a feed's chrome, drawn), the bezel fixed. */
.social-preview { min-width: 0; }
.social-preview > summary,
.social-dev > summary { padding: 11px 0; cursor: pointer; color: var(--_accent-text); font-weight: 600; }
.social-dev > summary { color: var(--_muted); font-size: 13px; font-weight: 500; }
.social-preview > summary:focus-visible,
.social-dev > summary:focus-visible,
.social-formats > summary:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
.social-phone { display: flex; flex-direction: column; gap: 8px; width: 100%; max-width: 272px; margin: 0 auto; }
.social-phone-notch { display: block; width: 56px; height: 5px; margin: 0 auto -2px; border-radius: 3px; background: var(--_line); }
.social-phone-screen { position: relative; box-sizing: border-box; overflow: hidden; border: 7px solid #15181d; border-radius: 28px; background: var(--_surface); box-shadow: 0 0 0 1px var(--_line); color: var(--_ink); font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.social-phone-head { display: flex; align-items: center; gap: 8px; padding: 9px 10px; }
.social-phone-avatar { display: inline-grid; flex: none; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--_accent); color: var(--_accent-ink); font-size: 12px; font-weight: 700; }
.social-phone-who { display: flex; flex-direction: column; min-width: 0; line-height: 1.2; }
.social-phone-name { color: inherit; font-weight: 600; }
.social-phone-sub { color: var(--_muted); font-size: 11px; }
.social-phone-media { position: relative; width: 100%; overflow: hidden; background: #000; }
.social-phone-media img,
.social-phone-media video { display: block; width: 100%; height: 100%; object-fit: cover; }
.social-phone-count { position: absolute; top: 8px; right: 8px; padding: 1px 7px; border-radius: 999px; background: rgba(0, 0, 0, 0.62); color: #fff; font-size: 11px; }
.social-phone-icons { position: relative; display: flex; align-items: center; gap: 12px; padding: 8px 10px 2px; }
.social-phone-spacer { flex: 1; }
.social-phone-dots { position: absolute; left: 50%; display: inline-flex; gap: 3px; transform: translateX(-50%); }
.social-phone-dots span { width: 5px; height: 5px; border-radius: 50%; background: var(--_line); }
.social-phone-dots span[data-on] { background: var(--_accent); }
.social-phone-caption { margin: 0; padding: 4px 10px 10px; white-space: pre-wrap; overflow-wrap: anywhere; }
.social-phone-title { margin: 0; padding: 0 10px 4px; font-weight: 700; overflow-wrap: anywhere; }
.social-phone-more { color: var(--_muted); white-space: nowrap; }
.social-phone-tag { color: var(--_accent-text); }
.social-phone-buttons { display: flex; justify-content: space-around; padding: 7px 4px; border-top: 1px solid var(--_line); color: var(--_muted); font-size: 12px; font-weight: 600; }
.social-phone-comment { margin: 0 10px 10px; padding: 6px 10px; border-radius: 14px; background: var(--_canvas); font-size: 12px; overflow-wrap: anywhere; }
.social-phone[data-layout="card"] .social-phone-caption { padding: 0 10px 8px; }
/* TikTok's 9:16: the caption over the bottom of the video, the icons down the right, white on a dark fade. */
.social-phone-full { position: relative; background: #000; color: #fff; }
.social-phone-rail { position: absolute; right: 6px; bottom: 76px; display: flex; flex-direction: column; align-items: center; gap: 14px; color: #fff; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.6)); }
.social-phone-rail .social-phone-avatar { border: 2px solid #fff; }
.social-phone-overlay { position: absolute; right: 0; bottom: 0; left: 0; padding: 56px 50px 12px 10px; background: linear-gradient(to bottom, rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.8)); color: #fff; }
.social-phone-overlay .social-phone-caption { padding: 2px 0 0; }
.social-phone-overlay .social-phone-tag { color: #fff; font-weight: 600; }
.social-phone-overlay .social-phone-more { color: rgba(255, 255, 255, 0.85); font-weight: 600; }

/* A post just written here: marked New, and outlined when "Jump to it" brings it into view. */
.social-chip-new { margin-right: 6px; border-color: transparent; background: var(--_accent); color: var(--_accent-ink); font-weight: 600; }
.social-post[data-fresh] { border-color: var(--_accent); box-shadow: 0 0 0 1px var(--_accent); }
.social-post:focus-visible { outline: 2px solid var(--_accent); outline-offset: 3px; }
@media (prefers-reduced-motion: no-preference) {
  .social-post[data-fresh] { animation: social-fresh 1.4s ease-out 1; }
  @keyframes social-fresh { from { box-shadow: 0 0 0 6px var(--_accent); } }
}

/* "Jump to it" beside "Written.", and keeping a made video: what it says under its button. */
.social-compose-done { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.social-keep { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.social-keep .social-note,
.social-keep .social-error,
.social-keep .social-warning { flex: 1 1 100%; }
.social-note-strong { color: var(--_ink); font-weight: 500; }
.social-dev { font-size: 13px; }

/* Social 0.10: the platform filter, "Change day", the calendar and the Instagram grid. */
.social-filter { margin: 0 0 16px; padding: var(--_pad); border: 1px solid var(--_line); border-radius: var(--_radius); background: var(--_surface); color: var(--_ink); }
.social-filter legend { padding: 0 4px; font-weight: 600; }
.social-filter-options { display: flex; flex-wrap: wrap; gap: 8px; }
.social-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--_line);
  border-radius: 999px;
  background: var(--_surface);
  color: var(--_ink);
  cursor: pointer;
  touch-action: manipulation;
}
.social-check[data-on] { border-color: var(--_accent); }
.social-check input { width: 18px; height: 18px; margin: 0; accent-color: var(--_accent); }
.social-check:has(input:disabled) { cursor: default; }
.social-check:focus-within { outline: 2px solid var(--_accent); outline-offset: 2px; }
.social-check-wide { display: flex; margin-top: 10px; border-radius: calc(var(--_radius) - 2px); }

.social-move { margin-top: 8px; }
.social-move summary { display: inline-flex; align-items: center; min-height: 44px; color: var(--_accent-text); font-weight: 500; cursor: pointer; }
.social-move summary:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
.social-move-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 12px; }
.social-move-row .social-field { flex: 0 1 220px; }

.social-cal { container-type: inline-size; }
.social-cal-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; margin-bottom: 12px; }
.social-cal-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.social-cal-nav .social-button { min-width: 44px; padding: 0 12px; }
.social-cal-title { margin: 0 0 0 4px; font-weight: 600; color: var(--_ink); }
.social-cal-views { display: inline-flex; gap: 0; }
.social-cal-views .social-button { border-radius: 0; }
.social-cal-views .social-button:first-child { border-radius: calc(var(--_radius) - 2px) 0 0 calc(var(--_radius) - 2px); }
.social-cal-views .social-button:last-child { border-radius: 0 calc(var(--_radius) - 2px) calc(var(--_radius) - 2px) 0; border-left: 0; }
.social-cal-views .social-button[aria-pressed="true"] { border-color: var(--_accent); background: var(--_accent); color: var(--_accent-ink); }
.social-cal-date-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin: 0 0 6px; font-size: 13px; font-weight: 600; color: var(--_ink); }
.social-cal-date-head .social-chip-new { margin: 0; white-space: nowrap; }
.social-admin + .social-admin { margin-top: 24px; }
.social-cal-week { display: grid; grid-template-columns: 1fr; gap: 8px; margin: 0; padding: 0; list-style: none; }
@container (min-width: 760px) {
  .social-cal-week { grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; }
  .social-cal-day { min-height: 160px; }
}
.social-cal-day { box-sizing: border-box; min-width: 0; padding: 8px; border: 1px solid var(--_line); border-radius: var(--_radius); background: var(--_surface); color: var(--_ink); }
.social-cal-day[data-today] { border-color: var(--_accent); box-shadow: inset 0 0 0 1px var(--_accent); }
.social-cal-day[data-past] { background: var(--_canvas); }
.social-cal-day[data-over],
.social-cal-cell[data-over] { outline: 2px dashed var(--_accent); outline-offset: -2px; }
.social-cal-day[data-refused],
.social-cal-cell[data-refused] { outline-color: var(--_danger); }
.social-cal-notice { margin: 0 0 10px; }
.social-cal-posts { display: flex; flex-direction: column; gap: 6px; margin: 0 0 6px; padding: 0; list-style: none; }
.social-cal-post {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 6px;
  border: 1px solid var(--_line);
  border-radius: calc(var(--_radius) - 2px);
  background: var(--_surface);
  color: var(--_ink);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}
div.social-cal-post { cursor: default; flex-wrap: wrap; }
.social-cal-post:not([data-open]) { background: var(--_canvas); color: var(--_muted); }
.social-cal-post[draggable="true"] { cursor: grab; }
.social-cal-post:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
.social-cal-body { display: flex; gap: 8px; min-width: 0; }
.social-cal-thumb { flex: 0 0 auto; width: 36px; height: 36px; border-radius: 4px; object-fit: cover; background: var(--_canvas); }
.social-cal-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.social-cal-hook { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-height: 1.35; }
.social-cal-marks { display: flex; flex-wrap: wrap; gap: 3px; }
.social-cal-mark { padding: 0 4px; border: 1px solid var(--_line); border-radius: 4px; color: var(--_muted); font-size: 10px; font-weight: 600; line-height: 16px; }
.social-cal-mark[data-status="approved"] { border-color: transparent; background: var(--_ok-soft); color: var(--_ok); }
.social-cal-mark[data-status="posted"] { border-color: transparent; background: var(--_accent-text); color: var(--_accent-ink); }
.social-cal-mark[data-status="skipped"],
.social-cal-mark[data-status="expired"] { border-style: dashed; }
.social-cal-link { display: inline-flex; align-items: center; min-height: 44px; color: var(--_accent-text); font-size: 12px; }
.social-cal-plan {
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  min-height: 44px;
  padding: 0 8px;
  border: 1px dashed var(--_line);
  border-radius: calc(var(--_radius) - 2px);
  background: transparent;
  color: var(--_muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  touch-action: manipulation;
}
.social-cal-plan:hover { color: var(--_ink); border-color: var(--_accent); }
.social-cal-plan:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
.social-cal-month { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 3px; }
.social-cal-month th { padding: 2px 0; color: var(--_muted); font-size: 11px; font-weight: 600; text-align: center; }
.social-cal-cell { min-width: 0; padding: 2px; vertical-align: top; border: 1px solid var(--_line); border-radius: 6px; background: var(--_surface); color: var(--_ink); }
.social-cal-cell[data-other] { background: var(--_canvas); color: var(--_muted); }
.social-cal-cell[data-today] { border-color: var(--_accent); }
.social-cal-date {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  touch-action: manipulation;
}
.social-cal-date[aria-pressed="true"] { background: var(--_accent); color: var(--_accent-ink); }
.social-cal-date:focus-visible { outline: 2px solid var(--_accent); outline-offset: 1px; }
.social-cal-count { min-width: 16px; padding: 0 4px; border-radius: 999px; background: var(--_ok-soft); color: var(--_ok); font-size: 10px; font-weight: 600; line-height: 16px; }
.social-cal-date[aria-pressed="true"] .social-cal-count { background: var(--_accent-ink); color: var(--_accent-text); }
.social-cal-wide { display: none; }
@container (min-width: 760px) {
  .social-cal-wide { display: flex; margin: 4px 0 0; }
  .social-cal-wide .social-cal-post { min-height: 32px; padding: 4px; }
  .social-cal-wide .social-cal-marks { display: none; }
  .social-cal-count { display: none; }
}
/*
 * Social 0.13: a month on a phone (the calendar under 480 px wide). The cells give up their border and padding
 * (the line is drawn inside them, where it takes no room) and sit 2 px apart, so each date is at least 40 px wide
 * from a 296 px calendar (a 360 px phone) and 44 px on a 326 px one (an iPhone 14); 0.12's was 37 px there.
 */
@container (max-width: 479px) {
  .social-cal-month { border-spacing: 2px; }
  .social-cal-cell { padding: 0; border: 0; box-shadow: inset 0 0 0 1px var(--_line); }
  .social-cal-cell[data-today] { box-shadow: inset 0 0 0 1px var(--_accent); }
}
.social-cal-picked { margin-top: 12px; padding: var(--_pad); border: 1px solid var(--_line); border-radius: var(--_radius); background: var(--_surface); color: var(--_ink); }

.social-grid-wrap { margin-top: 16px; }
.social-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px; max-width: 420px; margin: 8px 0 0; padding: 0; list-style: none; }
.social-grid-tile { position: relative; min-width: 0; aspect-ratio: 3 / 4; overflow: hidden; background: var(--_canvas); }
.social-grid-tile > button,
.social-grid-tile > div { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.social-grid-tile > div { cursor: default; }
.social-grid-tile > button:focus-visible { outline: 2px solid var(--_accent); outline-offset: -2px; }
.social-grid-tile img,
.social-grid-tile video { display: block; width: 100%; height: 100%; object-fit: cover; }
.social-grid-tile:not([data-planned]) img,
.social-grid-tile:not([data-planned]) video { opacity: 0.75; }
.social-grid-words { display: flex; align-items: center; justify-content: center; height: 100%; padding: 6px; font-size: 11px; text-align: center; }
.social-grid-tag { position: absolute; left: 4px; bottom: 4px; padding: 0 5px; border-radius: 4px; background: rgba(0, 0, 0, 0.7); color: #fff; font-size: 10px; line-height: 16px; }

/* Social 0.11: how a post did. The site's own numbers on a posted card, the platform's typed in, and What worked. */
.social-results { margin-top: 10px; padding: 10px 12px; border: 1px solid var(--_line); border-radius: calc(var(--_radius) - 2px); background: var(--_canvas); color: var(--_ink); }
.social-results-title { margin: 0 0 6px; font-size: 13px; font-weight: 600; color: var(--_ink); }
.social-results-list { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; }
.social-results-item { display: flex; flex-direction: column; min-width: 0; }
.social-results-item dt { color: var(--_muted); font-size: 12px; }
.social-results-item dd { margin: 0; font-size: 18px; font-weight: 600; color: var(--_ink); }
.social-results-item dd .social-note { display: block; font-size: 12px; font-weight: 400; }
.social-numbers { margin-top: 12px; padding: 0 12px; border: 1px solid var(--_line); border-radius: calc(var(--_radius) - 2px); background: var(--_surface); color: var(--_ink); }
.social-numbers > summary { display: flex; align-items: center; min-height: 44px; cursor: pointer; font-weight: 600; color: var(--_accent-text); }
.social-numbers > summary:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
.social-numbers-form { display: flex; flex-direction: column; gap: 10px; padding-bottom: 12px; }
.social-numbers-times { display: flex; flex-wrap: wrap; gap: 8px; }
.social-numbers-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px 12px; }
.social-worked { container-type: inline-size; }
.social-worked-orders { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.social-worked-list { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.social-worked-row { padding: var(--_pad); border: 1px solid var(--_line); border-radius: var(--_radius); background: var(--_surface); color: var(--_ink); }
.social-worked-hook { display: block; margin: 2px 0 6px; padding: 0; border: 0; background: transparent; color: var(--_ink); font: inherit; font-weight: 600; text-align: left; }
button.social-worked-hook { min-height: 44px; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
button.social-worked-hook:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
.social-worked-site { margin: 0 0 6px; font-weight: 500; }
.social-worked-platforms { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: 13px; }
.social-worked-platform { font-weight: 600; }
`;

/** The queue's styles, once per page (each screen renders it). */
export function SocialStyles() {
  return <style data-adminigloo-social="">{socialCss}</style>;
}
