import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BROWSER_ERROR_MESSAGE_MAX,
  BROWSER_ERROR_STACK_MAX,
  BROWSER_ERROR_URL_MAX,
  CLICK_TRAIL_TEXT_MAX,
  CLIENT_KEY_HEADER,
  createFeedbackHandlers,
  createTicket,
  getTicket,
  issueClientKey,
  listBoardData,
  submitPayloadSchema,
  trimBrowserErrors,
  trimClickTrail,
} from "../index.js";
import { createTestDb, report, tenant, type TestDb } from "./pglite.js";

/**
 * 0.14.0: a report is never refused for its browser errors or click trail.
 * Before, one 5,000-character stack (or a 600-character page address in the
 * trail) failed the submit schema's hard `.max()` and the person's words were
 * lost. Now the lists are trimmed before validation and again before insert.
 */

/** A stack the way a browser writes one: a message line, then frames. */
function longStack(chars: number): string {
  const lines = ["TypeError: Cannot read properties of undefined (reading 'rows')"];
  let i = 0;
  while (lines.join("\n").length < chars) {
    lines.push(`    at renderTable (https://app.example.test/_next/static/chunks/table-${i}.js:${100 + i}:${20 + i})`);
    i += 1;
  }
  return lines.join("\n");
}

const EMOJI = "\u{1F600}"; // two UTF-16 code units

/** Postgres refuses this in JSON and in text. */
const NUL = String.fromCharCode(0);
/** What it (and half an emoji) becomes. */
const FFFD = String.fromCharCode(0xfffd);

function hasLoneSurrogate(text: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);
}

