import { useCallback, useEffect, useRef } from "react";
import { clip, describeElement, firstLines, generateId, RingBuffer, withoutRequestDetails } from "./recorder.js";
import { isSensitive } from "./redaction.js";
import { interceptConsoleErrors } from "./consoleCapture.js";
import { safeRequestId } from "./failedRequests.js";
import type { CapturedError, SessionEvent } from "./types.js";

/**
 * Size limits for a captured error's text, applied here — at capture time,
 * before the report is ever assembled — so one verbose `console.error` (a
 * JSON dump, a long stack) never costs the WHOLE report. The same limits
 * `@adminigloo/feedback` 0.14 stores a ticket's errors at (its
 * browser-errors.ts, from an earlier app's browserErrors.ts): message 500, the
 * stack's first whole lines up to 1000, source 300. Sending more would only
 * be cut on arrival, and an older platform that validates with a hard
 * `.max()` (message 2000, stack 8000) is comfortably above them. Kept as
 * local constants: the widget has no runtime dependency on the platform.
 */
const ERROR_MESSAGE_MAX = 500;
const ERROR_STACK_MAX = 1000;
const ERROR_URL_MAX = 300;
/**
 * A page address in the trail (a navigation's from/to). The platform keeps
 * 500 (0.14; 200 before, which refused the whole report over one long deep
 * link — so this stays at 200 for a pre-0.14 platform's sake).
 */
const TRAIL_TEXT_MAX = 200;
/** The header an igloo app's proxy answers every request with (@adminigloo/observability). */
const REQUEST_ID_HEADER = "x-request-id";

