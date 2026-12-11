import type { CapturedError, SessionEvent } from "./types.js";

/** Fixed-size circular buffer; the newest N entries win. */
export class RingBuffer<T> {
  private buffer: (T | undefined)[];
  private head = 0;
  private size = 0;

  constructor(private readonly capacity: number) {
    this.buffer = new Array<T | undefined>(capacity);
  }

  push(item: T): void {
    this.buffer[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size++;
  }

  toArray(): T[] {
    if (this.size === 0) return [];
    const start = this.size < this.capacity ? 0 : this.head;
    const result: T[] = [];
    for (let i = 0; i < this.size; i++) {
      const item = this.buffer[(start + i) % this.capacity];
      if (item !== undefined) result.push(item);
    }
    return result;
  }

  clear(): void {
    this.buffer = new Array<T | undefined>(this.capacity);
    this.head = 0;
    this.size = 0;
  }
}

export function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Half of an emoji (a lone UTF-16 surrogate) becomes a broken character once it
 * travels through JSON. Ported from Ask Lou's `browserErrors.ts`: a captured
 * error's message or stack is sliced to a length limit (below), and a plain
 * `.slice()` can land inside a surrogate pair — the browser's own text still
 * renders fine locally, but the lone half serialises to an unpaired code unit
 * that a strict JSON/UTF-8 encoder downstream can reject, failing the whole
 * report over one emoji in a console.error. Call this AFTER slicing.
 *
 * The NUL character becomes U+FFFD too: Postgres refuses it in JSON and in
 * text, so one `console.error("bad byte \0")`, or a click on an element whose
 * text holds a NUL, failed the platform's insert and lost the report.
 */
export function wellFormed(text: string): string {
  return text.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "�");
}

/** Cut to `max` characters, then repair any surrogate pair the cut split (and any NUL). */
export function clip(text: string, max: number): string {
  return wellFormed(text.length <= max ? text : text.slice(0, max));
}

/**
 * tRPC's loggerLink logs a failed request to the console with its inputs and
 * result, which can hold the customer's own figures (an amount, a name). The
 * recorded copy keeps only which request it was (0.7.0): `<< mutation
 * budget.saveLine (request details left out)`. The platform leaves them out
 * too (@adminigloo/feedback 0.14), but a platform before that stores what it
 * is sent, so they never leave the browser.
 *
 * The format a browser really logs (colour mode "css") is
 * `%c << mutation #3 %cbudget.saveLine%c %O`; consoleCapture applies the
 * directives first (`<< mutation #3 budget.saveLine {…}`), and with colours
 * off it is `<< mutation #3 budget.saveLine` and the inputs. The request
 * number changes with every request, so it is left out and repeats of one
 * failing request read the same. Same rule as the platform's
 * `withoutRequestDetails` (Ask Lou's, dallin-humphrey, 939978cd); kept here
 * because the widget has no runtime dependency on the platform.
 */
const REQUEST_LOG = /^(?:%c\s*)?(<<|>>)\s+(query|mutation|subscription)\s+#\d+\s+(?:%c)?([^\s%]+)/;
export function withoutRequestDetails(message: string): string {
  const request = REQUEST_LOG.exec(message);
  if (!request) return message;
  const [, direction, type, path] = request;
  return `${direction} ${type} ${path} (request details left out)`;
}

/**
 * The first WHOLE lines of a stack that fit in `max` characters (Ask Lou's
 * browserErrors.ts): the top frames say where it broke, and a frame cut in
 * half points nowhere. A first line longer than `max` is cut.
 */
export function firstLines(stack: string, max: number): string {
  if (stack.length <= max) return wellFormed(stack);
  const lastBreak = stack.slice(0, max).lastIndexOf("\n");
  return lastBreak > 0 ? wellFormed(stack.slice(0, lastBreak).trimEnd()) : clip(stack, max);
}

