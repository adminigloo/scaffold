/**
 * The review link for a verified Google Business Profile — or null when
 * there is no real Place ID yet, so a review link to an unverified or
 * nonexistent profile never sends a happy customer to a dead end (playbook
 * 6.5: leave the Google place id unset until the profile is verified).
 *
 * A Place ID is an opaque token Google assigns at a Business Profile's
 * verification; this only sanity-checks its shape (trimmed, present, written
 * in the characters a real one uses). It is never checked against Google's
 * API, which would need a key and a network call — the point here is to keep
 * a review link off, with no network access, until a real one has been set
 * (an earlier app's `business-info.ts`: `GOOGLE_PLACE_ID` stays `null` until the
 * business has its own verified profile).
 */

/** The characters a Google Place ID is written in (letters, digits, `_`, `-`), and a generous length. */
const PLACE_ID = /^[A-Za-z0-9_-]{10,255}$/;

/**
 * `https://search.google.com/local/writereview?placeid=...` for a real
 * Place ID; null for a missing, blank or malformed one, so the caller can
 * use it to decide whether to show the link at all:
 *
 *   const reviewUrl = googleReviewUrl(GOOGLE_PLACE_ID);
 *   {reviewUrl ? <a href={reviewUrl}>Leave a Google review</a> : null}
 */
export function googleReviewUrl(placeId: string | null | undefined): string | null {
  if (placeId === null || placeId === undefined) return null;
  const trimmed = placeId.trim();
  return PLACE_ID.test(trimmed) ? `https://search.google.com/local/writereview?placeid=${trimmed}` : null;
}
