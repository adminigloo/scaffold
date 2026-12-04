// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorDetail, ErrorList, type ErrorRowView } from "../admin.js";
import { button, choose, click, mount, text } from "./dom.js";

afterEach(() => {
  document.body.innerHTML = "";
});

const ROWS: ErrorRowView[] = [
  {
    fingerprint: "fp-open",
    message: "Payment gateway timed out",
    source: "webhook",
    occurrences: 42,
    firstSeenAt: new Date("2026-01-01T00:00:00Z"),
    lastSeenAt: new Date("2026-01-02T00:00:00Z"),
    resolvedAt: null,
  },
  {
    fingerprint: "fp-resolved",
    message: "Old bug, long fixed",
    source: "trpc",
    occurrences: 3,
    firstSeenAt: new Date("2025-12-01T00:00:00Z"),
    lastSeenAt: new Date("2025-12-02T00:00:00Z"),
    resolvedAt: new Date("2025-12-03T00:00:00Z"),
  },
];

describe("ErrorList", () => {
  it("renders every row's message, source and occurrence count", async () => {
    const { container } = await mount(
      <ErrorList rows={ROWS} status="all" onStatusChange={() => {}} />,
    );
    expect(text(container)).toContain("Payment gateway timed out");
    expect(text(container)).toContain("webhook");
    expect(text(container)).toContain("42");
    expect(text(container)).toContain("Old bug, long fixed");
  });

  it("shows an open badge for an unresolved row and a resolved badge for a resolved one", async () => {
    const { container } = await mount(
      <ErrorList rows={ROWS} status="all" onStatusChange={() => {}} />,
    );
    const rows = [...container.querySelectorAll("tbody tr")];
    expect(text(rows[0] ?? null)).toContain("Open");
    expect(text(rows[1] ?? null)).toContain("Resolved");
  });

  it("counts the rows it was given, or the host's total across every page", async () => {
    const one = await mount(<ErrorList rows={ROWS} status="all" onStatusChange={() => {}} />);
    expect(text(one.container.querySelector(".aob-count"))).toBe("2 errors");
    document.body.innerHTML = "";

    const paged = await mount(
      <ErrorList rows={ROWS} total={1234} status="all" onStatusChange={() => {}} />,
    );
    expect(text(paged.container.querySelector(".aob-count"))).toBe("1,234 errors");
  });

  it("puts the table in a focusable, labeled scroll region so a phone page never scrolls sideways", async () => {
    const { container } = await mount(<ErrorList rows={ROWS} status="all" onStatusChange={() => {}} />);
    const region = container.querySelector(".aob-table-scroll");
    expect(region?.getAttribute("role")).toBe("region");
    expect(region?.getAttribute("tabindex")).toBe("0");
    const caption = container.querySelector("caption");
    expect(region?.getAttribute("aria-labelledby")).toBe(caption?.id);
    expect(region?.querySelector("table")).not.toBeNull();
  });

  it("shows the empty state when there are no rows", async () => {
    const { container } = await mount(
      <ErrorList rows={[]} status="open" onStatusChange={() => {}} />,
    );
    expect(text(container)).toContain("No errors to show");
    expect(container.querySelector("table")).toBeNull();
  });

  it("reports a status change from the select, without filtering client-side", async () => {
    const onStatusChange = vi.fn();
    const { container } = await mount(
      <ErrorList rows={ROWS} status="open" onStatusChange={onStatusChange} />,
    );
    await choose(container.querySelector("select"), "resolved");
    expect(onStatusChange).toHaveBeenCalledWith("resolved");
  });

  it("calls onSelect with the row when its message is activated, via a real <button>", async () => {
    const onSelect = vi.fn();
    const { container } = await mount(
      <ErrorList rows={ROWS} status="all" onStatusChange={() => {}} onSelect={onSelect} />,
    );
    const rowButton = container.querySelector(".aob-row-btn");
    expect(rowButton?.tagName).toBe("BUTTON");
    await click(rowButton);
    expect(onSelect).toHaveBeenCalledWith(ROWS[0]);
  });

  it("renders plain text, not a button, for the message when onSelect is absent", async () => {
    const { container } = await mount(
      <ErrorList rows={ROWS} status="all" onStatusChange={() => {}} />,
    );
    expect(container.querySelector(".aob-row-btn")).toBeNull();
  });

  it("offers Resolve on an open row and Reopen on a resolved one", async () => {
    const onResolve = vi.fn();
    const onReopen = vi.fn();
    const { container } = await mount(
      <ErrorList rows={ROWS} status="all" onStatusChange={() => {}} onResolve={onResolve} onReopen={onReopen} />,
    );
    const rows = [...container.querySelectorAll("tbody tr")];

    await click(button(rows[0] as ParentNode, "Resolve"));
    expect(onResolve).toHaveBeenCalledWith("fp-open");

    await click(button(rows[1] as ParentNode, "Reopen"));
    expect(onReopen).toHaveBeenCalledWith("fp-resolved");
  });

  it("disables only the busy row's button", async () => {
    const { container } = await mount(
      <ErrorList
        rows={ROWS}
        status="all"
        onStatusChange={() => {}}
        onResolve={() => {}}
        onReopen={() => {}}
        busyFingerprint="fp-open"
      />,
    );
    const rows = [...container.querySelectorAll("tbody tr")];
    expect(button(rows[0] as ParentNode, "Resolve")?.disabled).toBe(true);
    expect(button(rows[1] as ParentNode, "Reopen")?.disabled).toBe(false);
  });

  it("marks the selected row", async () => {
    const { container } = await mount(
      <ErrorList rows={ROWS} status="all" onStatusChange={() => {}} selectedFingerprint="fp-open" />,
    );
    const rows = [...container.querySelectorAll("tbody tr")];
    expect(rows[0]?.className).toContain("aob-row-selected");
    expect(rows[1]?.className ?? "").not.toContain("aob-row-selected");
  });

  it("has real table semantics: a caption and column headers", async () => {
    const { container } = await mount(
      <ErrorList rows={ROWS} status="open" onStatusChange={() => {}} />,
    );
    expect(container.querySelector("table caption")).not.toBeNull();
    const headers = [...container.querySelectorAll("th")].map((h) => text(h));
    expect(headers).toContain("Message");
    expect(headers).toContain("Occurrences");
  });
});

