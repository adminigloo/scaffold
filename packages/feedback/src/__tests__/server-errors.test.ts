import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createFeedbackAdminHandlers,
  createTicket,
  linkServerErrors,
  requestIdsOf,
  serverErrorWindow,
  submitPayloadSchema,
  type ServerErrorQuery,
  type ServerErrorRecord,
} from "../index.js";
import { createTestDb, report, tenant, type TestDb } from "./pglite.js";

/**
 * 0.14.0: a ticket's server errors, through the host's own error log
 * (`findServerErrors`): by request id first, else the 15 minutes before the
 * report. Ask Lou's ticket-to-error linking, as an adapter.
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

  function get(tenantId: string, ticketId: string): Request {
    return new Request(`http://localhost/api/app/${tenantId}/feedback/v1/admin/tickets/${ticketId}`, { headers: { "sec-fetch-site": "same-origin" } });
  }

  function handlers(findServerErrors?: (query: ServerErrorQuery) => ServerErrorRecord[] | Promise<ServerErrorRecord[]>, errors: unknown[] = []) {
    return createFeedbackAdminHandlers({
      db: t.db,
      resolveTenant: (req) => /\/api\/app\/([^/]+)\/feedback\//.exec(new URL(req.url).pathname)?.[1] ?? null,
      authorize: () => ({ userId: "u1" }),
      onError: (error) => void errors.push(error),
      ...(findServerErrors ? { findServerErrors } : {}),
    });
  }

  it("passes the report's request ids and window, and answers the linked errors", async () => {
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
    const res = await handle(get(a, ticket.id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ticket: { serverErrors: Array<{ id: string; matchedBy: string; href: string }> } };
    expect(body.ticket.serverErrors).toEqual([expect.objectContaining({ id: "log-1", matchedBy: "requestId", href: "/admin/errors/log-1" })]);
    expect(asked[0]).toMatchObject({ tenantId: a, ticketId: ticket.id, requestIds: ["req-abc"], pathname: "/reports" });
    expect(asked[0]!.to.getTime() - asked[0]!.from.getTime()).toBe(16 * 60_000);
  });

  it("a lookup that throws costs the section, never the ticket", async () => {
    const a = tenant();
    const ticket = await fileTicket(a);
    const errors: unknown[] = [];
    const { handle } = handlers(() => {
      throw new Error("error log is down");
    }, errors);
    const res = await handle(get(a, ticket.id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ticket: { serverErrors: unknown[]; description: string } };
    expect(body.ticket.serverErrors).toEqual([]);
    expect(body.ticket.description).toContain("export button");
    expect(errors).toHaveLength(1);
  });

  it("without findServerErrors the ticket has no serverErrors at all (as before)", async () => {
    const a = tenant();
    const ticket = await fileTicket(a);
    const res = await handlers().handle(get(a, ticket.id));
    const body = (await res.json()) as { ticket: Record<string, unknown> };
    expect("serverErrors" in body.ticket).toBe(false);
  });
});
