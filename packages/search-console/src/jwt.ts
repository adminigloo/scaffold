import { createSign } from "node:crypto";

/**
 * Service-account auth for Search Console's REST APIs, with zero new
 * dependencies — on purpose. There is no `googleapis`, `google-auth-library`
 * or `jose` here: the only thing a service account needs for a
 * server-to-server call is one RS256-signed JWT exchanged for a bearer
 * access token, and Node's built-in `crypto` signs RS256 natively. If this
 * package ever needs more than that single flow, swap in
 * `google-auth-library` then — not preemptively.
 */

export const GSC_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GSC_READONLY_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

function base64Url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Builds the RS256 service-account assertion for the OAuth token exchange.
 * Claims follow Google's server-to-server flow: `iss` = service-account
 * email, `scope` = webmasters.readonly, `aud` = the token endpoint, 1-hour
 * expiry.
 */
export function createGoogleJwt(input: { email: string; privateKey: string; nowMs: number }): string {
  const iat = Math.floor(input.nowMs / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64Url(
    JSON.stringify({
      iss: input.email,
      scope: GSC_READONLY_SCOPE,
      aud: GSC_TOKEN_URL,
      iat,
      exp: iat + 3600,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = createSign("RSA-SHA256").update(signingInput).sign(input.privateKey);
  return `${signingInput}.${base64Url(signature)}`;
}

/** Exchanges a signed JWT for a bearer access token. Shared by the Search Analytics pull and URL Inspection. */
export async function getGscAccessToken(config: { email: string; privateKey: string }): Promise<string> {
  const assertion = createGoogleJwt({ email: config.email, privateKey: config.privateKey, nowMs: Date.now() });
  const res = await fetch(GSC_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GSC token exchange failed (${res.status}): ${body.slice(0, 500)}`);
  }
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) {
    throw new Error("GSC token exchange returned no access_token");
  }
  return json.access_token;
}