describe("trimBrowserErrors", () => {
  it("keeps whole stack lines from the top, up to the limit, for a 5,000-character stack", () => {
    const stack = longStack(5000);
    expect(stack.length).toBeGreaterThanOrEqual(5000);
    const [stored] = trimBrowserErrors([{ id: "e1", type: "error", message: "boom", stack, timestamp: 1 }]);
    expect(stored!.stack!.length).toBeLessThanOrEqual(BROWSER_ERROR_STACK_MAX);
    expect(stack.startsWith(stored!.stack!)).toBe(true);
    // Whole lines: the kept text ends where a line ended in the original.
    expect(stack.charAt(stored!.stack!.length)).toBe("\n");
    expect(stored!.stack!.split("\n")[0]).toBe("TypeError: Cannot read properties of undefined (reading 'rows')");
  });

  it("cuts one very long first line (no line breaks) and marks the cut", () => {
    const [stored] = trimBrowserErrors([{ id: "e1", type: "error", message: "x", stack: "y".repeat(3000), timestamp: 1 }]);
    expect(stored!.stack).toHaveLength(BROWSER_ERROR_STACK_MAX);
    expect(stored!.stack!.endsWith("…")).toBe(true);
  });

  it("clips the message and the source address, and never leaves half an emoji at the cut", () => {
    // The cut lands between the two halves of the emoji.
    const message = `${"m".repeat(BROWSER_ERROR_MESSAGE_MAX - 2)}${EMOJI}${"m".repeat(100)}`;
    const url = `${"u".repeat(BROWSER_ERROR_URL_MAX - 2)}${EMOJI}tail`;
    const [stored] = trimBrowserErrors([{ id: "e1", type: "consoleError", message, url, timestamp: 1 }]);
    expect(stored!.message.length).toBeLessThanOrEqual(BROWSER_ERROR_MESSAGE_MAX);
    expect(stored!.url!.length).toBeLessThanOrEqual(BROWSER_ERROR_URL_MAX);
    expect(hasLoneSurrogate(stored!.message)).toBe(false);
    expect(hasLoneSurrogate(stored!.url!)).toBe(false);
    expect(stored!.message).toContain("\uFFFD");
  });

  it("repairs a lone surrogate the client already sent (its own cut split an emoji)", () => {
    const [stored] = trimBrowserErrors([
      { id: "e1", type: "error", message: `short ${EMOJI.charAt(0)}`, stack: `at x ${EMOJI.charAt(1)}`, timestamp: 1 },
    ]);
    expect(stored!.message).toBe("short \uFFFD");
    expect(stored!.stack).toBe("at x \uFFFD");
  });

  it("replaces a NUL character with U+FFFD in every text field (Postgres refuses NUL)", () => {
    const [stored] = trimBrowserErrors([
      { id: `e${NUL}1`, type: `console${NUL}Error`, message: `bad byte ${NUL} here`, stack: `Error\n    at f (a.js:1:1)${NUL}`, url: `/api/${NUL}x`, timestamp: 1 },
    ]);
    expect(JSON.stringify(stored)).not.toContain(NUL);
    expect(stored).toMatchObject({ id: `e${FFFD}1`, type: `console${FFFD}Error`, message: `bad byte ${FFFD} here`, url: `/api/${FFFD}x` });
    const [click] = trimClickTrail([{ type: "click", timestamp: 1, target: `<td>a${NUL}b</td>`, value: NUL }]);
    expect(click).toEqual({ type: "click", timestamp: 1, target: `<td>a${FFFD}b</td>`, value: FFFD });
  });

  it("keeps the 20 newest, newest first, ties broken by list order", () => {
    const sent = Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, type: "error", message: `m${i}`, timestamp: 1000 + Math.floor(i / 2) }));
    const stored = trimBrowserErrors(sent);
    expect(stored).toHaveLength(20);
    expect(stored[0]!.id).toBe("e29");
    expect(stored[1]!.id).toBe("e28");
    expect(stored[19]!.id).toBe("e10");
  });

  it("drops rows it cannot use instead of refusing the report, and keeps only known fields", () => {
    const stored = trimBrowserErrors([
      null,
      "a string",
      { id: "no-message", type: "error", timestamp: 1 },
      { id: "no-time", type: "error", message: "m" },
      { type: "error", message: "no id", timestamp: 2, secret: "never stored", lineNumber: 12, columnNumber: Number.NaN },
    ]);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toEqual({ id: "err_2_4", type: "error", message: "no id", timestamp: 2, lineNumber: 12 });
    expect(trimBrowserErrors(undefined)).toEqual([]);
    expect(trimBrowserErrors({ not: "a list" })).toEqual([]);
  });

  it("leaves tRPC's logged request details out of the message", () => {
    const [stored] = trimBrowserErrors([
      { id: "e1", type: "consoleError", message: '%c << query #4 invoice.list {"input":{"customer":"Ada"},"result":{"total":1200}}', timestamp: 1 },
    ]);
    // The request number changes with every request (0.15.0): left out, so repeats group.
    expect(stored!.message).toBe("<< query invoice.list (request details left out)");
  });

  it("leaves them out of every widget's format: 0.6's applied directives, and 0.5's raw one with %c before the path", () => {
    const sent = [
      // feedback-widget 0.6: directives applied, as devtools prints it.
      { id: "new", message: '<< mutation #7 invoice.send {input: {customer: "Ada"}, result: {total: 1200}}', timestamp: 3 },
      // 0.5 and earlier: tRPC's format string as it was logged, then its CSS and the object.
      { id: "old", message: '%c << query #3 %cinvoice.list%c %O color: white; {"input":{"customer":"Ada"},"result":{"total":1200}}', timestamp: 2 },
      { id: "up", message: '%c >> query #9 %cuser-settings.get%c %O {"input":{"email":"ada@example.test"}}', timestamp: 1 },
    ].map((row) => ({ ...row, type: "consoleError" }));
    const stored = trimBrowserErrors(sent);
    expect(stored.map((error) => error.message)).toEqual([
      "<< mutation invoice.send (request details left out)",
      "<< query invoice.list (request details left out)",
      ">> query user-settings.get (request details left out)",
    ]);
    expect(JSON.stringify(stored)).not.toMatch(/Ada|1200|ada@/);
  });

  it("keeps a failed request's id only when it looks like a real one", () => {
    const [good, bad] = trimBrowserErrors([
      { id: "a", type: "failedRequest", message: "POST /api/x → 500", timestamp: 2, requestId: "4f6c2a1e-9d1b-4c55-8a51-0d8c1e2b3a4f" },
      { id: "b", type: "failedRequest", message: "POST /api/y → 500", timestamp: 1, requestId: "a\n{\"level\":\"info\"}" },
    ]);
    expect(good!.requestId).toBe("4f6c2a1e-9d1b-4c55-8a51-0d8c1e2b3a4f");
    expect(bad!.requestId).toBeUndefined();
  });

  it("is idempotent: trimming a trimmed list changes nothing", () => {
    const once = trimBrowserErrors([{ id: "e1", type: "error", message: "m".repeat(900), stack: longStack(5000), timestamp: 5 }]);
    expect(trimBrowserErrors(once)).toEqual(once);
  });

  it("keeps errors from the same millisecond newest first when a stored list is trimmed again (ties: keep-order)", () => {
    // A failed fetch and the console.error it caused, in the order they happened.
    const sent = [
      { id: "fetch", type: "failedRequest", message: "POST /api/export → 500", timestamp: 7 },
      { id: "logged", type: "consoleError", message: "Export failed", timestamp: 7 },
      { id: "earlier", type: "error", message: "x", timestamp: 6 },
    ];
    const once = trimBrowserErrors(sent);
    expect(once.map((error) => error.id)).toEqual(["logged", "fetch", "earlier"]);
    expect(trimBrowserErrors(once, { ties: "keep-order" })).toEqual(once);
    // The default reads a list as oldest first, so it would swap them back.
    expect(trimBrowserErrors(once).map((error) => error.id)).toEqual(["fetch", "logged", "earlier"]);
  });
});

