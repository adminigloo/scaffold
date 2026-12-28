/**
 * A stable fingerprint for an issue group: FNV-1a (64-bit) over its parts,
 * as 16 hex characters. Synchronous and dependency-free, so the browser and
 * the server compute the same signature for the same problem.
 *
 * The parts are (kind, column or field, normalized raw value): a thousand rows
 * with the same unknown value share one signature, so they are ONE issue
 * group, ONE decision and at most ONE AI call. Not a security hash.
 */
export function issueSignature(...parts: readonly (string | number | null | undefined)[]): string {
  const text = parts.map((p) => (p === null || p === undefined ? "" : String(p))).join("\u001f");
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    // UTF-8-ish: feed each byte of the code point, so "é" and "e" differ stably.
    const bytes = code < 0x80 ? [code] : code < 0x800 ? [0xc0 | (code >> 6), 0x80 | (code & 63)] : code < 0x10000
      ? [0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63)]
      : [0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63)];
    for (const byte of bytes) {
      hash ^= BigInt(byte);
      hash = (hash * prime) & mask;
    }
  }
  return hash.toString(16).padStart(16, "0");
}

/** SHA-256 of a file's text, hex: the upload's content hash (Web Crypto; Node 18+, browsers, edge). */
export async function contentHash(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
