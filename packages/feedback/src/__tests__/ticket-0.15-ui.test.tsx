// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { BrowserErrorList, TicketPanel, type FeedbackColumnWire, type TicketContextView } from "../board.js";
import { trimBrowserErrors } from "../browser-errors.js";
import { mount, text } from "./dom.js";

/**
 * 0.15.0 on the ticket panel: repeats of one browser error read as one row
 * with "×N" (and when the first was), and a report that sent the whole page
 * says so ("Whole page") and scrolls it in its box.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const AT = Date.UTC(2026, 11, 10, 17, 30, 5);

describe("repeated browser errors", () => {
  it("show once with ×N, how many times and when the first was in words", async () => {
    const stored = trimBrowserErrors([
      { id: "a", type: "consoleError", message: "Chart failed to draw", timestamp: AT - 60_000 },
      { id: "b", type: "consoleError", message: "Chart failed to draw", timestamp: AT - 30_000 },
      { id: "c", type: "consoleError", message: "Chart failed to draw", timestamp: AT },
      { id: "d", type: "error", message: "Only once", timestamp: AT - 1 },
    ]);
    const { container } = await mount(<BrowserErrorList errors={stored} formatTime={(date) => date.toISOString().slice(11, 19)} />);
    const rows = [...container.querySelectorAll("[data-testid=browser-error]")];
    expect(rows).toHaveLength(2);
    const count = rows[0]!.querySelector(".aib-err-count")!;
    expect(text(count.querySelector("[aria-hidden=true]"))).toBe("×3");
    expect(text(count.querySelector(".aib-sr"))).toBe("Happened 3 times, first at 17:29:05");
    expect(count.getAttribute("title")).toBe(`Happened 3 times, first at ${new Date(AT - 60_000).toLocaleString("en-US")}`);
    expect(rows[1]!.querySelector(".aib-err-count")).toBeNull();
  });

  it("shows no count for a row that says 1, or something that isn't a whole number", async () => {
    const { container } = await mount(
      <BrowserErrorList
        errors={[
          { type: "error", message: "one", timestamp: AT, count: 1 },
          { type: "error", message: "odd", timestamp: AT - 1, count: 2.5 },
        ]}
      />,
    );
    expect(container.querySelectorAll(".aib-err-count")).toHaveLength(0);
  });
});

describe("the picture a report sent", () => {
  const COLUMNS: FeedbackColumnWire[] = [
    { id: "c1", key: "open", label: "Open", color: null, sortOrder: 10, isTerminal: false, wipLimit: null, agingWarnHours: null, agingStaleHours: null, allowAiTransition: false, ticketCount: 1 },
  ];
  const panel = (context: TicketContextView | null) => (
    <TicketPanel
      ticket={{
        id: "t1",
        ticketNumber: "FB-00001",
        title: "Totals don't match",
        priority: "high",
        category: null,
        status: "open",
        assignee: null,
        assigneeId: null,
        source: "widget",
        createdAt: new Date(AT).toISOString(),
        screenshotUrl: "https://store.test/page.jpg",
        annotatedScreenshotUrl: null,
      }}
      detail={{ description: "The total at the bottom doesn't match the top.", context, errors: [] }}
      messages={[]}
      statuses={COLUMNS}
      currentUser="Ada"
      onClose={() => undefined}
      onSend={() => undefined}
      onAssign={() => undefined}
      onMove={() => undefined}
    />
  );

  it("says Whole page, and scrolls it in its own box", async () => {
    const { container } = await mount(panel({ pathname: "/reports", screenshotView: "page" }));
    const link = container.querySelector("a.aib-shot-wrap")!;
    expect(text(link.querySelector(".aib-shot-badge"))).toBe("Whole page");
    expect(link.querySelector(".aib-shot-scroll img")!.getAttribute("alt")).toBe("Whole page for FB-00001");
  });

  it("says nothing new for the screen picture, or a report from an older widget", async () => {
    for (const context of [{ screenshotView: "screen" }, { pathname: "/reports" }, null]) {
      const { container } = await mount(panel(context));
      const link = container.querySelector("a.aib-shot-wrap")!;
      expect(link.querySelector(".aib-shot-badge")).toBeNull();
      expect(link.querySelector(".aib-shot-scroll")).toBeNull();
      expect(link.querySelector("img")!.getAttribute("alt")).toBe("Screenshot for FB-00001");
      document.body.innerHTML = "";
    }
  });
});