describe("trimClickTrail", () => {
  it("cuts a long click path, keeps the most recent 50 in order, and drops unusable rows", () => {
    const longPath = `/reports/${"segment/".repeat(80)}end`;
    const sent = [
      { type: "navigation", timestamp: 1, value: longPath, target: "/home" },
      ...Array.from({ length: 59 }, (_, i) => ({ type: "click", timestamp: 2 + i, target: `button "Row ${i}"` })),
      { type: "click" },
      7,
    ];
    const trail = trimClickTrail(sent);
    expect(trail).toHaveLength(50);
    expect(trail[0]!.target).toBe('button "Row 9"');
    expect(trail[49]!.target).toBe('button "Row 58"');
    const [nav] = trimClickTrail(sent.slice(0, 1));
    expect(longPath.length).toBeGreaterThan(CLICK_TRAIL_TEXT_MAX);
    expect(nav!.value!.length).toBe(CLICK_TRAIL_TEXT_MAX);
    expect(nav!.target).toBe("/home");
  });
});

describe("the submit schema trims instead of refusing", () => {
  it("accepts a 5,000-character stack, a split emoji, a long click path, 30 errors and 60 clicks", () => {
    const parsed = submitPayloadSchema.safeParse(
      report("The export button does nothing when the table is empty.", {
        clientMetadata: {
          ...report().clientMetadata,
          url: `https://example.test/reports?${"utm=x&".repeat(500)}`,
          pathname: `/${"deep/".repeat(200)}`,
          clickTrail: [
            { type: "navigation", timestamp: 1, value: `/${"a".repeat(600)}`, target: `/${"b".repeat(600)}` },
            ...Array.from({ length: 59 }, (_, i) => ({ type: "click", timestamp: 2 + i, target: `button "${i}"` })),
          ],
        },
        recentErrors: [
          { id: "big", type: "error", message: `${"m".repeat(2998)}${EMOJI}`, stack: longStack(5000), timestamp: 99, url: "s".repeat(2500) },
          ...Array.from({ length: 29 }, (_, i) => ({ id: `e${i}`, type: "consoleError", message: `m${i}`, timestamp: i })),
        ],
      }),
    );
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const errors = parsed.data.recentErrors!;
    expect(errors).toHaveLength(20);
    expect(errors[0]!.id).toBe("big");
    expect(errors[0]!.stack!.length).toBeLessThanOrEqual(BROWSER_ERROR_STACK_MAX);
    expect(errors[0]!.message.length).toBeLessThanOrEqual(BROWSER_ERROR_MESSAGE_MAX);
    expect(parsed.data.clientMetadata.clickTrail).toHaveLength(50);
    expect(parsed.data.clientMetadata.url.length).toBeLessThanOrEqual(2000);
    expect(parsed.data.clientMetadata.pathname.length).toBeLessThanOrEqual(500);
  });

  it("treats a missing or null list as none", () => {
    const missing = submitPayloadSchema.safeParse(report());
    expect(missing.success && missing.data.recentErrors).toBeUndefined();
    expect(missing.success && missing.data.clientMetadata.clickTrail).toEqual([]);
    const nulls = submitPayloadSchema.safeParse(
      report(undefined, { recentErrors: null, clientMetadata: { ...report().clientMetadata, clickTrail: null } }),
    );
    expect(nulls.success && nulls.data.recentErrors).toEqual([]);
    expect(nulls.success && nulls.data.clientMetadata.clickTrail).toEqual([]);
  });

  it("still refuses what is really wrong: no description", () => {
    expect(submitPayloadSchema.safeParse(report("short")).success).toBe(false);
  });
});

