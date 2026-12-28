/**
 * What the public handler learned about a request, for code wrapped around
 * it (the photo-request log, photo-log.ts): which tenant it answered as
 * (from the web address or the embed key) and, for a reading, which product
 * the body named. Kept beside the Request object itself and gone with it;
 * nothing here is stored. Internal: not exported from the package.
 */

export interface RequestFacts {
  readonly tenantId: string;
  readonly productId?: string;
}

const facts = new WeakMap<Request, RequestFacts>();

/** Called by the handler as it learns each fact. */
export function noteRequest(req: Request, update: Partial<RequestFacts> & { tenantId: string }): void {
  facts.set(req, { ...(facts.get(req) ?? {}), ...update });
}

/** What the handler noted about `req`, or null when it refused it before knowing the tenant. */
export function requestFacts(req: Request): RequestFacts | null {
  return facts.get(req) ?? null;
}
