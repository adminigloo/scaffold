import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BROWSER_ERROR_COUNT_MAX,
  BROWSER_ERRORS_KEPT,
  createTicket,
  getTicket,
  submitPayloadSchema,
  trimBrowserErrors,
} from "../index.js";
import { trimClientMetadata, withoutRequestDetails } from "../browser-errors.js";
import { createTestDb, report, tenant, type TestDb } from "./pglite.js";

/**
 * 0.15.0 (Ask Lou's 2b61bf77 and 939978cd):
 *
 *   - The same browser error repeated is ONE entry with how many times it
 *     happened and when it first did, so a console error that fires five
 *     times takes one of the 20 places, not five of them.
 *   - tRPC's logged request is kept without its request number, in the
 *     format a browser really logs it, so two failures of one request group.
 *   - Which picture a report sent (`screenshotView`) is kept, beside a picture.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.close();
});

/**
 * What tRPC's loggerLink writes in a browser (colour mode "css"): its parts
 * joined with spaces, then three style strings and the request's inputs and
 * result. The 0.5 widget sends the arguments joined as they are; 0.6 applies
 * the directives (see the widget's consoleCapture).
 */
function rawRequestLog(type: string, id: number, path: string, inputs: unknown): string {
  return [
    ["%c", "<<", type, `#${id}`, `%c${path}%c`, "%O"].join(" "),
    "\n    background-color: #904dfc;\n    color: white;\n    padding: 2px;\n  ",
    "\n    background-color: #904dfc; font-weight: bold;",
    "\n    background-color: #904dfc; font-weight: normal;",
    JSON.stringify(inputs),
  ].join(" ");
}

const consoleError = (message: string, timestamp: number, extra: Record<string, unknown> = {}) => ({
  id: `e${timestamp}`,
  type: "consoleError",
  message,
  timestamp,
  ...extra,
});

describe("repeats of one browser error are one entry", () => {
  it("counts them, keeps the newest's time and id, and says when the first was", () => {
    const stored = trimBrowserErrors([
      consoleError("Chart failed to draw", 10),
      consoleError("Chart failed to draw", 20),
      consoleError("Something else", 25),
      consoleError("Chart failed to draw", 30),
    ]);
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({ id: "e30", message: "Chart failed to draw", timestamp: 30, count: 3, firstTimestamp: 10 });
    // Once is stored exactly as before grouping: no count, no first time.
    expect(stored[1]).toEqual({ id: "e25", type: "consoleError", message: "Something else", timestamp: 25 });
  });

  it("keeps the 20 newest DIFFERENT errors, however often one of them repeated", () => {
    const sent = [
      ...Array.from({ length: 30 }, (_, i) => consoleError("noisy", 100 + i)),
      ...Array.from({ length: 25 }, (_, i) => consoleError(`distinct ${i}`, i)),
    ];
    const stored = trimBrowserErrors(sent);
    expect(stored).toHaveLength(BROWSER_ERRORS_KEPT);
    expect(stored[0]).toMatchObject({ message: "noisy", count: 30, firstTimestamp: 100 });
    expect(stored.filter((error) => error.message.startsWith("distinct"))).toHaveLength(BROWSER_ERRORS_KEPT - 1);
  });

  it("groups two failures of the same tRPC request whatever their inputs and request numbers", () => {
    const first = rawRequestLog("mutation", 3, "budget.saveLine", { input: { amount: 1 } });
    const second = rawRequestLog("mutation", 9, "budget.saveLine", { input: { amount: 2, note: "Payroll for Smith" } });
    const stored = trimBrowserErrors([consoleError(first, 1), consoleError(second, 2)]);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ message: "<< mutation budget.saveLine (request details left out)", count: 2, firstTimestamp: 1 });
    expect(JSON.stringify(stored)).not.toMatch(/Smith|amount/);
  });

  it("keeps failed requests with different request ids apart, so each still links to its own server error", () => {
    const failed = (requestId: string, timestamp: number) => ({
      id: requestId,
      type: "failedRequest",
      message: "POST /api/export → 500",
      url: "/api/export",
      requestId,
      timestamp,
    });
    const stored = trimBrowserErrors([failed("req-a", 1), failed("req-b", 2), failed("req-b", 3)]);
    expect(stored.map((error) => [error.requestId, error.count ?? 1])).toEqual([
      ["req-b", 2],
      ["req-a", 1],
    ]);
  });

  it("tells errors from different places apart: same message, another script, line or kind", () => {
    const stored = trimBrowserErrors([
      { id: "a", type: "error", message: "boom", url: "/a.js", lineNumber: 1, timestamp: 1 },
      { id: "b", type: "error", message: "boom", url: "/b.js", lineNumber: 1, timestamp: 2 },
      { id: "c", type: "error", message: "boom", url: "/a.js", lineNumber: 2, timestamp: 3 },
      { id: "d", type: "consoleError", message: "boom", timestamp: 4 },
    ]);
    expect(stored).toHaveLength(4);
    expect(stored.every((error) => error.count === undefined)).toBe(true);
  });

  it("groups messages that differ only past the 500-character cut", () => {
    const long = "x".repeat(600);
    const stored = trimBrowserErrors([consoleError(`${long}A`, 1), consoleError(`${long}B`, 2)]);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.count).toBe(2);
  });

  it("is idempotent: trimming a grouped list again (as createTicket does) keeps the counts", () => {
    const once = trimBrowserErrors([consoleError("again", 1), consoleError("again", 2), consoleError("again", 3), consoleError("other", 4)]);
    expect(trimBrowserErrors(once, { ties: "keep-order" })).toEqual(once);
    expect(trimBrowserErrors(once)).toEqual(once);
  });

  it("never trusts a count it couldn't have made: not a whole number, below 1, or huge", () => {
    const stored = trimBrowserErrors([
      consoleError("a", 1, { count: "5" }),
      consoleError("b", 2, { count: 0 }),
      consoleError("c", 3, { count: 2.5 }),
      consoleError("d", 4, { count: 1e12, firstTimestamp: 0 }),
      consoleError("e", 5, { count: 3, firstTimestamp: 99 }),
    ]);
    const counts = Object.fromEntries(stored.map((error) => [error.message, [error.count, error.firstTimestamp]]));
    expect(counts.a).toEqual([undefined, undefined]);
    expect(counts.b).toEqual([undefined, undefined]);
    expect(counts.c).toEqual([undefined, undefined]);
    expect(counts.d).toEqual([BROWSER_ERROR_COUNT_MAX, 0]);
    // A "first" time after the error itself is no first time: its own time is.
    expect(counts.e).toEqual([3, 5]);
  });

  it("survives the submit schema: the counts are part of what a report stores", () => {
    const parsed = submitPayloadSchema.parse(report(undefined, { recentErrors: [consoleError("twice", 1), consoleError("twice", 2)] }));
    expect(parsed.recentErrors).toEqual([{ id: "e2", type: "consoleError", message: "twice", timestamp: 2, count: 2, firstTimestamp: 1 }]);
  });

  it("is stored grouped on the ticket, and the count survives createTicket's second trim", async () => {
    const a = tenant();
    const created = await createTicket(t.db, {
      tenantId: a,
      payload: submitPayloadSchema.parse(report(undefined, { recentErrors: Array.from({ length: 6 }, (_, i) => consoleError("loop", i + 1)) })),
    });
    const ticket = await getTicket(t.db, a, created.id);
    expect(ticket!.recentErrors).toEqual([{ id: "e6", type: "consoleError", message: "loop", timestamp: 6, count: 6, firstTimestamp: 1 }]);
  });
});

