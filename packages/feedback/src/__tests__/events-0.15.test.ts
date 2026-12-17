import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEpic, createFeedbackAdminHandlers, createTicket, submitPayloadSchema, type FeedbackEvent } from "../index.js";
import { createTestDb, report, tenant, type TestDb } from "./pglite.js";

/**
 * 0.15 (QA 2026-12-16): the team's other actions reach `onEvent` too — a
 * ticket archived, brought back or assigned; an epic made, moved to another
 * status, given or relieved of tickets, deleted — each naming the staff
 * member, so an app's audit log has a row for them. A no-op (archiving an
 * archived ticket, a status set to what it already is) tells nobody.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.close();
});

function handlers(events: FeedbackEvent[]) {
  return createFeedbackAdminHandlers({
    db: t.db,
    resolveTenant: (req) => /\/api\/app\/([^/]+)\/feedback\//.exec(new URL(req.url).pathname)?.[1] ?? null,
    authorize: () => ({ userId: "user-dallin" }),
    staffName: () => "Dallin",
    onEvent: (event) => void events.push(event),
  });
}

function post(tenantId: string, path: string, body: unknown = {}) {
  return new Request(`http://localhost/api/app/${tenantId}/feedback/v1/admin/${path}`, {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function plantTicket(tenantId: string) {
  return createTicket(t.db, { tenantId, payload: submitPayloadSchema.parse(report("The export button does nothing when the table is empty.")) });
}

describe("ticket.assigned, ticket.archived, ticket.unarchived", () => {
  it("each is told once, naming the ticket and the staff member", async () => {
    const a = tenant();
    const ticket = await plantTicket(a);
    const events: FeedbackEvent[] = [];
    const h = handlers(events);
    expect((await h.handle(post(a, `tickets/${ticket.id}/assign`, { assignee: "Lou" }))).status).toBe(200);
    expect((await h.handle(post(a, `tickets/${ticket.id}/archive`))).status).toBe(200);
    // Already archived: the answer says so and nobody is told again.
    expect(((await (await h.handle(post(a, `tickets/${ticket.id}/archive`))).json()) as { archived: boolean }).archived).toBe(false);
    expect((await h.handle(post(a, `tickets/${ticket.id}/unarchive`))).status).toBe(200);
    expect((await h.handle(post(a, `tickets/${ticket.id}/assign`, { assignee: null }))).status).toBe(200);
    const base = { tenantId: a, ticketId: ticket.id, ticketNumber: ticket.ticketNumber, title: "The export button does nothing when the table is empty.", userId: "user-dallin" };
    expect(events).toEqual([
      { type: "ticket.assigned", ...base, assignee: "Lou" },
      { type: "ticket.archived", ...base },
      { type: "ticket.unarchived", ...base },
      { type: "ticket.assigned", ...base, assignee: null },
    ]);
  });

  it("another company's ticket is not found and tells nobody", async () => {
    const a = tenant();
    const b = tenant();
    const ticket = await plantTicket(b);
    const events: FeedbackEvent[] = [];
    const h = handlers(events);
    for (const action of ["archive", "unarchive"]) expect((await h.handle(post(a, `tickets/${ticket.id}/${action}`))).status).toBe(404);
    expect((await h.handle(post(a, `tickets/${ticket.id}/assign`, { assignee: "Lou" }))).status).toBe(404);
    expect(events).toEqual([]);
  });
});

describe("epic.created, epic.status_changed, epic.tickets_changed, epic.deleted", () => {
  it("the whole life of an epic, each step told once", async () => {
    const a = tenant();
    const ticket = await plantTicket(a);
    const events: FeedbackEvent[] = [];
    const h = handlers(events);
    const made = await h.handle(post(a, "epics", { name: "Checkout polish" }));
    expect(made.status).toBe(201);
    const epic = ((await made.json()) as { epic: { id: string } }).epic;
    expect((await h.handle(post(a, `epics/${epic.id}/tickets`, { add: [ticket.id] }))).status).toBe(200);
    // Adding a ticket already in it changes nothing.
    expect((await h.handle(post(a, `epics/${epic.id}/tickets`, { add: [ticket.id] }))).status).toBe(200);
    expect((await h.handle(post(a, `epics/${epic.id}/status`, { status: "in_progress" }))).status).toBe(200);
    expect((await h.handle(post(a, `epics/${epic.id}/status`, { status: "in_progress" }))).status).toBe(200);
    expect((await h.handle(post(a, `epics/${epic.id}/tickets`, { remove: [ticket.id] }))).status).toBe(200);
    expect((await h.handle(post(a, `epics/${epic.id}/delete`))).status).toBe(200);
    const base = { tenantId: a, epicId: epic.id, name: "Checkout polish", userId: "user-dallin" };
    expect(events).toEqual([
      { type: "epic.created", ...base },
      { type: "epic.tickets_changed", ...base, added: 1, removed: 0 },
      { type: "epic.status_changed", ...base, fromStatus: "open", toStatus: "in_progress" },
      { type: "epic.tickets_changed", ...base, added: 0, removed: 1 },
      { type: "epic.deleted", ...base },
    ]);
  });

  it("another company's epic is not found and tells nobody", async () => {
    const a = tenant();
    const b = tenant();
    const epic = await createEpic(t.db, b, { name: "Theirs" }, { id: null, name: "Someone" });
    const events: FeedbackEvent[] = [];
    const h = handlers(events);
    expect((await h.handle(post(a, `epics/${epic.id}/status`, { status: "completed" }))).status).toBe(404);
    expect((await h.handle(post(a, `epics/${epic.id}/tickets`, { add: [] }))).status).toBe(404);
    expect((await h.handle(post(a, `epics/${epic.id}/delete`))).status).toBe(404);
    expect(events).toEqual([]);
  });
});
