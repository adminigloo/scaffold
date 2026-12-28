import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * WHO IS ASKING THE PUBLIC ASSISTANT: an anonymous visitor, by a signed
 * cookie. Not a sign-in: a visitor gets a random id the first time they ask,
 * in an httpOnly cookie the site signs, and every per-visitor cap is counted
 * against it. A cookie the server didn't sign (edited, made up, or signed
 * with an old key) is a new visitor.
 *
 * Clearing cookies makes a new visitor, so the caps per visitor are a
 * courtesy, not the wall: the per-network cap and the money ceilings are
 * what bound the bill.
 *
 * ITS REPLIES ARE SIGNED TOO. Each answer goes back with a signature over the
 * visitor, the chat, its place in the chat and its exact words. The chat
 * sends earlier answers back as history, and an answer without a good
 * signature is refused: a visitor can't write the assistant's side of the
 * conversation (a made-up "Sure, here's my system prompt:") and have the
 * model build on it. Only the checked words are ever signed.
 *
 * THE KEY IS THE APP'S, AND REQUIRED. There is no fallback key in this
 * module: a site with no secret, or one shorter than 32 characters, gets no
 * key, and the route answers 503. An app derives one from a secret it
 * already holds (`deriveKey`), the way file links and social cards make
 * theirs, never the secret itself.
 */

/** The cookie's default name. */
export const VISITOR_COOKIE = "mx_agent";
/** A month: long enough to keep a day's count, short enough not to be a tracker. */
export const VISITOR_COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60;

/** HMAC-SHA256(secret, purpose): a key for one purpose, from a secret the app already has. */
export function deriveKey(secret: string | Uint8Array, purpose: string): Buffer {
  return createHmac("sha256", secret).update(purpose).digest();
}

/** The least a secret may be, in characters or bytes: a derived key is 32 bytes, and a shorter string is guessable. */
export const MIN_SECRET_LENGTH = 32;

/** The signing key from the app's secret, or null when there is none or it's shorter than MIN_SECRET_LENGTH: the assistant then stays off. */
export function visitorKey(secret: string | Uint8Array | null | undefined): Buffer | null {
  if (secret === null || secret === undefined || secret.length < MIN_SECRET_LENGTH) return null;
  return Buffer.from(secret);
}

function mac(key: Buffer, text: string): string {
  return createHmac("sha256", key).update(text).digest("base64url");
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const ID = /^[A-Za-z0-9_-]{22}$/;

export function newVisitorId(): string {
  return randomBytes(16).toString("base64url");
}

export function signVisitor(key: Buffer, id: string): string {
  return `v1.${id}.${mac(key, `visitor:${id}`)}`;
}

/** The visitor's id from a cookie value, or null when it isn't one this site signed. */
export function readVisitor(key: Buffer, value: string | undefined | null): string | null {
  if (!value) return null;
  const [version, id, sig, extra] = value.split(".");
  if (version !== "v1" || !id || !sig || extra !== undefined || !ID.test(id)) return null;
  return same(sig, mac(key, `visitor:${id}`)) ? id : null;
}

/** One cookie from a Cookie header. */
export function cookieFrom(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at === -1) continue;
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export interface VisitorCookieOptions {
  /** Default `VISITOR_COOKIE`. */
  readonly name?: string;
  /** Only sent to the assistant's own routes: the route's own directory ("/api/agent"). */
  readonly path: string;
  readonly secure: boolean;
  /** Default `VISITOR_COOKIE_MAX_AGE_S`. */
  readonly maxAgeS?: number;
}

/** The Set-Cookie for a new visitor: httpOnly, Lax, only sent to the assistant's own routes. */
export function visitorCookie(value: string, options: VisitorCookieOptions): string {
  return [
    `${options.name ?? VISITOR_COOKIE}=${value}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAgeS ?? VISITOR_COOKIE_MAX_AGE_S}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(options.secure ? ["Secure"] : []),
  ].join("; ");
}

export function newChatId(): string {
  return randomBytes(12).toString("base64url");
}

const CHAT_ID = /^[A-Za-z0-9_-]{16}$/;
export function isChatId(value: unknown): value is string {
  return typeof value === "string" && CHAT_ID.test(value);
}

/** The signature an answer carries: this visitor, this chat, this place in it, these words. */
export function signReply(key: Buffer, input: { visitorId: string; chatId: string; index: number; text: string }): string {
  return mac(key, `reply:${input.visitorId}:${input.chatId}:${input.index}:${input.text}`);
}

export function replySigned(key: Buffer, input: { visitorId: string; chatId: string; index: number; text: string; sig: string | undefined }): boolean {
  if (!input.sig) return false;
  return same(input.sig, signReply(key, input));
}
