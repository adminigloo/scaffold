import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createFeedbackAdminHandlers,
  createTicket,
  linkServerErrors,
  requestIdsOf,
  safeErrorHref,
  serverErrorWindow,
  submitPayloadSchema,
  type FindServerErrors,
  type ServerErrorQuery,
  type ServerErrorRecord,
} from "../index.js";
import { createTestDb, report, tenant, type TestDb } from "./pglite.js";

/**
 * 0.14.0: a ticket's server errors, through the host's own error log
 * (`findServerErrors`): by request id first, else the 15 minutes before the
 * report. An earlier app's ticket-to-error linking, as an adapter.
 */

const REPORTED = new Date("2026-12-07T17:30:00Z");
const at = (minutesBefore: number) => new Date(REPORTED.getTime() - minutesBefore * 60_000);

describe("linkServerErrors", () => {
  const window = serverErrorWindow(REPORTED);

  it("prefers the errors logged under the report's request ids, newest first", () => {
    const linked = linkServerErrors(
      [
        { id: "a", message: "unrelated, but in the window", occurredAt: at(1) },
        { id: "b", message: "export failed", occurredAt: at(3), requestId: "req-1" },
        { id: "c", message: "export failed again", occurredAt: at(2), requestId: "req-2" },
        { id: "d", message: "old, same request", occurredAt: at(90), requestId: "req-1" },
      ],
      { requestIds: ["req-1", "req-2"], ...window },
    );
    expect(linked.map((error) => [error.id, error.matchedBy])).toEqual([
      ["c", "requestId"],
      ["b", "requestId"],
      ["d", "requestId"],
    ]);
  });

  it("falls back to the 15 minutes before the report (and the minute after) when no id matches", () => {
    const linked = linkServerErrors(
      [
        { id: "too-old", message: "x", occurredAt: at(16) },
        { id: "edge", message: "x", occurredAt: at(15) },
        { id: "recent", message: "x", occurredAt: at(0.5).toISOString() },
        { id: "just-after", message: "x", occurredAt: at(-0.5) },
        { id: "too-late", message: "x", occurredAt: at(-2) },
        { id: "no-time", message: "x", occurredAt: "not a date" },
      ],
      { requestIds: ["req-9"], ...window },
    );
    expect(linked.map((error) => error.id)).toEqual(["just-after", "recent", "edge"]);
    expect(linked.every((error) => error.matchedBy === "time")).toBe(true);
  });

  it("keeps at most 10, and only safe links", () => {
    const many: ServerErrorRecord[] = Array.from({ length: 14 }, (_, i) => ({ id: `e${i}`, message: "m", occurredAt: at(i / 2) }));
    expect(linkServerErrors(many, { requestIds: [], ...window })).toHaveLength(10);
    const [script, path, offsite, http] = [
      "javascript:alert(1)",
      "/admin/errors/42",
      "//evil.test/x",
      "https://errors.example.test/e/1",
    ].map((href) => linkServerErrors([{ id: "x", message: "m", occurredAt: at(1), href }], { requestIds: [], ...window })[0]!.href);
    expect([script, path, offsite, http]).toEqual([null, "/admin/errors/42", null, "https://errors.example.test/e/1"]);
  });

  it("never links a path a browser reads as another site: a backslash, or a control character", () => {
    const backslash = String.fromCharCode(92);
    const hrefs = [
      `/${backslash}evil.test/x`, // a browser reads /\ as //
      `/${String.fromCharCode(9)}/evil.test`, // a browser drops the tab: //evil.test
      `/admin/errors/1${String.fromCharCode(10)}`,
      `/admin/errors/1${String.fromCharCode(127)}`,
      ` /admin/errors/1`,
    ];
    for (const href of hrefs) {
      expect(linkServerErrors([{ id: "x", message: "m", occurredAt: at(1), href }], { requestIds: [], ...window })[0]!.href, JSON.stringify(href)).toBeNull();
    }
    expect(safeErrorHref("/admin/errors/1?tab=stack#top")).toBe("/admin/errors/1?tab=stack#top");
    expect(safeErrorHref(`https://errors.example.test/a${backslash}b`)).toBe(`https://errors.example.test/a${backslash}b`);
  });

  it("shows each id once, even when the host's lookup repeats a row", () => {
    const linked = linkServerErrors(
      [
        { id: "a", message: "m", occurredAt: at(2), requestId: "req-1" },
        { id: "a", message: "m", occurredAt: at(1), requestId: "req-1" },
        { id: "b", message: "m", occurredAt: at(3), requestId: "req-1" },
      ],
      { requestIds: ["req-1"], ...window },
    );
    expect(linked.map((error) => error.id)).toEqual(["a", "b"]);
    const byTime = linkServerErrors(
      [
        { id: "t", message: "m", occurredAt: at(4) },
        { id: "t", message: "m", occurredAt: at(5) },
      ],
      { requestIds: [], ...window },
    );
    expect(byTime.map((error) => error.id)).toEqual(["t"]);
  });

  it("a one-row-per-error log: an error that happened again after the report is still found, by its life overlapping the window", () => {
    const days = (n: number) => new Date(REPORTED.getTime() + n * 86_400_000);
    const linked = linkServerErrors(
      [
        // First seen weeks ago, seen again a day after the report: the row's
        // request id and last-seen time are the later occurrence's now.
        { id: "recurring", message: "Export failed", firstSeenAt: days(-21), occurredAt: days(1), requestId: "req-later" },
        // Over before the window began.
        { id: "ended", message: "x", firstSeenAt: days(-21), occurredAt: at(20) },
        // Began after the window closed.
        { id: "later", message: "x", firstSeenAt: at(-5), occurredAt: days(1) },
        // A first-seen that can't be read is no first-seen: only occurredAt counts.
        { id: "bad-first", message: "x", firstSeenAt: "not a date", occurredAt: days(1) },
      ],
      { requestIds: ["req-abc"], ...window },
    );
    expect(linked.map((error) => [error.id, error.matchedBy])).toEqual([["recurring", "time"]]);
    expect(linked[0]!.firstSeenAt).toBe(days(-21).toISOString());
    expect(linked[0]!.occurredAt).toBe(days(1).toISOString());
    // A row from a log with a row per occurrence has no first-seen.
    expect(linkServerErrors([{ id: "x", message: "m", occurredAt: at(1) }], { requestIds: [], ...window })[0]!.firstSeenAt).toBeNull();
  });
});

