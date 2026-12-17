// @vitest-environment happy-dom
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { BoardToolbar, boardFilterFields, EMPTY_FILTERS, FeedbackWorkspace, type BoardFilters, type FeedbackAdminClient, type FeedbackBoardWire, type FeedbackColumnWire } from "../board.js";
import { CSS_TEXT } from "../board-styles.js";
import { AddTicketsDialog } from "../epics.js";
import { button, click, fake, mount, settle, text, type } from "./dom.js";

/**
 * What the staging walk of 2026-12-16 found on the board, fixed:
 *   A. Archive from the panel was silent and the card stayed until a reload.
 *   B. "Add tickets" said "No tickets match that." about an archived ticket.
 *   C. The empty board said "No feedback yet" while the archive held tickets.
 *   D. "Delete it" confirms were the primary teal, not red.
 *   E. At phone width the filter menus wrapped to five rows.
 */

afterEach(() => {
  document.body.innerHTML = "";
  try {
    window.localStorage.clear();
  } catch {
    /* none */
  }
});

const COLUMNS: FeedbackColumnWire[] = [
  { id: "c1", key: "open", label: "Open", color: null, sortOrder: 10, isTerminal: false, wipLimit: null, agingWarnHours: null, agingStaleHours: null, allowAiTransition: false, ticketCount: 1 },
  { id: "c3", key: "done", label: "Done", color: null, sortOrder: 30, isTerminal: true, wipLimit: null, agingWarnHours: null, agingStaleHours: null, allowAiTransition: false, ticketCount: 1 },
];
const FACETS = { status: {}, priority: {}, category: {}, assignee: {}, source: {} };
const card = (id: string, number: string, status: string) => ({
  id,
  ticketNumber: number,
  title: `Ticket ${id}`,
  priority: "medium",
  category: null,
  status,
  assignee: null,
  assigneeId: null,
  source: "widget",
  archivedAt: null,
  createdAt: new Date().toISOString(),
});

function memoryUrl(initial = "") {
  let params = new URLSearchParams(initial);
  return {
    read: () => new URLSearchParams(params),
    write: (next: URLSearchParams) => {
      params = new URLSearchParams(next);
    },
    current: () => params.toString(),
  };
}

describe("A: archiving from the panel", () => {
  it("drops the card at once, closes the panel, says so with a way to the archive, and still asks the server again", async () => {
    let archived = false;
    const boards: unknown[] = [];
    const client = fake<FeedbackAdminClient>({
      board: (options: { filters?: Partial<BoardFilters> }) => {
        boards.push(options.filters?.archived ?? false);
        const open = card("t1", "FB-00001", "open");
        const done = card("t2", "FB-00002", "done");
        // Before the archive both are on the board; after it, only the open one (the server's answer).
        const tickets = archived ? [open] : [open, done];
        return { statuses: COLUMNS, tickets, archivableCount: archived ? 0 : 1, archivedCount: archived ? 1 : 0, totalCount: tickets.length, matchCount: tickets.length, truncated: false, facets: FACETS };
      },
      categories: () => [],
      people: () => ({ people: [], me: null }),
      ticket: () => ({ ...card("t2", "FB-00002", "done"), description: "Receipt printed twice.", context: null, errors: [] }),
      messages: () => [],
      events: () => [],
      markRead: () => undefined,
      archive: () => {
        archived = true;
      },
    });
    const url = memoryUrl();
    const { container } = await mount(<FeedbackWorkspace baseUrl="/x" client={client.target} filterUrl={url} rememberFiltersAs={false} initialTicketId="t2" />);
    expect(text(container)).toContain("Receipt printed twice.");
    expect(button(container, "Archive finished (1)")).not.toBeNull();

    await click(button(container, "Archive"));
    expect(client.of("archive")[0]?.args).toEqual(["t2"]);
    // The panel is gone, the card is gone, the sweep button is gone, and the person is told.
    expect(text(container)).not.toContain("Receipt printed twice.");
    expect([...container.querySelectorAll(".aib-card")].map((el) => text(el))).toEqual([expect.stringContaining("FB-00001")]);
    expect(button(container, "Archive finished (1)")).toBeNull();
    const notice = container.querySelector(".aib-notice[role=status]");
    expect(text(notice)).toContain("FB-00002 archived.");
    // The board was asked again after the archive (the refresh), with the same filters.
    expect(boards.length).toBeGreaterThanOrEqual(2);
    await click(button(notice!, "Show archived tickets"));
    expect(url.current()).toContain("archived");
    expect(container.querySelector(".aib-notice[role=status]")).toBeNull();
  });
});

