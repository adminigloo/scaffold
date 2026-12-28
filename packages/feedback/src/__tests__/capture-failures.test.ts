import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CAPTURE_FAILURE_MAX_BYTES,
  CLIENT_KEY_HEADER,
  captureFailureMessage,
  captureFailureSchema,
  captureFailureSummary,
  createFeedbackHandlers,
  createFeedbackRateLimit,
  createMemoryCounter,
  FEEDBACK_INTAKE_LIMITS,
  FEEDBACK_PUBLIC_ROUTES,
  FeedbackCaptureFailure,
  issueClientKey,
  pageOf,
  SECRET_PATH_WORDS,
  type FeedbackRateLimitInfo,
} from "../index.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * 0.14.0 (ported from a sibling app's fix): a screenshot the widget couldn't take is
 * reported to the intake, `POST v1/capture-failure`, and a SUMMARY of it goes
 * to the host's error log through `onError` — never anything from the page.
 * Submit Feedback once failed for three months with no trace anywhere.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.close();
});

const BASE = "http://localhost/api/igloo";
const GOOD = { picture: "screen", reason: "error", pathname: "/app/169/reports/7f3a9c2e", durationMs: 3210, errorName: "SecurityError" };

describe("pageOf: the page, never the record", () => {
  it("keeps a route's own words and replaces ids, the query and the hash", () => {
    expect(pageOf("/app/169/reports?tab=2#row-4")).toBe("/app/[id]/reports");
    expect(pageOf("/company/169/trialBalance")).toBe("/company/[id]/trialBalance");
    expect(pageOf("/admin/feedback/epics/3f2b1c9a-77aa-4e5f-9b1d-0c1d2e3f4a5b")).toBe("/admin/feedback/epics/[id]");
    expect(pageOf("/data-explorer/")).toBe("/data-explorer/");
  });

  it("writes the segment after a secret-link word as [token], even when it looks like a word", () => {
    expect(pageOf("/invite/abcdefghijklmnop")).toBe("/invite/[token]");
    expect(pageOf("/t/acme-windows/quote/QuoteTokenLettersOnly")).toBe("/t/acme-windows/quote/[token]");
    expect(pageOf("/visit/8c1d2e3f/manage")).toBe("/visit/[token]/manage");
    expect(pageOf("/INVOICE/secretletters")).toBe("/INVOICE/[token]");
  });

  it("takes a host's own secret-link words", () => {
    expect(pageOf("/share-link/lettersonlysecret", ["share-link"])).toBe("/share-link/[token]");
    // Without them, a letters-only token after an unknown word reads as a word: say so in the README.
    expect(pageOf("/share-link/lettersonlysecret")).toBe("/share-link/lettersonlysecret");
  });

  it("replaces anything that isn't letters and hyphens, and anything over 40 characters", () => {
    expect(pageOf("/files/report%20final.pdf")).toBe("/files/[id]");
    expect(pageOf("/a/" + "b".repeat(41))).toBe("/a/[id]");
    expect(pageOf("/a/" + "b".repeat(40))).toBe("/a/" + "b".repeat(40));
    expect(pageOf("/user/ada@example.test")).toBe("/user/[id]");
    expect(pageOf("/x/<script>")).toBe("/x/[id]");
  });

  it("is at most 200 characters, and never empty", () => {
    expect(pageOf("/" + Array.from({ length: 30 }, () => "section").join("/")).length).toBeLessThanOrEqual(200);
    expect(pageOf("")).toBe("/");
    expect(pageOf("?q=secret")).toBe("/");
  });

  it("the igloo's own token links are covered by the default words", () => {
    for (const word of ["invite", "invoice", "quote", "visit"]) expect(SECRET_PATH_WORDS).toContain(word);
  });
});

