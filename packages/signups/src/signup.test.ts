import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createTestDb, type TestDb } from "./__tests__/pglite.js";
import { createSignups, type SignupErrorInfo, type SignupEvent } from "./signup.js";
import { suppress } from "./suppression.js";

describe("createSignups().signUp", () => {
  let testDb: TestDb;
  let clock: Date;
  let sendWelcome: Mock<(input: { readonly email: string; readonly source: string; readonly sourcePath: string | null }) => Promise<void>>;
  let onEvent: Mock<(event: SignupEvent) => Promise<void>>;
  let onError: Mock<(info: SignupErrorInfo) => void>;

  beforeEach(async () => {
    testDb = await createTestDb();
    clock = new Date("2026-01-01T00:00:00Z");
    sendWelcome = vi.fn(async () => undefined);
    onEvent = vi.fn(async () => undefined);
    onError = vi.fn();
  });

  afterEach(async () => {
    await testDb.close();
  });

  function build(extra: Partial<Parameters<typeof createSignups>[0]> = {}) {
    return createSignups({
      db: testDb.db,
      tables: testDb.tables,
      sources: ["home", "blog"],
      sendWelcome,
      onEvent,
      onError,
      now: () => clock,
      ...extra,
    });
  }

  async function subscriberRow(email: string) {
    const rows = await testDb.db.select().from(testDb.tables.subscribers).where(eq(testDb.tables.subscribers.email, email));
    return rows[0] ?? null;
  }

  it("accepts a valid sign-up, stores one row, and sends the welcome email", async () => {
    const signups = build();
    const result = await signups.signUp({ email: "Sam@Example.com", source: "home" });
    expect(result).toEqual({ ok: true });

    const row = await subscriberRow("sam@example.com");
    expect(row?.source).toBe("home");

    expect(sendWelcome).toHaveBeenCalledTimes(1);
    expect(sendWelcome).toHaveBeenCalledWith({ email: "sam@example.com", source: "home", sourcePath: null });
    expect(onEvent).toHaveBeenCalledWith({ type: "signup.welcomed", source: "home", sourcePath: null });
    expect(onEvent).toHaveBeenCalledWith({ type: "signup.created", source: "home", sourcePath: null });
  });

  it("rejects a malformed address without touching the database", async () => {
    const signups = build();
    const result = await signups.signUp({ email: "not-an-email", source: "home" });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.code).toBe("invalid");
    expect(await subscriberRow("not-an-email")).toBeNull();
    expect(sendWelcome).not.toHaveBeenCalled();
  });

  it("the honeypot gets the same success with NO read, write or send", async () => {
    const rateLimit = vi.fn();
    const signups = build({ rateLimit });
    const result = await signups.signUp({ email: "bot@example.com", source: "home", website: "https://spam.example" });
    expect(result).toEqual({ ok: true });
    expect(await subscriberRow("bot@example.com")).toBeNull();
    expect(sendWelcome).not.toHaveBeenCalled();
    expect(onEvent).not.toHaveBeenCalled();
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("refuses a source not on the allow-list, before touching the database", async () => {
    const signups = build();
    const result = await signups.signUp({ email: "sam@example.com", source: "not-configured" });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.code).toBe("unknown_source");
    expect(await subscriberRow("sam@example.com")).toBeNull();
  });

  it("a refused rate limit answers rate_limited with its own message and retry time, and never touches the store", async () => {
    const signups = build({ rateLimit: () => ({ ok: false, message: "Slow down.", retryAfterSeconds: 30 }) });
    const result = await signups.signUp({ email: "sam@example.com", source: "home" });
    expect(result).toEqual({ ok: false, code: "rate_limited", error: "Slow down.", retryAfterSeconds: 30 });
    expect(await subscriberRow("sam@example.com")).toBeNull();
  });

  it("rate limit sees the source and the passed-through ip, never the email", async () => {
    const rateLimit = vi.fn().mockReturnValue({ ok: true });
    const signups = build({ rateLimit });
    await signups.signUp({ email: "sam@example.com", source: "home" }, { ip: "203.0.113.4" });
    expect(rateLimit).toHaveBeenCalledWith({ source: "home", ip: "203.0.113.4" });
  });

  it("a double submit for a brand-new address sends exactly one welcome email", async () => {
    const signups = build();
    await Promise.all([
      signups.signUp({ email: "sam@example.com", source: "home" }),
      signups.signUp({ email: "sam@example.com", source: "home" }),
    ]);
    const rows = await testDb.db.select().from(testDb.tables.subscribers).where(eq(testDb.tables.subscribers.email, "sam@example.com"));
    expect(rows).toHaveLength(1);
    expect(sendWelcome).toHaveBeenCalledTimes(1);
  });

  it("re-submitting the same day moves lastSignedUpAt but sends no second welcome", async () => {
    const signups = build();
    await signups.signUp({ email: "sam@example.com", source: "home" });
    clock = new Date(clock.getTime() + 12 * 60 * 60 * 1000); // +12h, same day
    await signups.signUp({ email: "sam@example.com", source: "home" });

    expect(sendWelcome).toHaveBeenCalledTimes(1);
    const row = await subscriberRow("sam@example.com");
    expect(row?.lastSignedUpAt.getTime()).toBe(clock.getTime());
    // Only the first sign-up is a new conversion.
    expect(onEvent.mock.calls.filter((call) => call[0].type === "signup.created")).toHaveLength(1);
  });

  it("re-submitting after a day sends the welcome again, but still isn't a new conversion", async () => {
    const signups = build();
    await signups.signUp({ email: "sam@example.com", source: "home" });
    clock = new Date(clock.getTime() + 25 * 60 * 60 * 1000); // +25h
    await signups.signUp({ email: "sam@example.com", source: "home" });

    expect(sendWelcome).toHaveBeenCalledTimes(2);
    expect(onEvent.mock.calls.filter((call) => call[0].type === "signup.created")).toHaveLength(1);
  });

  it("the answer is identical whether the address is new, already listed, or suppressed", async () => {
    const signups = build();
    const fresh = await signups.signUp({ email: "fresh@example.com", source: "home" });
    const already = await signups.signUp({ email: "fresh@example.com", source: "home" });

    await suppress(testDb.db, testDb.tables, "gone@example.com", { reason: "unsubscribed", method: "link" });
    const suppressedResult = await signups.signUp({ email: "gone@example.com", source: "home" });

    expect(fresh).toEqual({ ok: true });
    expect(already).toEqual({ ok: true });
    expect(suppressedResult).toEqual({ ok: true });
  });

  it("a suppressed address is written (same timing) but never mailed or credited — and is NEVER reactivated", async () => {
    await suppress(testDb.db, testDb.tables, "gone@example.com", { reason: "unsubscribed", method: "link" });
    const signups = build();
    await signups.signUp({ email: "gone@example.com", source: "home" });

    expect(await subscriberRow("gone@example.com")).not.toBeNull(); // written, so timing can't leak membership
    expect(sendWelcome).not.toHaveBeenCalled();
    expect(onEvent).not.toHaveBeenCalled();

    const { isSuppressed } = await import("./suppression.js");
    expect(await isSuppressed(testDb.db, testDb.tables, "gone@example.com")).toBe(true); // still suppressed, not switched back on
  });

  it("logs a store failure by name/code and the DOMAIN ONLY, never the address, and answers a generic failure", async () => {
    await testDb.close(); // every later query now throws
    const signups = build();
    const result = await signups.signUp({ email: "sam@example.com", source: "home" });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.code).toBe("failed");
    expect(onError).toHaveBeenCalledTimes(1);
    const info = onError.mock.calls[0]?.[0] as SignupErrorInfo;
    expect(info.step).toBe("store");
    expect(info.emailDomain).toBe("example.com");
    expect(JSON.stringify(info)).not.toContain("sam");
  });

  it("runs the welcome send and event through afterResponse when given one", async () => {
    const order: string[] = [];
    const afterResponse = vi.fn((run: () => void | Promise<void>) => {
      order.push("scheduled");
      void run();
    });
    const signups = build({ afterResponse });
    const result = await signups.signUp({ email: "sam@example.com", source: "home" });
    order.push("responded");
    expect(result).toEqual({ ok: true });
    expect(afterResponse).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["scheduled", "responded"]);
  });

  it("with no afterResponse, the welcome send is awaited inline before signUp resolves", async () => {
    let sent = false;
    sendWelcome.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      sent = true;
    });
    const signups = build();
    await signups.signUp({ email: "sam@example.com", source: "home" });
    expect(sent).toBe(true);
  });

  it("a failed welcome send is reported by name/code/domain and never throws out of signUp", async () => {
    sendWelcome.mockRejectedValue(Object.assign(new Error("boom"), { name: "ProviderError" }));
    const signups = build();
    const result = await signups.signUp({ email: "sam@example.com", source: "home" });
    expect(result).toEqual({ ok: true });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ step: "send", name: "ProviderError", emailDomain: "example.com" }));
  });
});
