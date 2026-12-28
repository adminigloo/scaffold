/**
 * jwt.ts: RS256 signing against a throwaway keypair generated at runtime
 * (never a real credential) and the OAuth exchange against a mocked
 * `fetch` — this test, like every other in the package, never reaches
 * Google or any network.
 */
import { createVerify, generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGoogleJwt, getGscAccessToken, GSC_READONLY_SCOPE, GSC_TOKEN_URL } from "./jwt.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createGoogleJwt", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  const email = "svc@project.iam.gserviceaccount.com";
  const nowMs = Date.UTC(2026, 11, 3, 12, 0, 0);

  function decodeSegment(segment: string): Record<string, unknown> {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
  }

  it("produces a three-part RS256 JWT with Google's server-to-server claims", () => {
    const jwt = createGoogleJwt({ email, privateKey, nowMs });
    const parts = jwt.split(".");
    expect(parts).toHaveLength(3);
    expect(decodeSegment(parts[0]!)).toEqual({ alg: "RS256", typ: "JWT" });

    const claims = decodeSegment(parts[1]!);
    expect(claims.iss).toBe(email);
    expect(claims.scope).toBe(GSC_READONLY_SCOPE);
    expect(claims.aud).toBe(GSC_TOKEN_URL);
    expect(claims.iat).toBe(Math.floor(nowMs / 1000));
    expect(claims.exp).toBe(Math.floor(nowMs / 1000) + 3600);
  });

  it("signs the header.payload input verifiably with the key", () => {
    const jwt = createGoogleJwt({ email, privateKey, nowMs });
    const [header, payload, signature] = jwt.split(".");
    const verified = createVerify("RSA-SHA256")
      .update(`${header}.${payload}`)
      .verify(publicKey, Buffer.from(signature!, "base64url"));
    expect(verified).toBe(true);
  });

  it("emits base64url segments (no +, /, or padding)", () => {
    const jwt = createGoogleJwt({ email, privateKey, nowMs });
    expect(jwt).not.toMatch(/[+/=]/);
  });
});

describe("getGscAccessToken", () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  it("POSTs the jwt-bearer grant and returns the access token", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body });
      return new Response(JSON.stringify({ access_token: "test-token" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const token = await getGscAccessToken({ email: "svc@project.iam.gserviceaccount.com", privateKey });

    expect(token).toBe("test-token");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(GSC_TOKEN_URL);
    const params = new URLSearchParams(calls[0]!.body as string);
    expect(params.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    expect(params.get("assertion")?.split(".")).toHaveLength(3);
  });

  it("throws with the status and a snippet of the body on a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("invalid_grant", { status: 400 })),
    );
    await expect(getGscAccessToken({ email: "svc@project.iam.gserviceaccount.com", privateKey })).rejects.toThrow(/400/);
  });

  it("throws when the response has no access_token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })),
    );
    await expect(getGscAccessToken({ email: "svc@project.iam.gserviceaccount.com", privateKey })).rejects.toThrow(/no access_token/);
  });
});
