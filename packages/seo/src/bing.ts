import { isHttpUrl } from "./util.js";

/**
 * Reading the real destination out of a Bing search-result link, for a rank
 * baseline recorded by hand (playbook 0.3): Bing wraps an organic result's
 * `href` as a tracking redirect, `https://www.bing.com/ck/a?...&u=a1<base64
 * url>`, where the part after `u=a1` is the real URL, base64url-encoded with
 * no padding. Reading it by eye off a results page is slow and error-prone;
 * this decodes it from a copied link.
 *
 * Does no network request — it only decodes a link already on the page (or
 * pasted from one).
 */

/**
 * The real URL inside a Bing `ck/a` redirect link, or `null` when `href` is
 * not one (not a bing.com link, no `u=a1...` parameter, or the decoded bytes
 * are not a URL). `href` can be on any bing.com subdomain (`www.bing.com`,
 * `cn.bing.com`).
 */
export function decodeBingRedirectUrl(href: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    return null;
  }
  if (!/(^|\.)bing\.com$/i.test(parsed.hostname)) return null;
  const u = parsed.searchParams.get("u");
  if (!u || !u.startsWith("a1")) return null;
  const target = base64UrlToText(u.slice(2));
  return target !== null && isHttpUrl(target) ? target : null;
}

/** Base64url (no padding) to UTF-8 text, or null for input that is not valid base64. */
function base64UrlToText(value: string): string | null {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  if (!/^[A-Za-z0-9+/]*=*$/.test(padded)) return null;
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
