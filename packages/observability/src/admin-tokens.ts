/**
 * `./admin`'s palette, as data — the same shape `@adminigloo/feedback`'s
 * `board-tokens.ts` uses for its board, so a host that already bridges one
 * package's tokens onto its own design system knows the pattern for this one.
 * `admin.tsx` builds its injected CSS from these two maps; `__tests__/admin-tokens.test.ts`
 * measures every pair the stylesheet actually puts text (or a control's edge)
 * on, so a colour that drops below WCAG AA fails a test instead of shipping.
 *
 * Hosts re-theme by setting the CSS custom properties (`--aob-<name>`) on
 * `.aob-root`; see the package README.
 */
export interface AdminPalette {
  surface: string;
  "surface-2": string;
  ink: string;
  "ink-muted": string;
  "ink-faint": string;
  line: string;
  "line-strong": string;
  accent: string;
  "accent-strong": string;
  "accent-soft": string;
  danger: string;
  "on-accent": string;
}

export const LIGHT_PALETTE: AdminPalette = {
  surface: "#ffffff",
  "surface-2": "#f5f7f9",
  ink: "#0e161c",
  "ink-muted": "#55636f",
  "ink-faint": "#66737d",
  line: "#e1e7ec",
  "line-strong": "#c3ced7",
  accent: "#0f766e",
  "accent-strong": "#0c5f59",
  "accent-soft": "#d9efec",
  danger: "#a02e21",
  "on-accent": "#ffffff",
};

export const DARK_PALETTE: AdminPalette = {
  surface: "#161d23",
  "surface-2": "#0f1418",
  ink: "#e8edf1",
  "ink-muted": "#93a2ae",
  "ink-faint": "#7b8a96",
  line: "#29343d",
  "line-strong": "#3c4a55",
  accent: "#45c4ad",
  "accent-strong": "#6cd6c3",
  "accent-soft": "#113029",
  danger: "#e08272",
  "on-accent": "#0e161c",
};

/** `--aob-surface: #ffffff; …` — one declaration per palette entry. */
export function paletteDeclarations(palette: AdminPalette): string {
  return (Object.keys(palette) as (keyof AdminPalette)[])
    .map((name) => `--aob-${name}: ${palette[name]};`)
    .join(" ");
}

/**
 * Text and control-edge pairs the stylesheet really uses: [foreground,
 * background, minimum ratio, where]. Text is 4.5:1 (WCAG 1.4.3); a control's
 * boundary or a status badge's edge is 3:1 (1.4.11).
 */
export const CONTRAST_PAIRS: ReadonlyArray<
  readonly [keyof AdminPalette, keyof AdminPalette, number, string]
> = [
  ["ink", "surface", 4.5, "row message, detail text"],
  ["ink-muted", "surface", 4.5, "meta: source, occurrences, timestamps"],
  ["ink-faint", "surface", 4.5, "fingerprint, empty state"],
  ["ink-muted", "surface-2", 4.5, "column headers, context keys"],
  ["accent", "surface", 4.5, "Resolve / Reopen link-style controls"],
  ["on-accent", "accent", 4.5, "Resolve button fill"],
  ["danger", "surface", 4.5, "open status badge"],
  ["ink", "accent-soft", 4.5, "selected row text"],
  ["ink-muted", "accent-soft", 4.5, "selected row meta"],
  ["ink-faint", "surface", 3, "row and table edges"],
  ["ink-faint", "surface", 3, "select and input edges"],
  ["accent", "surface", 3, "focus ring"],
];

function channel(hex: string, at: number): number {
  const value = parseInt(hex.slice(at, at + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

/** WCAG contrast ratio of two `#rrggbb` colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
