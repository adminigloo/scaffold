import type { SiteAssistantAnswerWire, SiteAssistantErrorCode, SiteAssistantRequestWire } from "./wire.js";

/**
 * How the public panel talks to @adminigloo/site-assistant's route: one POST,
 * the whole signed chat in, one JSON answer out. Same-origin, the visitor
 * cookie along. A refusal is typed (the wire's code), carries the server's
 * own sentence when it sent one, else this file's copy for the code, and
 * `retryAfter` when the server said how long.
 *
 * THE COPY IS A VISITOR'S, not a staff member's. Nothing here says "you don't
 * have permission": a person reading a marketing site has no account to be
 * short of permission on. A 403 (a cross-site request, a failed challenge)
 * reads as "reload and try again", which is what fixes it.
 */

export type SiteAssistantFailureCode = SiteAssistantErrorCode | "network" | "internal" | "no_response";

export type SiteAssistantResult =
  | { ok: true; data: SiteAssistantAnswerWire }
  | { ok: false; code: SiteAssistantFailureCode; message: string; status: number; retryAfter?: number };

export interface SiteAssistantClient {
  /** Throws only when `signal` aborted (so a thread can tell a stop from a failure). */
  ask(request: SiteAssistantRequestWire, signal?: AbortSignal): Promise<SiteAssistantResult>;
}

/** The sentence for each code, when the server sent none. Every one gives the visitor somewhere to go. */
export const PUBLIC_ERROR_COPY: Record<SiteAssistantFailureCode, string> = {
  off: "The assistant is switched off right now. The rest of the site still works.",
  forbidden: "This chat can't be used from here. Reload the page and try again.",
  challenge_failed: "The check didn't go through. Reload the page and try again.",
  bad_request: "That message couldn't be read. Start a new chat and try again.",
  input_too_large: "That's longer than this chat allows. Shorten it and try again.",
  rate_limited: "That's a lot of questions at once. Wait a moment and try again.",
  chat_full: "This chat has reached its limit. Start a new chat to keep going.",
  allowance_unavailable: "The assistant can't check its limits right now. Try again in a minute.",
  allowance_used_up: "The assistant is resting for now. The rest of the site still works.",
  model_failed: "The assistant couldn't answer that one. Try again.",
  network: "Couldn't reach the site. Check your connection and try again.",
  no_response: "No response yet. Try again.",
  internal: "Something went wrong. Try again.",
};

/**
 * The tone a failure is shown in. "busy": wait and try again (a count runs).
 * "resting": the assistant's money or limits are spent, nothing to do but
 * come back later. "too-long": the question needs shortening. "off": the
 * switch. "trouble": everything else, with Retry.
 */
export type SiteAssistantTone = "busy" | "resting" | "too-long" | "off" | "trouble";

export function toneOf(code: string): SiteAssistantTone {
  switch (code) {
    case "rate_limited":
    case "chat_full":
      return "busy";
    case "allowance_used_up":
    case "allowance_unavailable":
      return "resting";
    case "input_too_large":
      return "too-long";
    case "off":
      return "off";
    default:
      return "trouble";
  }
}

/** Is sending the same question again worth offering? Not when the switch is off, the money is spent, the question is too long or the chat is full. */
export function retryable(code: string): boolean {
  return !["off", "allowance_used_up", "input_too_large", "bad_request", "chat_full"].includes(code);
}

const CODES = new Set<string>(Object.keys(PUBLIC_ERROR_COPY));

function codeFor(status: number): SiteAssistantFailureCode {
  if (status === 413) return "input_too_large";
  if (status === 429) return "rate_limited";
  if (status === 403) return "forbidden";
  if (status === 400 || status === 415) return "bad_request";
  // A 503 is "off" only when the route says so in its body; a bare one (a host's maintenance page, a proxy) is trouble to retry.
  return "internal";
}

function retryAfterOf(res: Response, body: Record<string, unknown> | null): number | undefined {
  const fromBody = body?.retryAfter;
  if (typeof fromBody === "number" && Number.isFinite(fromBody) && fromBody > 0) return fromBody;
  const header = res.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return seconds;
  }
  return undefined;
}

function isAnswer(body: unknown): body is SiteAssistantAnswerWire {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  const reply = b.reply as Record<string, unknown> | undefined;
  return (
    typeof b.chatId === "string" &&
    typeof reply === "object" &&
    reply !== null &&
    typeof reply.text === "string" &&
    typeof reply.sig === "string" &&
    Array.isArray(reply.links) &&
    typeof b.answersLeft === "number"
  );
}

export interface SiteAssistantClientOptions {
  /** The route's URL, e.g. "/api/assistant". */
  endpoint: string;
  /** For a test, or a host with its own fetch. Default: the global one. */
  fetch?: typeof fetch;
  /** Extra headers on every call (a challenge token, say). */
  headers?: Record<string, string> | (() => Record<string, string>);
  /** Your own sentences for codes the server sent none for (merged over `PUBLIC_ERROR_COPY`). */
  copy?: Partial<Record<SiteAssistantFailureCode, string>>;
}

export function createSiteAssistantClient(options: SiteAssistantClientOptions): SiteAssistantClient {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const COPY: Record<SiteAssistantFailureCode, string> = { ...PUBLIC_ERROR_COPY, ...(options.copy ?? {}) };
  return {
    async ask(request, signal) {
      const extra = typeof options.headers === "function" ? options.headers() : (options.headers ?? {});
      let res: Response;
      try {
        res = await doFetch(options.endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", ...extra },
          credentials: "same-origin",
          body: JSON.stringify(request),
          ...(signal ? { signal } : {}),
        });
      } catch (thrown) {
        if (signal?.aborted) throw thrown;
        return { ok: false, code: "network", message: COPY.network, status: 0 };
      }
      let body: unknown = null;
      try {
        body = await res.json();
      } catch (thrown) {
        // The watchdog (or Stop) fired while the body was still coming: that's an abort, not a bad body.
        if (signal?.aborted) throw thrown;
        body = null;
      }
      if (res.ok) {
        if (isAnswer(body)) return { ok: true, data: body };
        return { ok: false, code: "internal", message: COPY.internal, status: res.status };
      }
      const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
      const named = typeof record?.error === "string" && CODES.has(record.error) ? (record.error as SiteAssistantFailureCode) : codeFor(res.status);
      const message = typeof record?.message === "string" && record.message.trim() ? record.message : COPY[named];
      const retryAfter = retryAfterOf(res, record);
      return { ok: false, code: named, message, status: res.status, ...(retryAfter !== undefined ? { retryAfter } : {}) };
    },
  };
}
