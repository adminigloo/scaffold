/**
 * AD LINK TAGS ARRIVE DOUBLE-ENCODED FROM SOME IN-APP BROWSERS. Meta fills
 * `utm_campaign={{campaign.name}}` and the phone's in-app browser encodes it
 * twice, so `URLSearchParams.get` (which decodes once) hands back
 * `Utah+Deck+-+IG+post+60+hikes+-+Sales`, and `Advantage+` comes back as
 * `Advantage%2B`. Stored as-is, the visit's campaign never matches the
 * campaign's spend, and the report shows two rows. Seen on every app that
 * ran paid ads with tagged links (first on TrailDek, 2026-12-31: 2 of 23
 * paid visits).
 *
 * `cleanUtmValue` decodes a second time only when the value is plainly still
 * encoded: no spaces, and either a `%XX` escape or two or more `+`. A real
 * name like "UT - Hikers - Advantage+" (it has spaces) or "Advantage+" (one
 * `+`) is left alone, and a malformed escape is returned unchanged, never
 * thrown. Pure, so the browser and the server can both use it.
 */
export function cleanUtmValue<T extends string | null | undefined>(value: T): T {
  if (typeof value !== "string") return value;
  if (/\s/.test(value)) return value;
  const hasEscape = /%[0-9A-Fa-f]{2}/.test(value);
  const plusCount = (value.match(/\+/g) ?? []).length;
  if (!hasEscape && plusCount < 2) return value;
  try {
    return decodeURIComponent(value.replace(/\+/g, " ")) as T;
  } catch {
    return value;
  }
}
