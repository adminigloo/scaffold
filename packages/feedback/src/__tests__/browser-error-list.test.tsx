// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { BrowserErrorList, FeedbackWorkspace, ServerErrorList, TicketPanel, type FeedbackAdminClient, type FeedbackColumnWire } from "../board.js";
import { trimBrowserErrors } from "../browser-errors.js";
import { fake, mount, settle, text } from "./dom.js";

/**
 * 0.14.0: a ticket's browser errors read as a list a person can use — newest
 * first, a time and a plain label, the message, and the stack folded away —
 * instead of "consoleError {raw message}" lines with no time and no stack.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const AT = Date.UTC(2026, 11, 7, 17, 30, 5);

const ERRORS = [
  { id: "old", type: "consoleError", message: "Warning: each child needs a key", timestamp: AT - 60_000 },
  {
    id: "new",
    type: "error",
    message: "TypeError: Cannot read properties of undefined (reading 'rows')",
    stack: "TypeError: Cannot read properties of undefined (reading 'rows')\n    at renderTable (table.js:12:5)",
    url: "https://app.test/_next/static/chunks/table.js",
    lineNumber: 12,
    columnNumber: 5,
    timestamp: AT,
  },
  { id: "req", type: "failedRequest", message: "POST /api/export → 500 Internal Server Error", url: "/api/export", requestId: "4f6c2a1e-9d1b", timestamp: AT - 30_000 },
];

describe("BrowserErrorList", () => {
  it("lists newest first, with plain labels, a time to the second, and the source and stack folded", async () => {
    const { container } = await mount(<BrowserErrorList errors={ERRORS} formatTime={(date) => date.toISOString().slice(11, 19)} />);
    const rows = [...container.querySelectorAll("[data-testid=browser-error]")];
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => text(row.querySelector(".aib-err-kind")))).toEqual(["Script error", "Failed request", "Console error"]);
    expect(text(rows[0]!.querySelector("time"))).toBe("17:30:05");
    expect(rows[0]!.querySelector("time")!.getAttribute("datetime")).toBe(new Date(AT).toISOString());

    const folded = rows[0]!.querySelector("details")!;
    expect(folded.open).toBe(false);
    expect(text(folded.querySelector("summary"))).toBe("Stack");
    expect(folded.querySelector("pre")!.textContent).toBe(
      "at https://app.test/_next/static/chunks/table.js:12:5\nTypeError: Cannot read properties of undefined (reading 'rows')\n    at renderTable (table.js:12:5)",
    );

    // A failed request: its id in plain sight (to search the server's logs), its path folded.
    expect(text(rows[1]!.querySelector(".aib-err-meta"))).toBe("Request ID 4f6c2a1e-9d1b");
    expect(text(rows[1]!.querySelector("summary"))).toBe("Source");
    // A console.error: no stack, no source — nothing to fold.
    expect(rows[2]!.querySelector("details")).toBeNull();
    expect(rows[2]!.querySelector(".aib-err-warn")).not.toBeNull();
  });

  it("renders a row from an older widget (no time, no id) and an unknown kind as written", async () => {
    const { container } = await mount(<BrowserErrorList errors={[{ type: "custom_kind", message: "" }]} />);
    const row = container.querySelector("[data-testid=browser-error]")!;
    expect(row.querySelector("time")).toBeNull();
    expect(text(row.querySelector(".aib-err-kind"))).toBe("custom_kind");
    expect(text(row.querySelector(".aib-err-msg"))).toBe("(no message)");
  });

  it("shows a kind named like an Object member as written (it used to crash the panel)", async () => {
    // The kind is whatever the reporter's browser sent; the intake keeps up to 30 characters of it.
    const names = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"];
    const stored = trimBrowserErrors(names.map((type, i) => ({ id: type, type, message: `kind ${type}`, timestamp: AT + i })));
    expect(stored.map((error) => error.type).sort()).toEqual([...names].sort());
    const { container } = await mount(<BrowserErrorList errors={stored} />);
    const rows = [...container.querySelectorAll("[data-testid=browser-error]")];
    expect(rows.map((row) => text(row.querySelector(".aib-err-kind")))).toEqual([...names].reverse());
    // Unknown kinds take the danger colour, like an uncaught error.
    expect(rows.every((row) => row.querySelector(".aib-err-danger") !== null)).toBe(true);
  });

  it("says so when there are none", async () => {
    const { container } = await mount(<BrowserErrorList errors={[]} />);
    expect(text(container)).toBe("None recorded");
  });
});

describe("the ticket panel shows them under Browser errors", () => {
  const COLUMNS: FeedbackColumnWire[] = [
    { id: "c1", key: "open", label: "Open", color: null, sortOrder: 10, isTerminal: false, wipLimit: null, agingWarnHours: null, agingStaleHours: null, allowAiTransition: false, ticketCount: 1 },
  ];

  it("in the panel's detail, newest first", async () => {
    const { container } = await mount(
      <TicketPanel
        ticket={{ id: "t1", ticketNumber: "FB-00001", title: "Export broken", priority: "high", category: null, status: "open", assignee: null, assigneeId: null, source: "widget", createdAt: new Date(AT).toISOString() }}
        detail={{
          description: "The export button does nothing.",
          context: null,
          errors: ERRORS,
          serverErrors: [{ id: "log-1", message: "TypeError in export.run", occurredAt: new Date(AT).toISOString(), requestId: "4f6c2a1e-9d1b", where: "export.run", href: "/admin/errors/log-1", matchedBy: "requestId" }],
        }}
        messages={[]}
        statuses={COLUMNS}
        currentUser="Ada"
        onClose={() => undefined}
        onSend={() => undefined}
        onAssign={() => undefined}
        onMove={() => undefined}
      />,
    );
    const heading = [...container.querySelectorAll(".aib-detail-h")].find((h) => text(h) === "Browser errors");
    expect(heading).toBeDefined();
    const kinds = [...container.querySelectorAll("[data-testid=browser-error] .aib-err-kind")].map((el) => text(el));
    expect(kinds).toEqual(["Script error", "Failed request", "Console error"]);
    const server = container.querySelector("[data-testid=server-error]")!;
    expect(text(server.querySelector(".aib-err-kind"))).toBe("Same request");
    expect(server.querySelector("a")!.getAttribute("href")).toBe("/admin/errors/log-1");
    expect(text(server.querySelector(".aib-err-meta"))).toBe("export.run · Request ID 4f6c2a1e-9d1b");
  });
});

describe("ServerErrorList", () => {
  it("labels a time match as a lead, never links javascript:, and says when the log had nothing", async () => {
    const { container } = await mount(
      <ServerErrorList errors={[{ id: "x", message: "Timeout talking to Stripe", occurredAt: new Date(AT).toISOString(), matchedBy: "time", href: "javascript:alert(1)" }]} />,
    );
    expect(text(container.querySelector(".aib-err-kind"))).toBe("Around the time");
    expect(container.querySelector("a")).toBeNull();
    const empty = await mount(<ServerErrorList errors={[]} />);
    expect(text(empty.container)).toBe("None found in the server's error log");
  });

  it("never links a backslash path, renders repeated ids without a key clash, and says since when a recurring error was seen", async () => {
    const logged: unknown[][] = [];
    const before = console.error;
    console.error = (...args: unknown[]) => void logged.push(args);
    try {
      const first = new Date(AT - 21 * 86_400_000).toISOString();
      const { container } = await mount(
        <ServerErrorList
          errors={[
            { id: "same", message: "Export failed", occurredAt: new Date(AT).toISOString(), firstSeenAt: first, matchedBy: "time", href: `/${String.fromCharCode(92)}evil.test` },
            { id: "same", message: "Export failed", occurredAt: new Date(AT).toISOString(), matchedBy: "time", href: "/admin/errors/1" },
          ]}
        />,
      );
      const rows = [...container.querySelectorAll("[data-testid=server-error]")];
      expect(rows).toHaveLength(2);
      expect(rows[0]!.querySelector("a")).toBeNull();
      expect(rows[1]!.querySelector("a")!.getAttribute("href")).toBe("/admin/errors/1");
      expect(text(rows[0]!.querySelector(".aib-err-meta"))).toBe(`First seen ${new Date(first).toLocaleString("en-US")}`);
      expect(logged.filter((args) => String(args[0]).includes("same key"))).toEqual([]);
    } finally {
      console.error = before;
    }
  });

  it("says it is looking, and says plainly when the log couldn't be reached (never 'none found')", async () => {
    const looking = await mount(<ServerErrorList errors="loading" />);
    expect(text(looking.container)).toBe("Looking in the server's error log…");
    const down = await mount(<ServerErrorList errors="unavailable" />);
    expect(text(down.container)).toContain("Couldn't reach the server's error log");
    expect(text(down.container)).not.toContain("None found");
  });
});

describe("the workspace loads a ticket's server errors on their own", () => {
  const COLUMNS: FeedbackColumnWire[] = [
    { id: "c1", key: "open", label: "Open", color: null, sortOrder: 10, isTerminal: false, wipLimit: null, agingWarnHours: null, agingStaleHours: null, allowAiTransition: false, ticketCount: 1 },
  ];
  const CARD = { id: "t1", ticketNumber: "FB-00001", title: "Export broken", priority: "high", category: null, status: "open", assignee: null, assigneeId: null, source: "widget", createdAt: new Date(AT).toISOString() };
  const BOARD = { statuses: COLUMNS, tickets: [CARD], archivableCount: 0, totalCount: 1, matchCount: 1, truncated: false, facets: { status: {}, priority: {}, category: {}, assignee: {}, source: {} } };

  function workspace(ticket: Record<string, unknown>, serverErrors: () => unknown) {
    const client = fake<FeedbackAdminClient>({
      board: () => BOARD,
      categories: () => [],
      people: () => ({ people: [], me: null }),
      ticket: () => ({ ...CARD, description: "The export button does nothing.", context: null, errors: [], ...ticket }),
      messages: () => [],
      events: () => [],
      markRead: () => undefined,
      serverErrors,
    });
    return { client, element: <FeedbackWorkspace baseUrl="/x" client={client.target} filterUrl={false} rememberFiltersAs={false} initialTicketId="t1" /> };
  }

  function section(container: Element): string | null {
    const heading = [...container.querySelectorAll(".aib-detail-h")].find((h) => text(h) === "Server errors");
    return heading ? text(heading.parentElement) : null;
  }

  it("shows the report while the log is asked, then 'couldn't reach' when it fails", async () => {
    let answer!: (value: unknown) => void;
    const { element } = workspace({ serverErrorLog: true }, () => new Promise((resolve) => (answer = resolve)));
    const { container } = await mount(element);
    expect(text(container)).toContain("The export button does nothing.");
    expect(section(container)).toContain("Looking in the server's error log…");
    answer({ serverErrors: null, unavailable: true });
    await settle();
    expect(section(container)).toContain("Couldn't reach the server's error log");
    expect(section(container)).not.toContain("None found");
  });

  it("a request that fails outright is 'couldn't reach' too; an empty answer is 'none found'", async () => {
    const failing = workspace({ serverErrorLog: true }, () => {
      throw new Error("offline");
    });
    const first = await mount(failing.element);
    expect(section(first.container)).toContain("Couldn't reach the server's error log");
    await first.unmount();

    const empty = workspace({ serverErrorLog: true }, () => ({ serverErrors: [] }));
    const second = await mount(empty.element);
    expect(section(second.container)).toContain("None found in the server's error log");
  });

  it("with no error log wired, it never asks and shows no section", async () => {
    const { client, element } = workspace({}, () => ({ serverErrors: [] }));
    const { container } = await mount(element);
    expect(text(container)).toContain("The export button does nothing.");
    expect(client.of("serverErrors")).toHaveLength(0);
    expect(section(container)).toBeNull();
  });
});
