import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./__tests__/pglite.js";
import { isSuppressed } from "./suppression.js";
import { signUnsubscribeToken } from "./tokens.js";
import { createUnsubscribeHandlers } from "./unsubscribe.js";

const SECRET = "a".repeat(40);

describe("createUnsubscribeHandlers", () => {
  let testDb: TestDb;

  beforeEach(async () => {
    testDb = await createTestDb();
  });

  afterEach(async () => {
    await testDb.close();
  });

  function build() {
    return createUnsubscribeHandlers({ db: testDb.db, tables: testDb.tables, secret: SECRET });
  }

  it("a GET never suppresses — it only redirects to the confirm page, token attached", async () => {
    const token = signUnsubscribeToken(SECRET, "sam@example.com");
    const handlers = build();
    const res = await handlers.handle(new Request(`https://example.com/api/signups/v1/unsubscribe?t=${token}`));
    expect(res.status).toBe(303);
    const location = res.headers.get("location") ?? "";
    expect(location).toContain("/unsubscribe");
    expect(location).toContain(`t=${encodeURIComponent(token)}`);
    expect(await isSuppressed(testDb.db, testDb.tables, "sam@example.com")).toBe(false);
  });

  it("a one-click POST suppresses with no page load", async () => {
    const token = signUnsubscribeToken(SECRET, "sam@example.com");
    const handlers = build();
    const res = await handlers.handle(
      new Request(`https://example.com/api/signups/v1/unsubscribe?t=${token}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      }),
    );
    expect(res.status).toBe(200);
    expect(await isSuppressed(testDb.db, testDb.tables, "sam@example.com")).toBe(true);
  });

  it("records the method as one-click vs link", async () => {
    const token = signUnsubscribeToken(SECRET, "sam@example.com");
    const handlers = build();
    await handlers.handle(
      new Request(`https://example.com/api/signups/v1/unsubscribe`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `t=${token}`,
      }),
    );
    const rows = await testDb.db.select().from(testDb.tables.emailSuppressions);
    expect(rows[0]?.method).toBe("link");
  });

  it("an invalid token answers 400 and suppresses nothing", async () => {
    const handlers = build();
    const res = await handlers.handle(
      new Request(`https://example.com/api/signups/v1/unsubscribe?t=garbage`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      }),
    );
    expect(res.status).toBe(400);
    const rows = await testDb.db.select().from(testDb.tables.emailSuppressions);
    expect(rows).toHaveLength(0);
  });

  it("an unrecognized route answers 404", async () => {
    const handlers = build();
    const res = await handlers.handle(new Request("https://example.com/api/signups/v1/nope"));
    expect(res.status).toBe(404);
  });
});