describe("C: an empty board with an archive", () => {
  it("says Nothing open and how many are archived, and the count opens the archive", async () => {
    const client = fake<FeedbackAdminClient>({
      board: () => ({ statuses: COLUMNS, tickets: [], archivableCount: 0, archivedCount: 3, totalCount: 0, matchCount: 0, truncated: false, facets: FACETS }),
      categories: () => [],
      people: () => ({ people: [], me: null }),
    });
    const url = memoryUrl();
    const { container } = await mount(<FeedbackWorkspace baseUrl="/x" client={client.target} filterUrl={url} rememberFiltersAs={false} />);
    const note = container.querySelector(".aib-toolbar-note");
    expect(text(note)).toBe("Nothing open. 3 archived →");
    expect(text(container)).not.toContain("No feedback yet");
    await click(button(note!, "3 archived"));
    expect(url.current()).toContain("archived");
  });

  it("still says No feedback yet when the archive is empty too, and on an older server that doesn't count it", async () => {
    for (const board of [
      { statuses: COLUMNS, tickets: [], archivableCount: 0, archivedCount: 0, totalCount: 0, matchCount: 0, truncated: false, facets: FACETS },
      { statuses: COLUMNS, tickets: [], archivableCount: 0 },
    ]) {
      const client = fake<FeedbackAdminClient>({ board: () => board, categories: () => [], people: () => ({ people: [], me: null }) });
      const { container } = await mount(<FeedbackWorkspace baseUrl="/x" client={client.target} filterUrl={false} rememberFiltersAs={false} />);
      expect(text(container.querySelector(".aib-toolbar-note"))).toContain("No feedback yet.");
      document.body.innerHTML = "";
    }
  });
});

describe("B: Add tickets and an archived ticket", () => {
  it("asks for archived tickets too, leaves them off the list, and says why", async () => {
    const searches: Array<{ q: string; onlyWithoutEpic: boolean }> = [];
    const found = {
      statuses: COLUMNS,
      tickets: [
        { ...card("t1", "FB-00001", "open"), epicId: null },
        { ...card("t2", "FB-00002", "done"), epicId: null, archivedAt: new Date().toISOString() },
      ],
      epics: [],
      archivableCount: 0,
    } as unknown as FeedbackBoardWire;
    const { container } = await mount(
      <AddTicketsDialog
        epic={{ id: "e1", name: "Checkout" }}
        search={async (input) => {
          searches.push(input);
          // Only the archived one matches "receipt".
          return input.q ? ({ ...found, tickets: found.tickets.filter((ticket) => ticket.archivedAt != null) } as FeedbackBoardWire) : found;
        }}
        onClose={() => undefined}
        onAdd={async () => undefined}
      />,
    );
    await settle(4, 300);
    // Without a search, nothing is said about the archive: the open ticket is offered, the archived one is not.
    expect([...container.querySelectorAll(".aib-pick-list li")].map((li) => text(li))).toEqual(["FB-00001 Ticket t1"]);
    expect(text(container)).not.toContain("archived");
    await type(container.querySelector("input[type=search]"), "receipt");
    await settle(4, 300);
    expect(container.querySelector(".aib-pick-list")).toBeNull();
    expect(text(container.querySelector(".aib-admin-sub"))).toBe("FB-00002 is archived; unarchive it to add it.");
    expect(text(container)).not.toContain("No tickets match that.");
  });
});

describe("D: a confirm that deletes is red", () => {
  it("has its own rule, in the danger color, never the primary one", () => {
    const rule = CSS_TEXT.slice(CSS_TEXT.indexOf(".aib-tool-destructive {"));
    expect(rule.slice(0, rule.indexOf("}"))).toContain("background: var(--aib-danger)");
    expect(rule.slice(0, rule.indexOf("}"))).not.toContain("--aib-accent");
  });
});

describe("E: the filters on a phone", () => {
  function Harness() {
    const [filters, setFilters] = useState<BoardFilters>({ ...EMPTY_FILTERS, priority: ["critical"] });
    const fields = boardFilterFields({ statuses: COLUMNS, categories: [], people: [], me: null, facets: null });
    return <BoardToolbar filters={filters} onChange={setFilters} fields={fields} quickFilters={[]} totalCount={1} matchCount={1} shownCount={1} onCreate={null} />;
  }

  it("sit behind one Filters button that says how many are on, collapsed until pressed; the CSS shows the button only on phones", async () => {
    const { container } = await mount(<Harness />);
    const toggle = button(container, "Filters (1)");
    expect(toggle).not.toBeNull();
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");
    const row = container.querySelector(".aib-filter-fields")!;
    expect(row.getAttribute("data-collapsed")).toBe("true");
    expect(toggle!.getAttribute("aria-controls")).toBe(row.id);
    await click(toggle);
    expect(toggle!.getAttribute("aria-expanded")).toBe("true");
    expect(row.hasAttribute("data-collapsed")).toBe(false);
    // Wider screens never see the button, and the collapsed row only hides under the phone width.
    expect(CSS_TEXT).toMatch(/\.aib-filters-toggle \{ display: none; \}/);
    const phone = CSS_TEXT.slice(CSS_TEXT.indexOf("@media (max-width: 560px)"));
    expect(phone.slice(0, phone.indexOf("\n}"))).toContain(".aib-filters-toggle { display: inline-flex; }");
    expect(phone.slice(0, phone.indexOf("\n}"))).toContain(".aib-filter-fields[data-collapsed] { display: none; }");
  });
});
