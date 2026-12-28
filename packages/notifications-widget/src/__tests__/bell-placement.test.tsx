// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AlertsBell, PANEL_MARGIN_PX, placePanel } from "../admin/AlertsBell.js";
import { alertsWidgetCss } from "../styles.js";
import { alert, click, fakeTransport, FakeBroadcastChannel, key, listOf, mount, ok, type Mounted } from "./dom.js";

/**
 * Where the bell's popover opens (ticket FB-00003, "cant see the
 * notifications": on one site's /admin/comms the bell sits in the left
 * sidebar, and the popover, lined up with the bell's right edge and growing
 * left, ran about 200 px off the left of a 1511 px window).
 *
 * happy-dom does no layout, so each test says where the bell is and how wide
 * the popover is (getBoundingClientRect) and how wide the window is
 * (innerWidth). `landed` then works out where the stylesheet puts the popover
 * from the class and inline `left` the bell wrote: `.ainw-panel` is
 * `right: 0` on the bell's box (its right edge on the bell's right edge), and
 * `.ainw-panel-start` is `left: 0` (its left edge on the bell's left edge),
 * moved by an inline `left` when there is one.
 */

interface Box {
  left: number;
  right: number;
}

const PANEL_WIDTH = 360;
let bellBox: Box = { left: 0, right: 44 };
let panelWidth = PANEL_WIDTH;
let measured = 0;

function rect(left: number, width: number): DOMRect {
  return { x: left, y: 0, left, right: left + width, top: 0, bottom: 44, width, height: 44, toJSON: () => ({}) } as DOMRect;
}

beforeEach(() => {
  FakeBroadcastChannel.install();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { origin: "https://app.test", href: "https://app.test/admin/comms", assign: vi.fn() },
  });
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1511 });
  bellBox = { left: 0, right: 44 };
  panelWidth = PANEL_WIDTH;
  measured = 0;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.classList.contains("ainw-bell")) {
      measured += 1;
      return rect(bellBox.left, bellBox.right - bellBox.left);
    }
    if (this.classList.contains("ainw-panel")) return rect(0, panelWidth);
    return rect(0, 0);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const bell = () =>
  fakeTransport({
    count: () => ok({ unread: 1, reachable: true }),
    list: () => ok(listOf([alert()])),
  });

const panelOf = (m: Mounted) => m.container.querySelector<HTMLElement>(".ainw-panel");

/** Where the popover's edges land on the screen, by the stylesheet's rules. */
function landed(m: Mounted): Box {
  const panel = panelOf(m)!;
  const start = panel.classList.contains("ainw-panel-start");
  const nudge = panel.style.left ? Number.parseFloat(panel.style.left) : 0;
  const left = start ? bellBox.left + nudge : bellBox.right - panelWidth;
  return { left, right: left + panelWidth };
}

function expectInside(box: Box, screen: number) {
  expect(box.left).toBeGreaterThanOrEqual(PANEL_MARGIN_PX);
  expect(box.right).toBeLessThanOrEqual(screen - PANEL_MARGIN_PX);
}

async function openBell(element = <AlertsBell transport={bell().transport} pollMs={0} />): Promise<Mounted> {
  const m = await mount(element);
  await click(m.container.querySelector(".ainw-bell"));
  expect(panelOf(m)?.getAttribute("data-ainw-mode")).toBe("popover");
  return m;
}

describe("where the popover opens (align, default auto)", () => {
  it("a bell at the top right: lined up with its right edge, exactly as before", async () => {
    bellBox = { left: 1443, right: 1487 };
    const m = await openBell();
    const panel = panelOf(m)!;
    expect(panel.className).toBe("ainw-panel");
    expect(panel.getAttribute("style")).toBeNull();
    expect(landed(m)).toEqual({ left: 1127, right: 1487 });
    expectInside(landed(m), 1511);
    expect(measured).toBeGreaterThan(0);
    await m.unmount();
  });

  it("a bell in a left sidebar (FB-00003, 1511 px window): lined up with its left edge, all of it on the screen", async () => {
    bellBox = { left: 140, right: 180 };
    const m = await openBell();
    const panel = panelOf(m)!;
    expect(panel.classList.contains("ainw-panel-start")).toBe(true);
    expect(panel.getAttribute("style")).toBeNull();
    expect(landed(m)).toEqual({ left: 140, right: 500 });
    expectInside(landed(m), 1511);
    await m.unmount();
  });

  it("neither edge fits (a narrow window, the bell in the middle): moved just enough to stay 8 px inside", async () => {
    window.innerWidth = 660;
    bellBox = { left: 308, right: 352 };
    const m = await openBell();
    const panel = panelOf(m)!;
    expect(panel.classList.contains("ainw-panel-start")).toBe(true);
    expect(panel.style.left).toBe("-300px");
    expect(landed(m)).toEqual({ left: 8, right: 368 });
    expectInside(landed(m), 660);
    await m.unmount();
  });

  it("a popover a host made wider, the bell hard against the right edge: kept 8 px in from the right", async () => {
    window.innerWidth = 700;
    panelWidth = 420;
    bellBox = { left: 650, right: 694 };
    const m = await openBell();
    expect(panelOf(m)!.style.left).toBe("-378px");
    expect(landed(m)).toEqual({ left: 272, right: 692 });
    expectInside(landed(m), 700);
    await m.unmount();
  });

  it("re-places it when the window is resized while it is open, and stops listening once closed", async () => {
    bellBox = { left: 140, right: 180 };
    const m = await openBell();
    expect(panelOf(m)!.classList.contains("ainw-panel-start")).toBe(true);

    // The layout moves the bell to the top right of a wider window.
    window.innerWidth = 1600;
    bellBox = { left: 1530, right: 1574 };
    await act(async () => window.dispatchEvent(new Event("resize")));
    expect(panelOf(m)!.className).toBe("ainw-panel");
    expect(panelOf(m)!.getAttribute("style")).toBeNull();
    expectInside(landed(m), 1600);

    // Then the window narrows until neither edge fits.
    window.innerWidth = 660;
    bellBox = { left: 308, right: 352 };
    await act(async () => window.dispatchEvent(new Event("resize")));
    expect(panelOf(m)!.classList.contains("ainw-panel-start")).toBe(true);
    expect(landed(m)).toEqual({ left: 8, right: 368 });

    await key(document, "Escape");
    expect(panelOf(m)).toBeNull();
    const before = measured;
    await act(async () => window.dispatchEvent(new Event("resize")));
    expect(measured).toBe(before);
    await m.unmount();
  });

  it("measures again on every open: the same bell opens toward the room it has each time", async () => {
    bellBox = { left: 140, right: 180 };
    const m = await openBell();
    expect(panelOf(m)!.classList.contains("ainw-panel-start")).toBe(true);
    await key(document, "Escape");
    bellBox = { left: 1443, right: 1487 };
    await click(m.container.querySelector(".ainw-bell"));
    expect(panelOf(m)!.className).toBe("ainw-panel");
    await m.unmount();
  });
});

