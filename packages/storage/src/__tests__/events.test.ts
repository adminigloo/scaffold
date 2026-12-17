import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StorageEvent } from "../handlers.js";
import type { FileResponse } from "../wire.js";
import { createTestDb, PNG, tenant, type TestDb } from "./pglite.js";
import { buildWorld, handlersFor, Members, OWNER_PERMISSIONS, readJson, request, upload, assertNoPrivateKeyLeaked } from "./world.js";

/**
 * 0.4 (QA 2026-12-16): `onEvent` is told after a file is added or removed
 * through the admin routes — who did it, which file, how big — so an app's
 * audit log has a row for it. Told after the write, awaited before the
 * answer, contained: a listener that throws goes to onError and the upload
 * still answers 201.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  assertNoPrivateKeyLeaked();
  await t.close();
});

function setup(listener?: (event: StorageEvent) => void | Promise<void>, onError?: (error: unknown, context: { tenantId: string | null; route: string }) => void) {
  const w = buildWorld(t);
  const members = new Members();
  const a = tenant();
  members.set(a, "owner", OWNER_PERMISSIONS);
  return { w, a, h: handlersFor(w, members, { ...(listener ? { onEvent: listener } : {}), ...(onError ? { onError } : {}) }) };
}

describe("file.added and file.removed", () => {
  it("an upload to the library is told, as the person who uploaded it; removing it is told too", async () => {
    const events: StorageEvent[] = [];
    const { a, h } = setup((event) => void events.push(event));
    const res = await h.handle(upload(a, "owner", "v1/admin/files", PNG, { filename: "before.png" }));
    expect(res.status).toBe(201);
    const { file } = await readJson<FileResponse>(res);
    expect(events).toEqual([
      { type: "file.added", tenantId: a, fileId: file.id, name: "before.png", bytes: PNG.byteLength, purpose: "library", record: null, userId: "owner" },
    ]);
    const gone = await h.handle(request(a, "owner", `v1/admin/files/${file.id}/remove`, { method: "POST", json: {} }));
    expect(gone.status).toBe(200);
    expect(events).toHaveLength(2);
    expect(events[1]).toEqual({ type: "file.removed", tenantId: a, fileId: file.id, name: "before.png", bytes: PNG.byteLength, purpose: "library", record: null, userId: "owner" });
  });

  it("a listener that throws goes to onError and the upload still answers; a refused upload tells nobody", async () => {
    const events: StorageEvent[] = [];
    const errors: Array<{ error: unknown; route: string }> = [];
    const { a, h } = setup(
      (event) => {
        events.push(event);
        throw new Error("audit table is away");
      },
      (error, context) => void errors.push({ error, route: context.route }),
    );
    const res = await h.handle(upload(a, "owner", "v1/admin/files", PNG));
    expect(res.status).toBe(201);
    expect(events).toHaveLength(1);
    expect(errors).toEqual([{ error: expect.any(Error), route: "event:file.added" }]);
    // Not a file type the library takes: refused, and no event for it.
    const refused = await h.handle(upload(a, "owner", "v1/admin/files", new TextEncoder().encode("#!/bin/sh"), { filename: "run.sh", type: "application/x-sh" }));
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(events).toHaveLength(1);
  });

  it("without onEvent nothing changes", async () => {
    const { a, h } = setup();
    expect((await h.handle(upload(a, "owner", "v1/admin/files", PNG))).status).toBe(201);
  });
});
