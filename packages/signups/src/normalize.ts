/**
 * The one way an address is ever compared, in the form or in a store/suppress
 * call: trimmed, lower-cased. `subscribers.email` and `emailSuppressions.email`
 * are both written this way, so an unsubscribe and a sign-up for the same
 * address always meet at the same row — see `./schema.ts`'s module comment.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** `sam@example.com` -> `example.com`; `null` for anything with no `@`. Never logged with the local part. */
export function emailDomain(email: string): string | null {
  const at = email.indexOf("@");
  return at > 0 && at < email.length - 1 ? email.slice(at + 1).toLowerCase() : null;
}