describe("align pinned by the host", () => {
  it('"end" keeps the right edge on the bell even in a left sidebar; "start" keeps the left edge even at the top right', async () => {
    bellBox = { left: 140, right: 180 };
    const end = await openBell(<AlertsBell transport={bell().transport} pollMs={0} align="end" />);
    expect(panelOf(end)!.className).toBe("ainw-panel");
    expect(panelOf(end)!.getAttribute("style")).toBeNull();
    await act(async () => window.dispatchEvent(new Event("resize")));
    expect(panelOf(end)!.className).toBe("ainw-panel");
    await end.unmount();

    bellBox = { left: 1443, right: 1487 };
    const start = await openBell(<AlertsBell transport={bell().transport} pollMs={0} align="start" />);
    expect(panelOf(start)!.className).toBe("ainw-panel ainw-panel-start");
    expect(panelOf(start)!.getAttribute("style")).toBeNull();
    await start.unmount();
    expect(measured).toBe(0);
  });
});

describe("the phone sheet", () => {
  it("under 640 px is the same full-width sheet whatever `align` says or where the bell is, and a resize leaves it alone", async () => {
    window.innerWidth = 390;
    for (const align of ["auto", "start", "end"] as const) {
      for (const at of [
        { left: 8, right: 52 },
        { left: 338, right: 382 },
      ]) {
        bellBox = at;
        const m = await mount(<AlertsBell transport={bell().transport} pollMs={0} align={align} />);
        await click(m.container.querySelector(".ainw-bell"));
        const panel = panelOf(m)!;
        expect(panel.getAttribute("data-ainw-mode")).toBe("sheet");
        expect(panel.className, align).toBe("ainw-panel");
        expect(panel.getAttribute("style"), align).toBeNull();
        await act(async () => window.dispatchEvent(new Event("resize")));
        expect(panelOf(m)!.className, align).toBe("ainw-panel");
        await m.unmount();
      }
    }
    expect(measured).toBe(0);
  });
});

describe("placePanel, the auto rule", () => {
  it("end if it fits, else start if it fits, else the least move from end that stays inside", () => {
    // Top right of a 1511 px window: end.
    expect(placePanel({ left: 1443, right: 1487 }, 360, 1511)).toEqual({ side: "end", left: null });
    // Left sidebar (FB-00003): start.
    expect(placePanel({ left: 140, right: 180 }, 360, 1511)).toEqual({ side: "start", left: null });
    // End fits exactly at the margin: still end.
    expect(placePanel({ left: 324, right: 368 }, 360, 1000)).toEqual({ side: "end", left: null });
    // One px short of that: start.
    expect(placePanel({ left: 323, right: 367 }, 360, 1000)).toEqual({ side: "start", left: null });
    // Neither: clamped to the left margin...
    expect(placePanel({ left: 308, right: 352 }, 360, 660)).toEqual({ side: "start", left: -300 });
    // ...or to the right margin.
    expect(placePanel({ left: 650, right: 694 }, 420, 700)).toEqual({ side: "start", left: -378 });
    // Wider than the screen allows: the left edge stays in.
    expect(placePanel({ left: 100, right: 144 }, 400, 300)).toEqual({ side: "start", left: -92 });
  });
});

describe("the stylesheet", () => {
  it("keeps the popover's right edge on the bell by default, and the start class moves it to the left edge", () => {
    const css = alertsWidgetCss();
    expect(css).toMatch(/\.ainw-panel \{[^}]*position: absolute; top: calc\(100% \+ 6px\); right: 0;/);
    expect(css).toMatch(/\.ainw-panel-start \{ right: auto; left: 0; \}/);
  });
});
