import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findOrCreateCustomer } from "../customers.js";
import { createCustomersAdminHandlers, type CustomersEvent } from "../server.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * 0.4 (QA 2026-12-16): the staff routes tell `onEvent` after a customer is
 * made, changed or merged, naming the fields that changed, so an app's audit
 * log has "edited the notes on Pat Customer" and the timeline can show it.
 * A change that changed nothing tells nobody; a throwing listener goes to
 * onError and the change stands.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.close();
});

function handler(events: CustomersEvent[], listener?: (event: CustomersEvent) => void | Promise<void>, onError?: (error: unknown) => void) {
  return createCustomersAdminHandlers({
    db: t.db,
    resolveTenant: (req) => new URL(req.url).pathname.split("/")[3] ?? null,
    authorize: () => ({ userId: "u1" }),
    onEvent: async (event) => {
      events.push(event);
      await listener?.(event);
    },
    ...(onError ? { onError } : {}),
  });
}

function post(tenantId: string, path: string, body: unknown) {
  return new Request(`https://app.test/api/app/${tenantId}/customers/v1/admin/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  });
}

describe("customer.created, customer.updated, customer.merged", () => {
  it("an edit names the fields it touched, as the staff member; the same values again tell nobody", async () => {
    const a = tenant();
    const { customer } = await findOrCreateCustomer(t.db, { tenantId: a, name: "Pat Customer", email: "pat@example.test" });
    const events: CustomersEvent[] = [];
    const h = handler(events);
    const res = await h.handle(post(a, `customers/${customer.id}`, { notes: "Gate code 4411. Dog in the yard." }));
    expect(res.status).toBe(200);
    expect(events).toEqual([{ type: "customer.updated", tenantId: a, customerId: customer.id, name: "Pat Customer", changedFields: ["notes"], userId: "u1" }]);
    // Nothing changed: no event.
    expect((await h.handle(post(a, `customers/${customer.id}`, { notes: "Gate code 4411. Dog in the yard." }))).status).toBe(200);
    expect(events).toHaveLength(1);
    // Two fields at once.
    expect((await h.handle(post(a, `customers/${customer.id}`, { name: "Pat Customer-Lee", phone: "415 555 0199" }))).status).toBe(200);
    expect(events[1]).toMatchObject({ type: "customer.updated", changedFields: ["name", "phones"] });
  });

  it("a new customer is told with the fields given; a merge names the one folded in", async () => {
    const a = tenant();
    const events: CustomersEvent[] = [];
    const h = handler(events);
    const made = await h.handle(post(a, "customers", { name: "Sam Spare", email: "sam@example.test" }));
    expect(made.status).toBe(201);
    const sam = ((await made.json()) as { customer: { id: string } }).customer;
    expect(events).toEqual([{ type: "customer.created", tenantId: a, customerId: sam.id, name: "Sam Spare", changedFields: ["name", "emails"], userId: "u1" }]);
    const { customer: keep } = await findOrCreateCustomer(t.db, { tenantId: a, name: "Sam Keeper", phone: "415 555 0100" });
    expect((await h.handle(post(a, `customers/${keep.id}/merge`, { mergeId: sam.id }))).status).toBe(200);
    expect(events[1]).toMatchObject({ type: "customer.merged", tenantId: a, customerId: keep.id, mergedFrom: sam.id, userId: "u1" });
    expect(events[1]!.changedFields).toContain("emails");
  });

  it("a listener that throws goes to onError and the edit stands; a refused edit tells nobody", async () => {
    const a = tenant();
    const { customer } = await findOrCreateCustomer(t.db, { tenantId: a, name: "Quiet Customer" });
    const events: CustomersEvent[] = [];
    const errors: unknown[] = [];
    const h = handler(
      events,
      () => {
        throw new Error("audit is away");
      },
      (error) => void errors.push(error),
    );
    const res = await h.handle(post(a, `customers/${customer.id}`, { notes: "Prefers mornings." }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { customer: { notes: string } }).customer.notes).toBe("Prefers mornings.");
    expect(errors).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect((await h.handle(post(a, `customers/${customer.id}`, { name: "" }))).status).toBe(400);
    expect(events).toHaveLength(1);
  });
});