describe("through the intake, into the database", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(async () => {
    await t.close();
  });

  it("files the report (201) and stores the trimmed errors newest first", async () => {
    const a = tenant();
    const key = await issueClientKey(t.db, { tenantId: a, label: "Site" });
    const { handle } = createFeedbackHandlers({ db: t.db });
    const res = await handle(
      new Request("http://localhost/api/igloo/v1/submit", {
        method: "POST",
        headers: { "content-type": "application/json", [CLIENT_KEY_HEADER]: key.key },
        body: JSON.stringify(
          report(undefined, {
            clientMetadata: { ...report().clientMetadata, clickTrail: [{ type: "navigation", timestamp: 1, value: `/${"p".repeat(700)}` }] },
            recentErrors: [
              { id: "old", type: "consoleError", message: "older", timestamp: 1 },
              { id: "new", type: "error", message: `${"m".repeat(499)}${EMOJI}`, stack: longStack(5000), timestamp: 2 },
            ],
          }),
        ),
      }),
    );
    expect(res.status).toBe(201);
    const created = (await listBoardData(t.db, a)).tickets[0]!.id;
    const ticket = await getTicket(t.db, a, created);
    const errors = ticket!.recentErrors as Array<{ id: string; message: string; stack?: string }>;
    expect(errors.map((e) => e.id)).toEqual(["new", "old"]);
    expect(hasLoneSurrogate(errors[0]!.message)).toBe(false);
    expect(errors[0]!.stack!.length).toBeLessThanOrEqual(BROWSER_ERROR_STACK_MAX);
    const trail = (ticket!.clientMetadata as { clickTrail: Array<{ value: string }> }).clickTrail;
    expect(trail[0]!.value.length).toBe(CLICK_TRAIL_TEXT_MAX);
  });

  it("stores errors from the same millisecond newest first (the schema's trim and createTicket's agree)", async () => {
    const a = tenant();
    const created = await createTicket(t.db, {
      tenantId: a,
      payload: submitPayloadSchema.parse(
        report(undefined, {
          recentErrors: [
            { id: "fetch", type: "failedRequest", message: "POST /api/export → 500", timestamp: 7 },
            { id: "logged", type: "consoleError", message: "Export failed", timestamp: 7 },
          ],
        }),
      ),
    });
    const ticket = await getTicket(t.db, a, created.id);
    expect((ticket!.recentErrors as Array<{ id: string }>).map((error) => error.id)).toEqual(["logged", "fetch"]);
  });

  it("files a report with a NUL in an error, the click trail or the page details (it used to fail the insert)", async () => {
    const a = tenant();
    const key = await issueClientKey(t.db, { tenantId: a, label: "Site" });
    const { handle } = createFeedbackHandlers({ db: t.db });
    const res = await handle(
      new Request("http://localhost/api/igloo/v1/submit", {
        method: "POST",
        headers: { "content-type": "application/json", [CLIENT_KEY_HEADER]: key.key },
        body: JSON.stringify(
          report(undefined, {
            clientMetadata: {
              ...report().clientMetadata,
              browser: `Chrome${NUL}`,
              os: `mac${NUL}OS`,
              sessionId: `s${NUL}1`,
              url: `https://example.test/r${NUL}`,
              pathname: `/r${NUL}`,
              clickTrail: [{ type: "click", timestamp: 1, target: `<td>a${NUL}b</td>`, value: NUL }],
            },
            recentErrors: [{ id: `e${NUL}1`, type: "consoleError", message: `bad byte ${NUL} in the export`, stack: `Error${NUL}\n    at f`, url: `/a${NUL}`, timestamp: 2 }],
          }),
        ),
      }),
    );
    expect(res.status).toBe(201);
    const ticket = await getTicket(t.db, a, (await listBoardData(t.db, a)).tickets[0]!.id);
    expect((ticket!.recentErrors as Array<{ message: string }>)[0]!.message).toBe(`bad byte ${FFFD} in the export`);
    const metadata = ticket!.clientMetadata as { browser: string; pathname: string; clickTrail: Array<{ target: string }> };
    expect([metadata.browser, metadata.pathname, metadata.clickTrail[0]!.target]).toEqual([`Chrome${FFFD}`, `/r${FFFD}`, `<td>a${FFFD}b</td>`]);

    // And straight through createTicket, for a host that files tickets itself.
    const direct = await createTicket(t.db, {
      tenantId: a,
      payload: {
        ...report(),
        clientMetadata: { ...report().clientMetadata, pathname: `/d${NUL}`, clickTrail: [{ type: "click", timestamp: 1, target: `x${NUL}` }] },
        recentErrors: [{ id: "d1", type: "error", message: `nul ${NUL}`, timestamp: 3 }],
      },
    });
    const stored = await getTicket(t.db, a, direct.id);
    expect((stored!.recentErrors as Array<{ message: string }>)[0]!.message).toBe(`nul ${FFFD}`);
    expect((stored!.clientMetadata as { pathname: string }).pathname).toBe(`/d${FFFD}`);
  });

  it("createTicket trims too, for a host that files tickets itself", async () => {
    const a = tenant();
    const created = await createTicket(t.db, {
      tenantId: a,
      payload: {
        ...report(),
        clientMetadata: { ...report().clientMetadata, clickTrail: Array.from({ length: 80 }, (_, i) => ({ type: "click", timestamp: i })) },
        // Forty different errors (0.15.0: forty of the same one would be one entry).
        recentErrors: Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, type: "error", message: `m${i}`, stack: longStack(3000), timestamp: i })),
      },
    });
    const ticket = await getTicket(t.db, a, created.id);
    expect((ticket!.recentErrors as unknown[]).length).toBe(20);
    expect((ticket!.clientMetadata as { clickTrail: unknown[] }).clickTrail.length).toBe(50);
  });
});
