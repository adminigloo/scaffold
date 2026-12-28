import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The signed unsubscribe link: WHICH ADDRESS, under the app's secret —
 *
 *   {base64url(email)}.{base64url(HMAC-SHA256)}
 *
 * so a link works with no sign-in, from a phone's mail app or a work inbox,
 * because the signature says it is this address's, not a session. Links
 * don't expire: a visitor may find a months-old email and still expect its
 * link to work. Rotating the secret retires every link sent before.
 *
 * Adapted from `@adminigloo/digest`'s `tokens.ts` (same construction, same
 * reasoning) — that package signs a token per PERSON and per email KIND
 * (someone's daily digest choices); this one signs a token per ADDRESS, with
 * no kind and no person, because a visitor sign-up has neither: nobody has
 * signed in, and there is exactly one kind of mail this package ever sends
 * (the welcome / lead-magnet email).
 */

const PURPOSE = "adminigloo:signups:unsubscribe:v1";

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function mac(secret: string, email: string): Buffer {
  return createHmac("sha256", secret).update(`${PURPOSE}\n${email}`).digest();
}

export const MIN_SECRET_LENGTH = 32;

export function assertUnsubscribeSecret(secret: unknown): asserts secret is string {
  if (typeof secret !== "string" || secret.trim().length < MIN_SECRET_LENGTH) {
    throw new Error(
      `@adminigloo/signups: an unsubscribe secret must be at least ${MIN_SECRET_LENGTH} characters (generate one: \`openssl rand -base64 48\`).`,
    );
  }
}

/** The token for one address. The caller normalizes `email` first (`normalizeEmail`). */
export function signUnsubscribeToken(secret: string, email: string): string {
  if (!email || email.includes("\n")) throw new RangeError("an email address on one line");
  return `${base64url(email)}.${base64url(mac(secret, email))}`;
}

/** The address a token names, or null for anything that isn't a valid one of ours, untouched. */
export function readUnsubscribeToken(secret: string, token: unknown): { readonly email: string } | null {
  if (typeof token !== "string" || token.length === 0 || token.length > 512) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  const email = Buffer.from(payload, "base64url").toString("utf8");
  if (!email) return null;
  // Re-encoded and compared, so a payload with spare padding or bits can't be a second spelling of the same token.
  if (base64url(email) !== payload) return null;
  const expected = mac(secret, email);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { email };
}

/** RFC 8058's one-click pair, for any bulk send that carries `unsubscribeUrl`. */
export function oneClickUnsubscribeHeaders(unsubscribeUrl: string): Readonly<Record<string, string>> {
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}