describe("requestIdsOf", () => {
  it("reads the ids off a ticket's stored browser errors, newest first, once each", () => {
    expect(
      requestIdsOf([
        { type: "failedRequest", requestId: "old", timestamp: 1 },
        { type: "error", timestamp: 5 },
        { type: "failedRequest", requestId: "new", timestamp: 9 },
        { type: "failedRequest", requestId: "old", timestamp: 3 },
      ]),
    ).toEqual(["new", "old"]);
    expect(requestIdsOf(null)).toEqual([]);
  });
});

describe("the admin ticket route asks the host's log", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(async () => {
    await t.close();
  });

  async function fileTicket(tenantId: string) {
    return createTicket(t.db, {
      tenantId,
      payload: submitPayloadSchema.parse(
        report(undefined, {
          recentErrors: [{ id: "e1", type: "failedRequest", message: "POST /api/export → 500", timestamp: Date.now(), requestId: "req-abc" }],
        }),
      ),
    });
  }

  function get(tenantId: string, path: string): Request {
    return new Request(`http://localhost/api/app/${tenantId}/feedback/v1/admin/tickets/${path}`, { headers: { "sec-fetch-site": "same-origin" } });
  }

  type Find = (query: ServerErrorQuery) => unknown;

  function handlers(findServerErrors?: Find, errors: unknown[] = []) {
    return createFeedbackAdminHandlers({
      db: t.db,
      resolveTenant: (req) => /\/api\/app\/([^/]+)\/feedback\//.exec(new URL(req.url).pathname)?.[1] ?? null,
      authorize: () => ({ userId: "u1" }),
      onError: (error) => void errors.push(error),
      ...(findServerErrors ? { findServerErrors: findServerErrors as FindServerErrors } : {}),
    });
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("the ticket only says a log is wired; its own route passes the report's ids and window and answers the links", async () => {
    const a = tenant();
    const ticket = await fileTicket(a);
    const asked: ServerErrorQuery[] = [];
    const { handle } = handlers((query) => {
      asked.push(query);
      return [
        { id: "log-1", message: "TypeError in export.run", occurredAt: new Date(), requestId: "req-abc", where: "export.run", href: "/admin/errors/log-1" },
        { id: "log-2", message: "something else", occurredAt: new Date() },
      ];
    });
    const opened = (await (await handle(get(a, ticket.id))).json()) as { ticket: Record<string, unknown> };
    expect(opened.ticket.serverErrorLog).toBe(true);
    expect("serverErrors" in opened.ticket).toBe(false);
    expect(asked).toHaveLength(0);

    const res = await handle(get(a, `${ticket.id}/server-errors`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { serverErrors: Array<{ id: string; matchedBy: string; href: string }>; unavailable?: boolean };
    expect(body.serverErrors).toEqual([expect.objectContaining({ id: "log-1", matchedBy: "requestId", href: "/admin/errors/log-1" })]);
    expect(body.unavailable).toBeUndefined();
    expect(asked[0]).toMatchObject({ tenantId: a, ticketId: ticket.id, requestIds: ["req-abc"], pathname: "/reports" });
    expect(asked[0]!.to.getTime() - asked[0]!.from.getTime()).toBe(16 * 60_000);
  });

  it("a slow error log never holds up the ticket: opening it doesn't ask the log", async () => {
    const a = tenant();
    const ticket = await fileTicket(a);
    let asked = 0;
    const { handle } = handlers(() => {
      asked += 1;
      return new Promise(() => undefined); // never answers
    });
    const res = await handle(get(a, ticket.id));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ticket: { description: string } }).ticket.description).toContain("export button");
    expect(asked).toBe(0);
  });

  it("a lookup that throws answers unavailable, never an empty list (a false all-clear)", async () => {
    const a = tenant();
    const ticket = await fileTicket(a);
    const errors: unknown[] = [];
    const { handle } = handlers(() => {
      throw new Error("error log is down");
    }, errors);
    const res = await handle(get(a, `${ticket.id}/server-errors`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ serverErrors: null, unavailable: true });
    expect(errors).toHaveLength(1);
  });

  it("a lookup that takes longer than 4 seconds answers unavailable, and is reported", async () => {
    const a = tenant();
    const ticket = await fileTicket(a);
    const errors: unknown[] = [];
    let called!: () => void;
    const asked = new Promise<void>((resolve) => (called = resolve));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { handle } = handlers(() => {
      called();
      return new Promise(() => undefined); // the log never answers
    }, errors);
    const pending = handle(get(a, `${ticket.id}/server-errors`));
    await asked;
    // Not a moment before the limit.
    await vi.advanceTimersByTimeAsync(3999);
    let settled = false;
    void pending.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const res = await pending;
    expect(await res.json()).toEqual({ serverErrors: null, unavailable: true });
    expect(String(errors[0])).toContain("longer than 4 seconds");
  });

  it("an answer that isn't a list is the adapter failing: unavailable, not none", async () => {
    const a = tenant();
    const ticket = await fileTicket(a);
    const errors: unknown[] = [];
    const { handle } = handlers(() => ({ rows: [] }), errors);
    expect(await (await handle(get(a, `${ticket.id}/server-errors`))).json()).toEqual({ serverErrors: null, unavailable: true });
    expect(errors).toHaveLength(1);
  });

  it("an empty list from the log is 'none found': the log was asked and had nothing", async () => {
    const a = tenant();
    const ticket = await fileTicket(a);
    const { handle } = handlers(() => []);
    expect(await (await handle(get(a, `${ticket.id}/server-errors`))).json()).toEqual({ serverErrors: [] });
  });

  it("without findServerErrors the ticket says nothing new, and the route has nothing to show", async () => {
    const a = tenant();
    const ticket = await fileTicket(a);
    const { handle } = handlers();
    const body = (await (await handle(get(a, ticket.id))).json()) as { ticket: Record<string, unknown> };
    expect("serverErrorLog" in body.ticket).toBe(false);
    expect("serverErrors" in body.ticket).toBe(false);
    expect(await (await handle(get(a, `${ticket.id}/server-errors`))).json()).toEqual({ serverErrors: null });
  });

  it("another company's ticket is not found, and its log is never asked", async () => {
    const a = tenant();
    const b = tenant();
    const ticket = await fileTicket(a);
    let asked = 0;
    const res = await handlers(() => {
      asked += 1;
      return [];
    }).handle(get(b, `${ticket.id}/server-errors`));
    expect(res.status).toBe(404);
    expect(asked).toBe(0);
  });
});