describe("ErrorDetail", () => {
  const DETAIL = {
    ...ROWS[0]!,
    stack: "Error: timed out\n    at fetchPayment (gateway.js:12:4)",
    context: { requestId: "req_123", retryCount: 3 },
  };

  it("renders the full message, stack and context", async () => {
    const { container } = await mount(<ErrorDetail error={DETAIL} />);
    expect(text(container)).toContain("Payment gateway timed out");
    const pre = container.querySelector("pre");
    expect(text(pre)).toContain("fetchPayment");
    expect(text(container)).toContain("requestId");
    expect(text(container)).toContain("req_123");
  });

  it("omits the stack section when there is none", async () => {
    const { container } = await mount(<ErrorDetail error={{ ...ROWS[0]!, stack: null }} />);
    expect(container.querySelector("pre")).toBeNull();
  });

  it("shows Resolve for an open error and calls onResolve", async () => {
    const onResolve = vi.fn();
    const { container } = await mount(<ErrorDetail error={DETAIL} onResolve={onResolve} />);
    await click(button(container, "Resolve"));
    expect(onResolve).toHaveBeenCalledTimes(1);
  });

  it("shows Reopen for a resolved error and calls onReopen", async () => {
    const onReopen = vi.fn();
    const resolved = { ...DETAIL, resolvedAt: new Date("2026-01-03T00:00:00Z") };
    const { container } = await mount(<ErrorDetail error={resolved} onReopen={onReopen} />);
    expect(button(container, "Resolve")).toBeNull();
    await click(button(container, "Reopen"));
    expect(onReopen).toHaveBeenCalledTimes(1);
  });

  it("disables Resolve/Reopen while busy", async () => {
    const { container } = await mount(<ErrorDetail error={DETAIL} onResolve={() => {}} busy />);
    expect(button(container, "Resolve")?.disabled).toBe(true);
  });

  it("calls onClose from a labelled close button", async () => {
    const onClose = vi.fn();
    const { container } = await mount(<ErrorDetail error={DETAIL} onClose={onClose} />);
    await click(button(container, "Close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("labels the region with the error's own message for assistive tech", async () => {
    const { container } = await mount(<ErrorDetail error={DETAIL} />);
    const region = container.querySelector('[role="region"]');
    const labelId = region?.getAttribute("aria-labelledby");
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId ?? "")?.textContent).toContain("Payment gateway timed out");
  });
});