describe("tRPC's request log, in every format a browser sends it", () => {
  const INPUTS = { input: { companyId: 169, amount: 125000, note: "Payroll for Smith" }, result: { error: { message: "boom" } }, elapsedMs: 41 };

  it("the raw css-mode line (0.5 widgets): the path between colour codes", () => {
    expect(withoutRequestDetails(rawRequestLog("mutation", 12, "budget.saveLine", INPUTS))).toBe(
      "<< mutation budget.saveLine (request details left out)",
    );
  });

  it("the same line as the 0.6 widget records it, directives applied", () => {
    expect(withoutRequestDetails('<< mutation #12 budget.saveLine {input: {companyId: 169, amount: 125000}, result: {…}}')).toBe(
      "<< mutation budget.saveLine (request details left out)",
    );
  });

  it("the plain form tRPC writes with colours off", () => {
    expect(withoutRequestDetails('<< query #4 cashFlowData.getCashFlowStatement {"input":{"companyId":169}}')).toBe(
      "<< query cashFlowData.getCashFlowStatement (request details left out)",
    );
  });

  it("a request going out (>>), a subscription, and a hyphenated path", () => {
    expect(withoutRequestDetails('%c >> subscription #2 %cchat.on-message%c %O {"input":{}}')).toBe(
      ">> subscription chat.on-message (request details left out)",
    );
  });

  it("leaves every other message alone", () => {
    for (const message of ["Chart failed to draw: no canvas", "<< not a request", "query #4 missing direction", "%c styled but not tRPC"]) {
      expect(withoutRequestDetails(message)).toBe(message);
    }
  });
});

describe("which picture a report sent (screenshotView)", () => {
  it("keeps 'screen' and 'page' and drops anything else", () => {
    const base = report().clientMetadata;
    expect((trimClientMetadata({ ...base, screenshotView: "page" }) as { screenshotView?: string }).screenshotView).toBe("page");
    expect((trimClientMetadata({ ...base, screenshotView: "screen" }) as { screenshotView?: string }).screenshotView).toBe("screen");
    expect("screenshotView" in (trimClientMetadata({ ...base, screenshotView: "<img onerror>" }) as object)).toBe(false);
    expect("screenshotView" in (trimClientMetadata(base) as object)).toBe(false);
  });

  it("the submit schema takes it and stores it beside a picture", async () => {
    const a = tenant();
    const payload = submitPayloadSchema.parse(
      report(undefined, { screenshotUrl: "https://store.test/shot.jpg", clientMetadata: { ...report().clientMetadata, screenshotView: "page" } }),
    );
    const created = await createTicket(t.db, { tenantId: a, payload });
    const ticket = await getTicket(t.db, a, created.id);
    expect((ticket!.clientMetadata as { screenshotView?: string }).screenshotView).toBe("page");
  });

  it("is dropped from a report without a picture: there is nothing for it to describe", async () => {
    const a = tenant();
    const payload = submitPayloadSchema.parse(report(undefined, { clientMetadata: { ...report().clientMetadata, screenshotView: "page" } }));
    const created = await createTicket(t.db, { tenantId: a, payload });
    const ticket = await getTicket(t.db, a, created.id);
    expect("screenshotView" in (ticket!.clientMetadata as object)).toBe(false);
  });

  it("a value the schema doesn't know refuses nothing: it is dropped before validation", () => {
    const parsed = submitPayloadSchema.parse(report(undefined, { clientMetadata: { ...report().clientMetadata, screenshotView: "everything" } }));
    expect("screenshotView" in parsed.clientMetadata).toBe(false);
  });
});
