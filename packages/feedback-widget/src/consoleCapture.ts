/**
 * `console.error` calls, recorded for the report.
 *
 * Written fresh for 0.6.0 (no code carried over from the earlier recorder or
 * from an earlier app). What it does differently:
 *
 * - The page's own logging always happens first and unchanged. Recording runs
 *   after it, inside a try/catch, so a recorder problem can never swallow or
 *   break a log line.
 * - The arguments read the way devtools prints them: a format string's
 *   directives are applied (`%s`, `%d`, `%i`, `%f`, `%o`, `%O`), `%c` styling
 *   is dropped, so React's "Warning: Each child in a list should have a unique
 *   %s prop.%s" arrives as a sentence rather than a template.
 * - Objects are previewed, not serialized whole: a few keys or items, two
 *   levels deep, cycles named — a 5 MB state dump is never stringified just to
 *   be cut to 500 characters.
 * - Recording is guarded against itself: a `console.error` made while one is
 *   being recorded (by the recorder, or by anything it calls) is logged but
 *   not recorded again.
 */

export interface ConsoleErrorEntry {
  /** The arguments as one readable line. */
  message: string;
  /** The stack of the first Error among the arguments, if there is one. */
  stack?: string;
}

const PREVIEW_DEPTH = 2;
const PREVIEW_ITEMS = 8;
const PREVIEW_STRING = 200;

function nameOf(fn: unknown): string {
  return typeof fn === "function" && fn.name ? fn.name : "anonymous";
}

function describeError(error: Error): string {
  const name = error.name || "Error";
  return error.message ? `${name}: ${error.message}` : name;
}

function describeElement(element: Element): string {
  const id = element.id ? `#${element.id}` : "";
  const classes = typeof element.className === "string" && element.className.trim()
    ? `.${element.className.trim().split(/\s+/).slice(0, 3).join(".")}`
    : "";
  return `<${element.tagName.toLowerCase()}${id}${classes}>`;
}

/** A short, safe picture of any value: what devtools would show collapsed. */
export function previewValue(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): string {
  switch (typeof value) {
    case "string":
      return depth === 0 ? value : JSON.stringify(value.length > PREVIEW_STRING ? `${value.slice(0, PREVIEW_STRING)}…` : value);
    case "number":
    case "boolean":
    case "undefined":
      return String(value);
    case "bigint":
      return `${value}n`;
    case "symbol":
      return value.toString();
    case "function":
      return `[function ${nameOf(value)}]`;
  }
  if (value === null) return "null";
  const object = value as object;
  if (object instanceof Error) return describeError(object);
  if (typeof Element !== "undefined" && object instanceof Element) return describeElement(object);
  if (object instanceof Date) return Number.isNaN(object.getTime()) ? "Invalid Date" : object.toISOString();
  // Binary data first, by its size alone: listing a 5 MB typed array's keys
  // took 400 ms on the page's own thread, and a buffer has no keys to show.
  if (object instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && object instanceof SharedArrayBuffer)) {
    return `${nameOf(object.constructor)}(${object.byteLength})`;
  }
  if (ArrayBuffer.isView(object) && !(object instanceof DataView)) {
    const typed = object as unknown as ArrayLike<number | bigint> & { constructor: unknown };
    const shown: string[] = [];
    for (let i = 0; i < Math.min(typed.length, PREVIEW_ITEMS); i += 1) shown.push(previewValue(typed[i], depth + 1, seen));
    if (typed.length > PREVIEW_ITEMS) shown.push(`… ${typed.length - PREVIEW_ITEMS} more`);
    return `${nameOf(typed.constructor)}(${typed.length}) [${shown.join(", ")}]`;
  }
  if (object instanceof DataView) return `DataView(${object.byteLength})`;
  if (seen.has(object)) return "[Circular]";
  if (depth >= PREVIEW_DEPTH) {
    if (Array.isArray(object)) return `[Array(${object.length})]`;
    if (object instanceof Map || object instanceof Set) return `${nameOf(object.constructor)}(${object.size})`;
    return "{…}";
  }
  seen.add(object);
  try {
    if (Array.isArray(object)) {
      const shown = object.slice(0, PREVIEW_ITEMS).map((item) => previewValue(item, depth + 1, seen));
      if (object.length > PREVIEW_ITEMS) shown.push(`… ${object.length - PREVIEW_ITEMS} more`);
      return `[${shown.join(", ")}]`;
    }
    // A Map or Set has no keys of its own to list (it previewed as "Map {}"):
    // its first entries, read off its iterator, never the whole thing.
    if (object instanceof Map || object instanceof Set) {
      const shown: string[] = [];
      for (const entry of object instanceof Map ? object.entries() : object.values()) {
        if (shown.length >= PREVIEW_ITEMS) break;
        shown.push(
          object instanceof Map
            ? `${previewValue((entry as [unknown, unknown])[0], depth + 1, seen)} => ${previewValue((entry as [unknown, unknown])[1], depth + 1, seen)}`
            : previewValue(entry, depth + 1, seen),
        );
      }
      if (object.size > PREVIEW_ITEMS) shown.push(`… ${object.size - PREVIEW_ITEMS} more`);
      return `${nameOf(object.constructor)}(${object.size}) {${shown.join(", ")}}`;
    }
    // Object.keys, not for…in with an early stop: V8 collects every key
    // before the first turn of a for…in anyway (measured: 1,000,000 keys,
    // 223 ms vs 192 ms), and Object.keys gives the "… N more" count.
    const keys = Object.keys(object);
    const shown = keys.slice(0, PREVIEW_ITEMS).map((key) => {
      try {
        return `${key}: ${previewValue((object as Record<string, unknown>)[key], depth + 1, seen)}`;
      } catch {
        // A getter that throws.
        return `${key}: [unreadable]`;
      }
    });
    if (keys.length > PREVIEW_ITEMS) shown.push(`… ${keys.length - PREVIEW_ITEMS} more`);
    const tag = object.constructor && object.constructor !== Object ? `${nameOf(object.constructor)} ` : "";
    return `${tag}{${shown.join(", ")}}`;
  } catch {
    return Object.prototype.toString.call(object);
  } finally {
    seen.delete(object);
  }
}

