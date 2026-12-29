import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { BookingConfig, BookResponse, PublicBooking, Slot } from "../types.js";

/**
 * A tiny DOM harness (React's act + createRoot, no testing library) and a
 * fake booking server behind a stubbed `fetch`: every request is recorded
 * (method, URL, parsed body), and each route answers from a function the test
 * can replace. Nothing leaves the process.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export interface Mounted {
  container: HTMLElement;
  root: Root;
  render: (element: ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

export async function mount(element: ReactElement): Promise<Mounted> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = async (next: ReactElement) => {
    await act(async () => {
      root.render(next);
    });
    await settle();
  };
  await render(element);
  return {
    container,
    root,
    render,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

export async function settle(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

export async function click(element: Element | null | undefined): Promise<void> {
  if (!element) throw new Error("click: no element");
  await act(async () => {
    (element as HTMLElement).click();
  });
  await settle();
}

/** Set a controlled field's value the way a person typing does. */
export async function type(element: Element | null | undefined, value: string): Promise<void> {
  if (!element) throw new Error("type: no element");
  const field = element as HTMLInputElement | HTMLTextAreaElement;
  const proto = Object.getPrototypeOf(field) as object;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  await act(async () => {
    setter?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

export async function submit(form: Element | null | undefined): Promise<void> {
  if (!form) throw new Error("submit: no form");
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

export function button(container: ParentNode, name: string | RegExp): HTMLButtonElement | null {
  return (
    [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => {
      const text = b.textContent?.trim() ?? "";
      const label = b.getAttribute("aria-label") ?? "";
      return typeof name === "string" ? text === name || label === name : name.test(text) || name.test(label);
    }) ?? null
  );
}

// ---------------------------------------------------------------------------
// The fake booking server
// ---------------------------------------------------------------------------

export interface SeenRequest {
  method: string;
  url: string;
  path: string;
  body: Record<string, unknown> | null;
}

export interface FakeAnswer {
  status: number;
  body: unknown;
}

export type Route = "config" | "slots" | "hold" | "release" | "book";

export const HOLD_TOKEN = (n: number) => `hold_${String(n).padStart(40, "0")}`;

export const CONFIG: BookingConfig = {
  sandbox: false,
  hostDisplayName: "Jordan",
  hostTimezone: "America/Denver",
  types: [
    {
      key: "first-call",
      name: "First call",
      description: "A short call about your project.",
      durationMinutes: 30,
      media: ["video", "phone"],
      minNoticeMinutes: 240,
      horizonDays: 21,
    },
  ],
  defaultCallingCode: "1",
  emailsEnabled: true,
  contactEmail: null,
};

export function bookingFor(slot: Slot, overrides: Partial<PublicBooking> = {}): PublicBooking {
  return {
    status: "confirmed",
    start: slot.start,
    end: slot.end,
    typeName: "First call",
    typeKey: "first-call",
    durationMinutes: 30,
    hostDisplayName: "Jordan",
    hostTimezone: "America/Denver",
    inviteeName: "Ada",
    inviteeTimezone: "America/Denver",
    medium: "video",
    meetingLink: "https://meet.example.com/abc",
    hostPhone: null,
    inviteMailbox: null,
    googleCalendarUrl: "https://calendar.google.com/calendar/render?action=TEMPLATE&text=First",
    canCancel: true,
    canReschedule: true,
    sandbox: false,
    ...overrides,
  };
}

export const error = (status: number, code: string, message = code): FakeAnswer => ({ status, body: { error: { code, message } } });

export interface FakeServer {
  requests: SeenRequest[];
  /** Replace how a route answers (the request's parsed body is passed in). */
  on: (route: Route, answer: (request: SeenRequest, n: number) => FakeAnswer | Promise<FakeAnswer>) => void;
  /** Requests to one route. */
  of: (route: Route) => SeenRequest[];
  slots: Slot[];
  restore: () => void;
}

function routeOf(path: string): Route | null {
  if (path.endsWith("/v1/config")) return "config";
  if (path.endsWith("/v1/slots")) return "slots";
  if (path.endsWith("/v1/hold/release")) return "release";
  if (path.endsWith("/v1/hold")) return "hold";
  if (path.endsWith("/v1/book")) return "book";
  return null;
}

/**
 * Stubs `globalThis.fetch` with a booking server that answers the public
 * routes. Defaults: the CONFIG above, `slots` as the open times, a hold of
 * whatever start is asked, and a booking of it.
 */
export function fakeServer(slots: Slot[], options: { config?: BookingConfig } = {}): FakeServer {
  const requests: SeenRequest[] = [];
  const counts = new Map<Route, number>();
  const answers = new Map<Route, (request: SeenRequest, n: number) => FakeAnswer | Promise<FakeAnswer>>();
  const server: FakeServer = {
    requests,
    slots,
    on: (route, answer) => answers.set(route, answer),
    of: (route) => requests.filter((request) => routeOf(request.path) === route),
    restore: () => {
      globalThis.fetch = original;
    },
  };
  answers.set("config", () => ({ status: 200, body: options.config ?? CONFIG }));
  answers.set("slots", () => ({ status: 200, body: { slots: server.slots, busySync: "off" } }));
  answers.set("hold", (request, n) => {
    const start = String(request.body?.start);
    const slot = server.slots.find((s) => Date.parse(s.start) === Date.parse(start)) ?? { start, end: start };
    return { status: 200, body: { holdToken: HOLD_TOKEN(n), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), start: slot.start, end: slot.end } };
  });
  answers.set("release", () => ({ status: 200, body: { ok: true } }));
  answers.set("book", (request): FakeAnswer => {
    const start = String(request.body?.start);
    const slot = server.slots.find((s) => Date.parse(s.start) === Date.parse(start)) ?? { start, end: start };
    const response: BookResponse = {
      booking: bookingFor(slot, { inviteeName: String(request.body?.name ?? "") }),
      manageToken: "mt_secret_token",
      manageUrl: "https://example.com/book/manage/mt_secret_token",
    };
    return { status: 200, body: response };
  });
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url, "https://example.com");
    let body: Record<string, unknown> | null = null;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = null;
      }
    }
    const seen: SeenRequest = { method: init?.method ?? "GET", url, path: parsed.pathname, body };
    requests.push(seen);
    const route = routeOf(parsed.pathname);
    if (!route) return new Response(JSON.stringify({ error: { code: "not_found", message: "no route" } }), { status: 404 });
    const n = (counts.get(route) ?? 0) + 1;
    counts.set(route, n);
    const answer = await answers.get(route)!(seen, n);
    if (answer.status === 0) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return server;
}

/** Open slots on the next few days from `now`, at 16:00Z (9 or 10 AM in Denver), plus a second time on the first day. */
export function upcomingSlots(now = Date.now(), days = 5): Slot[] {
  const out: Slot[] = [];
  const first = new Date(now);
  first.setUTCHours(16, 0, 0, 0);
  for (let i = 2; i < 2 + days; i += 1) {
    const start = new Date(first.getTime() + i * 86_400_000);
    out.push({ start: start.toISOString(), end: new Date(start.getTime() + 30 * 60_000).toISOString() });
    if (i === 2) {
      const later = new Date(start.getTime() + 60 * 60_000);
      out.push({ start: later.toISOString(), end: new Date(later.getTime() + 30 * 60_000).toISOString() });
    }
  }
  return out;
}