describe("captureFailureSchema", () => {
  it("takes the widget's report", () => {
    expect(captureFailureSchema.parse(GOOD)).toEqual(GOOD);
    expect(captureFailureSchema.parse({ picture: "page", reason: "slow", pathname: "/", durationMs: 0 })).toEqual({
      picture: "page",
      reason: "slow",
      pathname: "/",
      durationMs: 0,
    });
  });

  it("refuses anything but a class name as the error's name: a message could quote the page", () => {
    for (const errorName of ["TypeError: Cannot read 'Payroll for Smith'", "a b", "x".repeat(61), "<img>"]) {
      expect(captureFailureSchema.safeParse({ ...GOOD, errorName }).success, errorName).toBe(false);
    }
    expect(captureFailureSchema.safeParse({ ...GOOD, errorName: "DOMException.SecurityError$1" }).success).toBe(true);
  });

  it("refuses a picture or reason it doesn't know, a long path and an impossible duration", () => {
    expect(captureFailureSchema.safeParse({ ...GOOD, picture: "everything" }).success).toBe(false);
    expect(captureFailureSchema.safeParse({ ...GOOD, reason: "boom" }).success).toBe(false);
    expect(captureFailureSchema.safeParse({ ...GOOD, pathname: "/" + "a".repeat(500) }).success).toBe(false);
    expect(captureFailureSchema.safeParse({ ...GOOD, durationMs: -1 }).success).toBe(false);
    expect(captureFailureSchema.safeParse({ ...GOOD, durationMs: 1.5 }).success).toBe(false);
    expect(captureFailureSchema.safeParse({ ...GOOD, durationMs: 10 * 60_000 + 1 }).success).toBe(false);
  });

  it("keeps none of the extra fields a report might carry", () => {
    const parsed = captureFailureSchema.parse({ ...GOOD, message: "Payroll for Smith", html: "<table>…</table>" });
    expect(Object.keys(parsed).sort()).toEqual(["durationMs", "errorName", "pathname", "picture", "reason"]);
  });
});

describe("the summary the host's error log gets", () => {
  it("says what failed, where (route words only), after how long, and the error's class", () => {
    const summary = captureFailureSummary(captureFailureSchema.parse(GOOD));
    expect(summary).toEqual({ picture: "screen", reason: "error", page: "/app/[id]/reports/[id]", durationMs: 3210, errorName: "SecurityError" });
    expect(captureFailureMessage(summary)).toBe("Feedback screenshot failed on /app/[id]/reports/[id] after 3.2s (SecurityError)");
    expect(
      captureFailureMessage(captureFailureSummary({ picture: "page", reason: "slow", pathname: "/reports", durationMs: 90_000 })),
    ).toBe("Feedback whole-page picture took too long on /reports after 90.0s");
  });

  it("is an Error a host can tell apart, carrying the same in fields", () => {
    const failure = new FeedbackCaptureFailure(captureFailureSummary(captureFailureSchema.parse(GOOD)));
    expect(failure).toBeInstanceOf(Error);
    expect(failure.name).toBe("FeedbackCaptureFailure");
    expect(failure.message).toBe("Feedback screenshot failed on /app/[id]/reports/[id] after 3.2s (SecurityError)");
    expect(failure.summary.page).toBe("/app/[id]/reports/[id]");
  });
});

/** The intake with an onError that keeps what it was told. */
function intake(extra: Partial<Parameters<typeof createFeedbackHandlers>[0]> = {}) {
  const told: Array<{ error: unknown; tenantId: string | null; route: string }> = [];
  const handlers = createFeedbackHandlers({ db: t.db, onError: (error, context) => told.push({ error, ...context }), ...extra });
  return { ...handlers, told };
}

