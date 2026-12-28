import { GSC_PRIVATE_KEY, GSC_PROPERTY, GSC_SERVICE_ACCOUNT_EMAIL } from "./env.js";

export type GscConfig =
  | {
      configured: true;
      email: string;
      privateKey: string;
      property: string;
    }
  | { configured: false; missing: string[] };

/**
 * Vercel (and most hosts) flatten real newlines into the two characters
 * `\n` when a multi-line value is pasted into one env var field; PEM
 * parsing needs them back. A key pasted with real newlines already in it
 * passes through untouched.
 */
export function normalizePrivateKey(key: string): string {
  return key.replace(/\\n/g, "\n");
}

/** Pure resolver so the not-configured path is unit-testable without touching `process.env`. */
export function resolveGscConfig(input: { email?: string; privateKey?: string; property?: string }): GscConfig {
  const missing: string[] = [];
  if (!input.email) missing.push(GSC_SERVICE_ACCOUNT_EMAIL);
  if (!input.privateKey) missing.push(GSC_PRIVATE_KEY);
  if (!input.property) missing.push(GSC_PROPERTY);
  if (missing.length > 0) return { configured: false, missing };
  return {
    configured: true,
    email: input.email!,
    privateKey: normalizePrivateKey(input.privateKey!),
    property: input.property!,
  };
}

/**
 * Reads the three env vars directly off `env` (default `process.env`) —
 * call this with no argument from your app, or pass an explicit object
 * from a test instead of mutating `process.env`.
 */
export function getGscConfig(env: Record<string, string | undefined> = process.env): GscConfig {
  return resolveGscConfig({
    email: env[GSC_SERVICE_ACCOUNT_EMAIL]?.trim(),
    privateKey: env[GSC_PRIVATE_KEY],
    property: env[GSC_PROPERTY]?.trim(),
  });
}