const DIRECTIVE = /%[sdifoOc%]/g;

/** console.error's arguments as one line: format directives applied, the rest previewed and spaced. */
export function formatConsoleArguments(args: readonly unknown[]): string {
  if (args.length === 0) return "";
  const [first, ...rest] = args;
  const queue = [...rest];
  let head: string;
  if (typeof first === "string" && first.includes("%")) {
    head = first.replace(DIRECTIVE, (directive) => {
      if (directive === "%%") return "%";
      if (queue.length === 0) return directive;
      const next = queue.shift();
      switch (directive) {
        case "%c":
          return "";
        case "%d":
        case "%i":
          return typeof next === "bigint" ? `${next}n` : String(Number.parseInt(String(next), 10));
        case "%f":
          return String(Number.parseFloat(String(next)));
        case "%s":
          return typeof next === "string" ? next : previewValue(next, 1);
        default:
          return previewValue(next, 0);
      }
    });
  } else {
    head = previewValue(first);
  }
  return [head, ...queue.map((value) => previewValue(value))].filter((part) => part !== "").join(" ").trim();
}

/** The first Error among the arguments, for its stack. */
export function firstError(args: readonly unknown[]): Error | undefined {
  for (const arg of args) if (arg instanceof Error) return arg;
  return undefined;
}

/**
 * Wraps `console.error` so every call is also handed to `record`. Returns the
 * undo: it puts the previous `console.error` back, unless something else has
 * wrapped it since (then it leaves that alone rather than unwrap it).
 */
export function interceptConsoleErrors(record: (entry: ConsoleErrorEntry) => void): () => void {
  if (typeof console === "undefined" || typeof console.error !== "function") return () => undefined;
  const previous = console.error;
  let recording = false;

  const wrapped = function consoleErrorWithFeedback(this: unknown, ...args: unknown[]): void {
    previous.apply(console, args);
    if (recording) return;
    recording = true;
    try {
      const error = firstError(args);
      record({ message: formatConsoleArguments(args), ...(error?.stack ? { stack: error.stack } : {}) });
    } catch {
      /* the page's log line already went out; a recording problem stays ours */
    } finally {
      recording = false;
    }
  };

  console.error = wrapped;
  return () => {
    if (console.error === wrapped) console.error = previous;
  };
}