function postFailure(body: unknown, headers: Record<string, string> = {}, base = BASE): Request {
  return new Request(`${base}/v1/capture-failure`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST v1/capture-failure", () => {
  it("is in the public route table", () => {
    expect(FEEDBACK_PUBLIC_ROUTES.map((route) => route.kind)).toContain("capture-failure");
    const row = FEEDBACK_PUBLIC_ROUTES.find((route) => route.kind === "capture-failure")!;
    expect([row.method, row.path, row.permission]).toEqual(["POST", "v1/capture-failure", null]);
    expect(captureFailureSchema.safeParse(row.body).success).toBe(true);
  });

  it("hands the key's company and a summary to onError, and answers 204 with CORS and no body", async () => {
    const a = tenant();
    const key = await issueClientKey(t.db, { tenantId: a, label: "Site" });
    const { handle, told } = intake();
    const res = await handle(postFailure(GOOD, { [CLIENT_KEY_HEADER]: key.key }));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(told).toHaveLength(1);
    const [{ error, tenantId, route }] = told as [(typeof told)[number]];
    expect([tenantId, route]).toEqual([a, "capture-failure"]);
    expect(error).toBeInstanceOf(FeedbackCaptureFailure);
    expect((error as FeedbackCaptureFailure).summary).toEqual({
      picture: "screen",
      reason: "error",
      page: "/app/[id]/reports/[id]",
      durationMs: 3210,
      errorName: "SecurityError",
    });
    // The record's ids never reach the log.
    expect(JSON.stringify({ message: (error as Error).message, summary: (error as FeedbackCaptureFailure).summary })).not.toMatch(/169|7f3a9c2e/);
  });

  it("uses the host's own secret-link words", async () => {
    const a = tenant();
    const key = await issueClientKey(t.db, { tenantId: a, label: "Site" });
    const { handle, told } = intake({ secretPathWords: ["share-link"] });
    await handle(postFailure({ ...GOOD, pathname: "/share-link/lettersonlysecret" }, { [CLIENT_KEY_HEADER]: key.key }));
    expect((told[0]!.error as FeedbackCaptureFailure).summary.page).toBe("/share-link/[token]");
  });

  it("is checked like every other route: no key, an unknown key, or a key under another company's address", async () => {
    const a = tenant();
    const b = tenant();
    const aKey = await issueClientKey(t.db, { tenantId: a, label: "A" });
    const { handle, told } = intake();
    expect((await handle(postFailure(GOOD))).status).toBe(401);
    expect((await handle(postFailure(GOOD, { [CLIENT_KEY_HEADER]: "aik_nope" }))).status).toBe(401);
    const byAddress = intake({ resolveTenant: (req) => (new URL(req.url).pathname.includes("/t/bravo/") ? b : null) });
    const atBravo = `http://localhost/api/t/bravo/feedback`;
    expect((await byAddress.handle(postFailure(GOOD, { [CLIENT_KEY_HEADER]: aKey.key }, atBravo))).status).toBe(404);
    expect(told).toHaveLength(0);
    expect(byAddress.told).toHaveLength(0);
    // The company's own feedback page (no key) may report its own failures.
    const keyless = await byAddress.handle(postFailure(GOOD, {}, atBravo));
    expect(keyless.status).toBe(204);
    expect(byAddress.told.map((entry) => entry.tenantId)).toEqual([b]);
  });

  it("refuses a body that says it is too big BEFORE reading it", async () => {
    const a = tenant();
    const key = await issueClientKey(t.db, { tenantId: a, label: "Site" });
    const { handle, told } = intake();
    let read = false;
    const req = new Request(`${BASE}/v1/capture-failure`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(CAPTURE_FAILURE_MAX_BYTES + 1), [CLIENT_KEY_HEADER]: key.key },
      body: JSON.stringify(GOOD),
    });
    expect(req.headers.get("content-length")).toBe(String(CAPTURE_FAILURE_MAX_BYTES + 1));
    // Reading the body is what the size check must come before.
    for (const method of ["text", "json", "arrayBuffer", "formData", "blob"] as const) {
      Object.defineProperty(req, method, {
        value: () => {
          read = true;
          return Promise.reject(new Error("read"));
        },
      });
    }
    const res = await handle(req);
    expect(res.status).toBe(413);
    expect(read).toBe(false);
    expect(told).toHaveLength(0);
  });

  it("refuses a body that is too big without saying so, once read", async () => {
    const a = tenant();
    const key = await issueClientKey(t.db, { tenantId: a, label: "Site" });
    const { handle, told } = intake();
    const res = await handle(postFailure({ ...GOOD, padding: "x".repeat(CAPTURE_FAILURE_MAX_BYTES) }, { [CLIENT_KEY_HEADER]: key.key }));
    expect(res.status).toBe(413);
    expect(told).toHaveLength(0);
  });

  it("refuses what isn't a report, and tells the log nothing about it", async () => {
    const a = tenant();
    const key = await issueClientKey(t.db, { tenantId: a, label: "Site" });
    const { handle, told } = intake();
    const headers = { [CLIENT_KEY_HEADER]: key.key };
    expect((await handle(postFailure("not json", headers))).status).toBe(400);
    expect((await handle(postFailure({ ...GOOD, errorName: "TypeError: Payroll for Smith" }, headers))).status).toBe(400);
    expect((await handle(postFailure({ ...GOOD, picture: "all" }, headers))).status).toBe(400);
    expect(told).toHaveLength(0);
  });

  it("is throttled through rateLimit as its own action, and a refusal is a 429", async () => {
    const a = tenant();
    const key = await issueClientKey(t.db, { tenantId: a, label: "Site" });
    const seen: FeedbackRateLimitInfo[] = [];
    const { handle, told } = intake({
      rateLimit: (info) => {
        seen.push(info);
        return { ok: false, retryAfterSeconds: 60 };
      },
    });
    const res = await handle(postFailure(GOOD, { [CLIENT_KEY_HEADER]: key.key, "x-forwarded-for": "203.0.113.9" }));
    expect(res.status).toBe(429);
    expect(seen).toEqual([{ action: "capture-failure", tenantId: a, keyId: key.id, ip: "203.0.113.9" }]);
    expect(told).toHaveLength(0);
  });

  it("the package's limits: twenty an hour from one visitor on one board", async () => {
    const limit = createFeedbackRateLimit(createMemoryCounter(() => 0));
    const info = { action: "capture-failure" as const, tenantId: "co_1", keyId: "k1", ip: "203.0.113.9" };
    const answers = [];
    for (let i = 0; i < 21; i++) answers.push((await limit(info)).ok);
    expect(answers.filter(Boolean)).toHaveLength(FEEDBACK_INTAKE_LIMITS.perBoard["capture-failure"].limit);
    expect(answers.at(-1)).toBe(false);
  });

  it("a host's own limits written before 0.14 still count it, with the package's numbers", async () => {
    const asked: Array<{ key: string; limit: number }> = [];
    const old = {
      perBoard: { submit: { limit: 1, windowMs: 1 }, upload: { limit: 1, windowMs: 1 }, reply: { limit: 1, windowMs: 1 } },
      perCaller: { submit: { limit: 1, windowMs: 1 }, upload: { limit: 1, windowMs: 1 }, reply: { limit: 1, windowMs: 1 } },
      keylessPerBoardDaily: { submit: { limit: 1, windowMs: 1 }, upload: { limit: 1, windowMs: 1 }, reply: { limit: 1, windowMs: 1 } },
    } as unknown as typeof FEEDBACK_INTAKE_LIMITS;
    const limit = createFeedbackRateLimit((key, policy) => {
      asked.push({ key, limit: policy.limit });
      return true;
    }, old);
    await limit({ action: "capture-failure", tenantId: "co_1", keyId: null, ip: null });
    expect(asked.map((entry) => entry.limit)).toEqual([20, 60, 200]);
  });

  it("an onError that throws never turns the answer into a 500", async () => {
    const a = tenant();
    const key = await issueClientKey(t.db, { tenantId: a, label: "Site" });
    const { handle } = createFeedbackHandlers({
      db: t.db,
      onError: () => {
        throw new Error("the log is down");
      },
    });
    expect((await handle(postFailure(GOOD, { [CLIENT_KEY_HEADER]: key.key }))).status).toBe(204);
  });

  it("answers the preflight a cross-site widget sends first", async () => {
    const { handle } = intake();
    const res = await handle(new Request(`${BASE}/v1/capture-failure`, { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toContain(CLIENT_KEY_HEADER);
  });
});
