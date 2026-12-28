import { normalizeEmail } from "./normalize.js";
import { defineSignupTables, type SignupTables } from "./schema.js";
import { suppress, type SignupsDb } from "./suppression.js";
import { readUnsubscribeToken } from "./tokens.js";

/**
 * The unsubscribe link's handlers, mounted by the app under one route (e.g.
 * `app/api/signups/[...path]/route.ts` → `/api/signups`):
 *
 *   POST /v1/unsubscribe?t=…   RFC 8058 one-click (`List-Unsubscribe=One-Click`
 *                               in the body, from Gmail, Yahoo or a mail app)
 *                               — suppresses at once, answers 204, no page.
 *   GET  /v1/unsubscribe?t=…   a header link opened in a browser: 303 to the
 *                               confirm page. A GET never suppresses — link
 *                               scanners and antivirus open every link in an
 *                               email, which would silently unsubscribe
 *                               everyone whose provider does that.
 *
 * Mirrors `@adminigloo/digest`'s `createDigestHandlers`' unsubscribe route
 * (same GET/POST split, same reasoning); simpler because there is one list
 * and one token shape here, not a per-person preferences page.
 */

export interface CreateUnsubscribeHandlersOptions {
  readonly db: SignupsDb;
  readonly tables?: SignupTables;
  /** The same secret the welcome email's link was signed with. */
  readonly secret: string;
  /** Where a GET (a browser opening the header link) redirects to. Default `/unsubscribe`. */
  readonly confirmPage?: string;
  readonly onError?: (error: unknown, context: { readonly route: string }) => void;
}

export interface UnsubscribeHandlers {
  handle(req: Request): Promise<Response>;
}

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { ...NO_STORE, "content-type": "text/plain; charset=utf-8" } });
}

/** The route after the mount point: ".../api/signups/v1/unsubscribe" -> "/v1/unsubscribe". */
function routeOf(pathname: string): string | null {
  const at = pathname.indexOf("/v1/");
  return at === -1 ? null : pathname.slice(at).replace(/\/+$/, "");
}

async function formOf(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      const data = await req.formData();
      const out = new URLSearchParams();
      for (const [key, value] of data.entries()) if (typeof value === "string") out.append(key, value);
      return out;
    }
    const body = await req.text();
    return new URLSearchParams(body);
  } catch {
    return new URLSearchParams();
  }
}

export function createUnsubscribeHandlers(options: CreateUnsubscribeHandlersOptions): UnsubscribeHandlers {
  const tables = options.tables ?? defineSignupTables();
  const page = options.confirmPage ?? "/unsubscribe";
  const report = (error: unknown, route: string) => {
    try {
      options.onError?.(error, { route });
    } catch {
      /* never breaks the answer */
    }
  };

  async function unsubscribePost(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const form = await formOf(req);
    const token = url.searchParams.get("t") ?? form.get("t") ?? "";
    const oneClick = form.get("List-Unsubscribe") === "One-Click";
    const read = readUnsubscribeToken(options.secret, token);
    if (!read) return text("That unsubscribe link isn't valid.", 400);
    const email = normalizeEmail(read.email);
    await suppress(options.db, tables, email, { reason: "unsubscribed", method: oneClick ? "one-click" : "link" });
    return text("Unsubscribed. You won't get this email again.");
  }

  async function handle(req: Request): Promise<Response> {
    const route = routeOf(new URL(req.url).pathname);
    try {
      if (route === "/v1/unsubscribe" && req.method === "POST") return await unsubscribePost(req);
      if (route === "/v1/unsubscribe" && req.method === "GET") {
        const token = new URL(req.url).searchParams.get("t") ?? "";
        const target = new URL(page, req.url);
        target.searchParams.set("t", token);
        return new Response(null, { status: 303, headers: { ...NO_STORE, location: target.toString() } });
      }
      return text("That isn't here.", 404);
    } catch (error) {
      report(error, route ?? "unknown");
      return text("Something went wrong. Please try again.", 500);
    }
  }

  return { handle };
}