function isSameOrigin(raw: string): boolean {
  try {
    return new URL(raw, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

export interface UseSessionRecorderReturn {
  getSessionId: () => string;
  getEvents: () => SessionEvent[];
  getErrors: () => CapturedError[];
  clearSession: () => void;
}

/**
 * Ambient recording so a submitted ticket carries what led up to it: the last
 * 50 clicks (described as readable phrases), route changes, and the last 20
 * browser errors from window.onerror / unhandledrejection / a patched
 * console.error. Counts are never React state — a setState inside the
 * console.error interceptor would re-render mid-log (an earlier app learned this as
 * a hydration bug).
 *
 * Navigation is tracked framework-free: history.pushState/replaceState are
 * wrapped and popstate observed, because the widget cannot assume Next.js —
 * or any router at all.
 *
 * FAILED REQUESTS are recorded too (fetch and XMLHttpRequest, status >= 400 or
 * a network failure), as `failedRequest` entries beside the errors. That app's
 * bug reporter ranked the server error linked to a report as its single most
 * useful debug signal ("the button did nothing" is usually a 500 nobody saw);
 * the port had dropped it. Only the method, the path and the status are kept —
 * never a body, never the query string (tokens live there) — and the widget's
 * own calls to its platform are left out.
 */
export function useSessionRecorder(
  options: {
    /** The feedback platform's base URL; its requests are not the story. */
    ignoreUrlPrefix?: string;
  } = {},
): UseSessionRecorderReturn {
  const ignoreUrlPrefix = options.ignoreUrlPrefix;
  const eventsRef = useRef<RingBuffer<SessionEvent> | null>(null);
  const errorsRef = useRef<RingBuffer<CapturedError> | null>(null);
  const sessionIdRef = useRef<string | null>(null);

  const events = () => (eventsRef.current ??= new RingBuffer<SessionEvent>(50));
  const errors = () => (errorsRef.current ??= new RingBuffer<CapturedError>(20));

  const addEvent = useCallback((event: Omit<SessionEvent, "timestamp">) => {
    events().push({ ...event, timestamp: Date.now() });
  }, []);

  const addError = useCallback((error: Omit<CapturedError, "id" | "timestamp">) => {
    errors().push({ ...error, id: generateId("err"), timestamp: Date.now() });
  }, []);

  // Clicks
  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      // Clicks inside the widget are the reporting flow, not the story being
      // reported; a host's `data-feedback-ignore` keeps an element out of the
      // report entirely — screenshot AND trail.
      if (target.closest("[data-aif-modal],[data-aif-button],[data-feedback-ui],[data-feedback-ignore]")) return;
      // Secret content is redacted in the screenshot; the trail must not undo
      // that by quoting it (a user clicks a revealed API key to copy it, then
      // reports). Record that a sensitive thing was clicked, not what it said.
      if (isSensitive(target)) {
        addEvent({ type: "click", target: `${target.tagName.toLowerCase()} (sensitive)` });
        return;
      }
      addEvent({ type: "click", target: clip(describeElement(target), TRAIL_TEXT_MAX) });
    };
    // Capture phase, so this runs BEFORE React's own onClick handlers. In the
    // bubble phase, React ran first — a step change or a closed dropdown can
    // unmount `event.target` before this listener sees it, and `.closest()`
    // on an already-detached node never finds `[data-aif-modal]`, so the
    // feedback window's OWN clicks ("Skip annotation", a priority option)
    // landed in the trail as if they were page clicks (an earlier app's bug).
    // Removal must pass the same `capture` flag or the listener never comes off.
    document.addEventListener("click", handleClick, { capture: true, passive: true });
    return () => document.removeEventListener("click", handleClick, { capture: true });
  }, [addEvent]);

  // Navigation
  useEffect(() => {
    let last = window.location.pathname;
    const record = () => {
      const next = window.location.pathname;
      if (next !== last) {
        addEvent({ type: "navigation", value: clip(next, TRAIL_TEXT_MAX), target: clip(last, TRAIL_TEXT_MAX) });
        last = next;
      }
    };
    const originalPush = history.pushState.bind(history);
    const originalReplace = history.replaceState.bind(history);
    history.pushState = (...args) => {
      originalPush(...args);
      record();
    };
    history.replaceState = (...args) => {
      originalReplace(...args);
      record();
    };
    window.addEventListener("popstate", record);
    return () => {
      history.pushState = originalPush;
      history.replaceState = originalReplace;
      window.removeEventListener("popstate", record);
    };
  }, [addEvent]);

  // Errors
  useEffect(() => {
    const handleError = (event: ErrorEvent) => {
      addError({
        type: "error",
        message: clip(event.message || "Unknown error", ERROR_MESSAGE_MAX),
        stack: event.error instanceof Error && event.error.stack ? firstLines(event.error.stack, ERROR_STACK_MAX) : undefined,
        url: event.filename ? clip(event.filename, ERROR_URL_MAX) : undefined,
        lineNumber: event.lineno || undefined,
        columnNumber: event.colno || undefined,
      });
    };
    const handleRejection = (event: PromiseRejectionEvent) => {
      const reason: unknown = event.reason;
      const message =
        reason instanceof Error
          ? reason.message
          : typeof reason === "string"
            ? reason
            : "Unhandled promise rejection";
      addError({
        type: "unhandledRejection",
        message: clip(message, ERROR_MESSAGE_MAX),
        stack: reason instanceof Error && reason.stack ? firstLines(reason.stack, ERROR_STACK_MAX) : undefined,
      });
    };

    // console.error (0.6.0, consoleCapture.ts): the page's own log line goes
    // out first and unchanged; the recorded copy reads the way devtools
    // prints it, and a failed request tRPC logs keeps only which request it
    // was, never its inputs or result (0.6.0).
    const stopConsoleCapture = interceptConsoleErrors((entry) => {
      addError({
        type: "consoleError",
        message: clip(withoutRequestDetails(entry.message) || "console.error()", ERROR_MESSAGE_MAX),
        stack: entry.stack ? firstLines(entry.stack, ERROR_STACK_MAX) : undefined,
      });
    });

    window.addEventListener("error", handleError);
    window.addEventListener("unhandledrejection", handleRejection);
    return () => {
      stopConsoleCapture();
      window.removeEventListener("error", handleError);
      window.removeEventListener("unhandledrejection", handleRejection);
    };
  }, [addError]);

  // Failed requests
  useEffect(() => {
    /** Method + path (same-origin) or origin + path; no query, no hash. */
    const describeUrl = (raw: string): { label: string; full: string } | null => {
      let url: URL;
      try {
        url = new URL(raw, window.location.href);
      } catch {
        return null;
      }
      const full = url.href;
      if (ignoreUrlPrefix && full.startsWith(new URL(ignoreUrlPrefix, window.location.href).href)) return null;
      const label = url.origin === window.location.origin ? url.pathname : `${url.origin}${url.pathname}`;
      return { label: label.slice(0, 300), full };
    };
    const record = (method: string, raw: string, outcome: string, requestId?: string) => {
      const where = describeUrl(raw);
      if (!where) return;
      addError({
        type: "failedRequest",
        message: clip(`${method.toUpperCase()} ${where.label} → ${outcome}`, ERROR_MESSAGE_MAX),
        url: clip(where.label, ERROR_URL_MAX),
        // The server's id for this request (0.6.0): what links the ticket to
        // the server's own error. An igloo app's proxy sets it on every
        // response; a cross-origin one usually doesn't expose it.
        ...(requestId ? { requestId } : {}),
      });
    };

    const originalFetch = window.fetch;
    const patchedFetch: typeof window.fetch = async function (this: unknown, input, init) {
      const method =
        init?.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET");
      const raw =
        typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
      try {
        const response = await originalFetch.call(this as typeof window, input, init);
        if (!response.ok && response.type !== "opaque") {
          record(
            method,
            raw,
            `${response.status}${response.statusText ? ` ${response.statusText}` : ""}`,
            safeRequestId(response.headers.get(REQUEST_ID_HEADER)),
          );
        }
        return response;
      } catch (err) {
        // A navigation or a component unmounting cancels requests on purpose.
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          record(method, raw, `network error${err instanceof Error ? `: ${err.message}` : ""}`);
        }
        throw err;
      }
    };
    window.fetch = patchedFetch;

    const xhrProto = typeof XMLHttpRequest !== "undefined" ? XMLHttpRequest.prototype : null;
    const originalOpen = xhrProto?.open;
    const originalSend = xhrProto?.send;
    const requestInfo = new WeakMap<XMLHttpRequest, { method: string; url: string }>();
    if (xhrProto && originalOpen && originalSend) {
      xhrProto.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
        requestInfo.set(this, { method, url: String(url) });
        return (originalOpen as (...args: unknown[]) => void).call(this, method, url, ...rest);
      } as typeof xhrProto.open;
      xhrProto.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
        const info = requestInfo.get(this);
        if (info) {
          // An abort also ends in loadend with status 0; it is not a failure.
          let aborted = false;
          this.addEventListener("abort", () => {
            aborted = true;
          });
          this.addEventListener("loadend", () => {
            if (aborted) return;
            if (this.status >= 400) {
              // Same-origin only: reading a header a cross-origin answer
              // didn't expose makes the browser log "Refused to get unsafe
              // header" on the reporter's console.
              const requestId = isSameOrigin(info.url) ? safeRequestId(this.getResponseHeader(REQUEST_ID_HEADER)) : undefined;
              record(info.method, info.url, `${this.status}${this.statusText ? ` ${this.statusText}` : ""}`, requestId);
            } else if (this.status === 0) record(info.method, info.url, "network error");
          });
        }
        return originalSend.call(this, body);
      };
    }

    return () => {
      // Only unpatch what is still ours — something may have wrapped us since.
      if (window.fetch === patchedFetch) window.fetch = originalFetch;
      if (xhrProto && originalOpen && originalSend) {
        xhrProto.open = originalOpen;
        xhrProto.send = originalSend;
      }
    };
  }, [addError, ignoreUrlPrefix]);

  const getSessionId = useCallback(() => (sessionIdRef.current ??= generateId("sess")), []);
  const getEvents = useCallback(() => events().toArray(), []);
  const getErrors = useCallback(() => errors().toArray(), []);
  const clearSession = useCallback(() => {
    events().clear();
    errors().clear();
  }, []);

  return { getSessionId, getEvents, getErrors, clearSession };
}