/** Trim, collapse whitespace, cap length. */
function tidy(text: string | null | undefined, max = 60): string {
  if (!text) return "";
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

/** The visible label for a form control, from any of the usual places. */
function labelFor(element: Element): string {
  const aria = tidy(element.getAttribute("aria-label"));
  if (aria) return aria;
  const title = tidy(element.getAttribute("title"));
  if (title) return title;
  const labelledBy = element.getAttribute("aria-labelledby");
  if (labelledBy) {
    const refText = tidy(document.getElementById(labelledBy)?.textContent);
    if (refText) return refText;
  }
  if (element.id) {
    const explicit = document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
    const explicitText = tidy(explicit?.textContent);
    if (explicitText) return explicitText;
  }
  const wrapping = element.closest("label");
  if (wrapping) {
    const wrapText = tidy(wrapping.textContent);
    if (wrapText) return wrapText;
  }
  const placeholder = tidy(element.getAttribute("placeholder"));
  if (placeholder) return placeholder;
  return tidy(element.getAttribute("name"));
}

/**
 * Describe a clicked element as a phrase a human recognises and a model can
 * act on — `checkbox "Show Limits"`, `link → /reports` — never a pile of CSS
 * utility classes. Ported from Ask Lou, where the class-name version made
 * every click trail unreadable (their TKT-00503).
 */
export function describeElement(element: Element): string {
  const tagName = element.tagName.toLowerCase();
  const testId = element.getAttribute("data-testid");
  if (testId) {
    const label = labelFor(element);
    return label ? `${testId} "${label}"` : testId;
  }
  const label = labelFor(element);
  const ownText = tidy(element.textContent, 40);

  if (tagName === "input") {
    const type = element.getAttribute("type") ?? "text";
    const kind = type === "checkbox" || type === "radio" ? type : `${type} field`;
    const checked =
      type === "checkbox" || type === "radio"
        ? (element as HTMLInputElement).checked
          ? " (now checked)"
          : " (now unchecked)"
        : "";
    return label ? `${kind} "${label}"${checked}` : `${kind}${checked}`;
  }
  if (tagName === "select") {
    const chosen = tidy((element as HTMLSelectElement).selectedOptions?.[0]?.textContent, 40);
    const base = label ? `select "${label}"` : "select";
    return chosen ? `${base} → "${chosen}"` : base;
  }
  if (tagName === "textarea") return label ? `textarea "${label}"` : "textarea";
  if (tagName === "a") {
    const href = element.getAttribute("href") ?? "";
    const text = ownText || label;
    if (text && href) return `link "${text}" → ${href}`;
    if (href) return `link → ${href}`;
    return text ? `link "${text}"` : "link";
  }
  if (tagName === "button" || element.getAttribute("role") === "button") {
    const text = ownText || label;
    return text ? `button "${text}"` : "button";
  }
  if (ownText) return `${tagName} "${ownText}"`;
  const actionable = element.closest("button, a, [role='button'], label");
  if (actionable && actionable !== element) {
    return `${tagName} inside ${describeElement(actionable)}`;
  }
  return label ? `${tagName} "${label}"` : tagName;
}

export function parseBrowserInfo(userAgent: string): string {
  if (userAgent.includes("Firefox")) return "Firefox";
  if (userAgent.includes("Edg")) return "Edge";
  if (userAgent.includes("Chrome")) return "Chrome";
  if (userAgent.includes("Safari")) return "Safari";
  return "Unknown";
}

export function parseOSInfo(userAgent: string): string {
  if (userAgent.includes("Windows")) return "Windows";
  if (userAgent.includes("Mac")) return "macOS";
  if (userAgent.includes("Android")) return "Android";
  if (userAgent.includes("iPhone") || userAgent.includes("iOS")) return "iOS";
  if (userAgent.includes("Linux")) return "Linux";
  return "Unknown";
}

export type { CapturedError, SessionEvent };
