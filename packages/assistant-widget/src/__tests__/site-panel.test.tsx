// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { SiteAssistantClient, SiteAssistantResult } from "../site/client.js";
import { SiteAssistantLauncher } from "../site/SiteAssistantLauncher.js";
import { CallTimesCard, SiteAssistantPanel, formatCallTime } from "../site/SiteAssistantPanel.js";
import type { SiteAssistantAnswerWire, SiteAssistantRequestWire } from "../site/wire.js";
import { button, click, key, mount, settle, type } from "./dom.js";

/**
 * The public panel and its launcher: what a visitor sees and hears. Roles,
 * focus, the live region, starters and follow-ups, link chips and the card,
 * each failure's tone with its count and Retry, the end of a chat, Copy chat
 * and Start a new chat, the phone keyboard, and the launcher's sizes.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

function reply(text: string, n: number, extra: Partial<SiteAssistantAnswerWire["reply"]> = {}, answersLeft = 6 - n): SiteAssistantResult {
  return { ok: true, data: { chatId: "chat_1", reply: { text, sig: `sig_${n}`, links: [], card: null, ...extra }, answersLeft } };
}

function fakeClient(answer: (request: SiteAssistantRequestWire, n: number, signal?: AbortSignal) => Promise<SiteAssistantResult> | SiteAssistantResult) {
  const requests: SiteAssistantRequestWire[] = [];
  const client: SiteAssistantClient = {
    ask: (request, signal) => {
      requests.push(request);
      return Promise.resolve(answer(request, requests.length, signal));
    },
  };
  return { client, requests };
}

const starters = ["What do you build?", "How does a first call work?"];

describe("the public panel", () => {
  it("is a labelled region with the intro and docked starters, and takes no focus on load", async () => {
    const f = fakeClient((_r, n) => reply("Hi.", n));
    const m = await mount(<SiteAssistantPanel client={f.client} starters={starters} answersPerChat={6} />);
    const region = m.container.querySelector("[role=region]")!;
    expect(region.getAttribute("aria-label")).toBe("Ask the assistant");
    expect(region.querySelector("h2")?.textContent).toBe("Ask the assistant");
    expect(region.querySelector(".aia-intro")?.textContent).toMatch(/checked against them before it's shown/);
    expect(region.querySelector(".aia-dock + form")).not.toBeNull();
    expect([...region.querySelectorAll(".aia-dock button")].map((b) => b.textContent)).toEqual(starters);
    expect(document.activeElement).toBe(document.body);
    const box = region.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(document.getElementById(box.getAttribute("aria-describedby")!)?.textContent).toBe("6 of 6 answers left in this chat.");
    expect(region.querySelector("label.aia-sr")?.getAttribute("for")).toBe(box.id);
    expect(region.querySelector("[data-aia-live]")?.getAttribute("aria-live")).toBe("polite");
    expect(region.querySelector("[aria-busy]")?.getAttribute("aria-busy")).toBe("false");
    await m.unmount();
  });

  it("a starter sends the chat, hides once asked, and the answer shows as paragraphs with link chips, the card and a spoken copy", async () => {
    const f = fakeClient((_r, n) =>
      reply(
        "Sites and small apps.\n\nThe work page shows a few.",
        n,
        {
          links: [
            { href: "/work", label: "Our work", external: false },
            { href: "https://example.com", label: "A live site", external: true },
            { href: "javascript:alert(1)", label: "Not this", external: true },
          ],
          card: { kind: "call_times", typeName: "First call", durationMinutes: 20, times: [{ start: "2026-12-30T17:00:00Z", end: "2026-12-30T17:20:00Z" }], bookHref: "/book" },
        },
        5,
      ),
    );
    const m = await mount(<SiteAssistantPanel client={f.client} starters={starters} renderCard={(card) => <div data-test-card={card.kind}>{card.kind === "call_times" ? card.typeName : null}</div>} />);
    await click(button(m.container, "What do you build?"));
    expect(f.requests).toEqual([{ messages: [{ role: "user", content: "What do you build?" }] }]);
    const answer = m.container.querySelector("[data-aia-message=assistant]")!;
    expect([...answer.querySelectorAll(":scope > p")].map((p) => p.textContent)).toEqual(["Sites and small apps.", "The work page shows a few."]);
    const chips = [...answer.querySelectorAll(".aia-links a")];
    expect(chips.map((a) => a.getAttribute("href"))).toEqual(["/work", "https://example.com"]);
    expect(chips[0]!.getAttribute("target")).toBeNull();
    expect(chips[1]!.getAttribute("target")).toBe("_blank");
    expect(chips[1]!.getAttribute("rel")).toBe("noopener noreferrer");
    expect(chips[1]!.textContent).toBe("A live site (opens in a new tab)");
    expect(answer.querySelector(".aia-links")?.getAttribute("aria-label")).toBe("Pages this answer points to");
    expect(answer.textContent).toContain("Not this");
    expect(answer.querySelector("[data-test-card=call_times]")?.textContent).toBe("First call");
    expect(m.container.querySelector("[data-aia-live]")?.textContent).toBe("Assistant: Sites and small apps.\n\nThe work page shows a few.");
    expect(button(m.container, "What do you build?")).toBeNull();
    expect(button(m.container, "How does a first call work?")).not.toBeNull();
    expect(m.container.querySelector(".aia-user")?.textContent).toBe("You: What do you build?");
    expect(m.container.querySelector(".aia-left")?.textContent).toBe("5 of 6 answers left in this chat.");
    await m.unmount();
  });

  it("draws the built-in call-times card when the host gives no renderer, in the visitor's zone with one way to book", () => {
    expect(formatCallTime("2026-12-30T17:00:00Z", { timeZone: "America/Denver" })).toBe("Wednesday, December 30 at 10:00 AM MST");
    expect(formatCallTime("not a date")).toBe("");
    const holder = document.createElement("div");
    document.body.appendChild(holder);
    return (async () => {
      const m = await mount(
        <CallTimesCard card={{ kind: "call_times", typeName: "First call", durationMinutes: 20, times: [{ start: "2026-12-30T17:00:00Z", end: "2026-12-30T17:20:00Z" }], bookHref: "/book" }} />,
      );
      const card = m.container.querySelector("[data-aia-card=call_times]")!;
      expect(card.textContent).toContain("Open first-call times");
      expect(card.textContent).toContain("First call, 20 minutes");
      expect(card.querySelector("time")?.getAttribute("datetime")).toBe("2026-12-30T17:00:00Z");
      expect(card.querySelector("a")?.getAttribute("href")).toBe("/book");
      await m.unmount();
    })();
  });

  it("offers the server's follow-ups under the last answer, sends one on a tap, and shows none when the server sent none", async () => {
    const f = fakeClient((_r, n) => (n === 1 ? reply("One.", n, { followUps: ["And prices?", "How long?"] }) : reply("Two.", n)));
    const m = await mount(<SiteAssistantPanel client={f.client} />);
    await type(m.container.querySelector("textarea"), "First?");
    await click(button(m.container, "Send"));
    const chips = m.container.querySelector(".aia-followups")!;
    expect(chips.getAttribute("aria-label")).toBe("Ask next");
    expect([...chips.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["And prices?", "How long?"]);
    await click(button(chips, "How long?"));
    expect(f.requests[1]!.messages.at(-1)).toEqual({ role: "user", content: "How long?" });
    expect(m.container.querySelector(".aia-followups")).toBeNull();
    await m.unmount();
  });

  it("shows a busy refusal in its tone with a live count, puts the question back in the box, and Retry re-sends it once the count is over", async () => {
    let busy = true;
    const f = fakeClient((_r, n) => (busy ? { ok: false, code: "rate_limited", message: "That's a lot at once.", status: 429, retryAfter: 1 } : reply("Here you go.", n)));
    const m = await mount(<SiteAssistantPanel client={f.client} />);
    await type(m.container.querySelector("textarea"), "Quick one?");
    await click(button(m.container, "Send"));
    const failure = m.container.querySelector("[data-aia-error]")!;
    expect(failure.getAttribute("data-tone")).toBe("busy");
    expect(failure.querySelector("[role=alert]")?.textContent).toBe("That's a lot at once.");
    expect(failure.querySelector("[data-aia-retry-in]")?.textContent).toBe("You can try again in 1 second.");
    expect(button(failure, "Retry")?.disabled).toBe(true);
    expect(m.container.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Quick one?");
    expect(m.container.querySelector(".aia-user")).toBeNull();
    await wait(1100);
    await settle();
    expect(m.container.querySelector("[data-aia-retry-in]")).toBeNull();
    expect(button(m.container, "Retry")?.disabled).toBe(false);
    busy = false;
    await click(button(m.container, "Retry"));
    expect(f.requests[1]).toEqual({ messages: [{ role: "user", content: "Quick one?" }] });
    expect(m.container.querySelector("[data-aia-error]")).toBeNull();
    expect(m.container.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("");
    expect(m.container.querySelector("[data-aia-message=assistant]")?.textContent).toContain("Here you go.");
    await m.unmount();
  });

  it("never speaks of permission to a visitor; says the switch is off with no Retry and no box; a too-long question gets no Retry either", async () => {
    const forbidden = fakeClient(() => ({ ok: false, code: "forbidden", message: "This chat can't be used from here. Reload the page and try again.", status: 403 }));
    const m = await mount(<SiteAssistantPanel client={forbidden.client} />);
    await type(m.container.querySelector("textarea"), "hi");
    await click(button(m.container, "Send"));
    expect(m.container.querySelector("[role=alert]")?.textContent).not.toMatch(/permission/i);
    expect(m.container.querySelector("[role=alert]")?.textContent).toMatch(/Reload the page/);
    expect(button(m.container, "Retry")).not.toBeNull();
    await m.unmount();

    const off = fakeClient(() => ({ ok: false, code: "off", message: "The AI assistant is switched off right now.", status: 503 }));
    const o = await mount(<SiteAssistantPanel client={off.client} />);
    await type(o.container.querySelector("textarea"), "hi");
    await click(button(o.container, "Send"));
    expect(o.container.querySelector("[data-aia-error]")?.getAttribute("data-tone")).toBe("off");
    expect(button(o.container, "Retry")).toBeNull();
    expect(o.container.querySelector("textarea")?.disabled).toBe(true);
    await o.unmount();

    const long = fakeClient(() => ({ ok: false, code: "input_too_large", message: "That's longer than this chat allows.", status: 413 }));
    const l = await mount(<SiteAssistantPanel client={long.client} />);
    await type(l.container.querySelector("textarea"), "a very long question");
    await click(button(l.container, "Send"));
    expect(l.container.querySelector("[data-aia-error]")?.getAttribute("data-tone")).toBe("too-long");
    expect(button(l.container, "Retry")).toBeNull();
    expect(l.container.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("a very long question");
    await l.unmount();
  });

  it("says how many answers are left, ends the chat at the last one with focus on Start a new chat, and starts over on it", async () => {
    const f = fakeClient((_r, n) => reply(`A${n}`, n, {}, 2 - n));
    const m = await mount(<SiteAssistantPanel client={f.client} answersPerChat={2} starters={starters} />);
    await type(m.container.querySelector("textarea"), "One?");
    await click(button(m.container, "Send"));
    expect(m.container.querySelector(".aia-left")?.textContent).toBe("1 of 2 answers left in this chat.");
    await type(m.container.querySelector("textarea"), "Two?");
    await key(m.container.querySelector("textarea")!, "Enter");
    const ended = m.container.querySelector("[data-aia-ended]")!;
    expect(ended.getAttribute("role")).toBe("status");
    expect(ended.textContent).toContain("This chat has had its 2 answers. Start a new chat to keep going.");
    expect(document.activeElement).toBe(button(ended, "Start a new chat"));
    expect(m.container.querySelector("textarea")?.disabled).toBe(true);
    expect(m.container.querySelector(".aia-left")).toBeNull();
    expect(m.container.querySelector(".aia-dock")).toBeNull();
    expect([...m.container.querySelectorAll("button")].filter((b) => b.textContent === "Start a new chat")).toHaveLength(1);
    await click(button(ended, "Start a new chat"));
    expect(m.container.querySelector("[data-aia-ended]")).toBeNull();
    expect(m.container.querySelector("[data-aia-message=assistant]")).toBeNull();
    expect(m.container.querySelector("textarea")?.disabled).toBe(false);
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    expect(m.container.querySelector(".aia-dock")).not.toBeNull();
    await m.unmount();
  });

  it("Copy chat puts the transcript on the clipboard and says so for a moment", async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void written.push(text) } });
    const f = fakeClient((_r, n) => reply("An answer.", n));
    const m = await mount(<SiteAssistantPanel client={f.client} copy={{ you: "Visitor", assistant: "Helper" }} />);
    expect(button(m.container, "Copy chat")).toBeNull();
    await type(m.container.querySelector("textarea"), "A question?");
    await click(button(m.container, "Send"));
    await click(button(m.container, "Copy chat"));
    expect(written).toEqual(["Visitor: A question?\n\nHelper: An answer."]);
    expect(button(m.container, "Copied")).not.toBeNull();
    await m.unmount();
  });

  it("after the watchdog's time says there was no response and offers Retry", async () => {
    const f = fakeClient(
      (_r, _n, signal) =>
        new Promise<SiteAssistantResult>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const m = await mount(<SiteAssistantPanel client={f.client} watchdogMs={400} />);
    await type(m.container.querySelector("textarea"), "Anyone?");
    await click(button(m.container, "Send"));
    expect(m.container.textContent).toContain("Thinking…");
    expect(m.container.querySelector("[aria-busy]")?.getAttribute("aria-busy")).toBe("true");
    await wait(500);
    await settle();
    const failure = m.container.querySelector("[data-aia-error]")!;
    expect(failure.getAttribute("data-aia-error")).toBe("no_response");
    expect(failure.querySelector("[role=alert]")?.textContent).toBe("No response yet. Try again.");
    expect(button(failure, "Retry")?.disabled).toBe(false);
    expect(m.container.textContent).not.toContain("Thinking…");
    await m.unmount();
  });

  it("the empty slot shows before the first question and goes after it; starters can sit in the log instead; the theme prop is written", async () => {
    const f = fakeClient((_r, n) => reply("Hi.", n));
    const m = await mount(<SiteAssistantPanel client={f.client} starters={starters} theme="dark" empty={<p data-test-example="">A recorded answer</p>} />);
    expect(m.container.querySelector(".aia-public")?.getAttribute("data-theme")).toBe("dark");
    expect(m.container.querySelector("[data-test-example]")).not.toBeNull();
    expect(m.container.querySelector(".aia-dock")).not.toBeNull();
    await click(button(m.container, starters[0]!));
    expect(m.container.querySelector("[data-test-example]")).toBeNull();
    await m.unmount();
    const inLog = await mount(<SiteAssistantPanel client={f.client} starters={starters} startersPlacement="log" />);
    expect(inLog.container.querySelector(".aia-dock")).toBeNull();
    expect(inLog.container.querySelectorAll(".aia-empty .aia-starter")).toHaveLength(2);
    await inLog.unmount();
  });

  it("follows the phone's keyboard: the visible viewport's height is written for the styles", async () => {
    const listeners: Array<() => void> = [];
    const viewport = {
      height: 700,
      offsetTop: 0,
      addEventListener: (_name: string, fn: () => void) => void listeners.push(fn),
      removeEventListener: () => {},
    };
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    const f = fakeClient((_r, n) => reply("Hi.", n));
    const m = await mount(<SiteAssistantPanel client={f.client} />);
    const root = m.container.querySelector<HTMLElement>(".aia-public")!;
    expect(root.style.getPropertyValue("--aia-vvh")).toBe("700px");
    viewport.height = 380;
    viewport.offsetTop = 20;
    await act(async () => {
      for (const fn of listeners) fn();
    });
    expect(root.style.getPropertyValue("--aia-vvh")).toBe("380px");
    expect(root.style.getPropertyValue("--aia-vvt")).toBe("20px");
    await m.unmount();
    Object.defineProperty(window, "visualViewport", { configurable: true, value: undefined });
  });
});

describe("the public launcher", () => {
  it("opens a labelled dialog with focus in the box, expands, minimizes to a pill that brings it back with the chat kept, and closes on Escape with focus back on the button", async () => {
    const f = fakeClient((_r, n) => reply("Hello there.", n));
    const m = await mount(<SiteAssistantLauncher client={f.client} starters={starters} />);
    const launcher = button(m.container, "Ask a question")!;
    expect(launcher.getAttribute("aria-haspopup")).toBe("dialog");
    expect(m.container.querySelector("[role=dialog]")).toBeNull();
    await click(launcher);
    const dialog = m.container.querySelector<HTMLElement>("[role=dialog]")!;
    expect(dialog.getAttribute("aria-modal")).toBeNull();
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("Ask the assistant");
    expect(dialog.querySelector("[role=region]")).toBeNull();
    await settle();
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    expect(dialog.getAttribute("data-size")).toBe("corner");
    await click(button(dialog, "Make the chat bigger"));
    expect(dialog.getAttribute("data-size")).toBe("expanded");
    expect(button(dialog, "Make the chat smaller")).not.toBeNull();

    await type(dialog.querySelector("textarea"), "Hi");
    await click(button(dialog, "Send"));
    expect(dialog.querySelector("[data-aia-message=assistant]")?.textContent).toContain("Hello there.");

    await click(button(dialog, "Minimize the chat"));
    expect(dialog.closest("[hidden]")).not.toBeNull();
    const pill = button(m.container.querySelector("[data-aia-pill]")!, "Ask the assistant")!;
    expect(pill.getAttribute("aria-haspopup")).toBe("dialog");
    await settle();
    expect(document.activeElement).toBe(pill);
    await click(pill);
    expect(dialog.closest("[hidden]")).toBeNull();
    expect(dialog.querySelector("[data-aia-message=assistant]")?.textContent).toContain("Hello there.");
    expect(dialog.getAttribute("data-size")).toBe("expanded");

    await key(dialog, "Escape");
    expect(m.container.querySelector("[role=dialog]")?.closest("[hidden]")).not.toBeNull();
    await settle();
    expect(document.activeElement?.textContent).toContain("Ask a question");
    await click(button(m.container, "Ask a question"));
    expect(m.container.querySelector("[data-aia-message=assistant]")?.textContent).toContain("Hello there.");
    await m.unmount();
  });

  it("closes from the pill too, and the panel's own close button hands focus back to the launcher", async () => {
    const f = fakeClient((_r, n) => reply("Hi.", n));
    const m = await mount(<SiteAssistantLauncher client={f.client} label="Questions?" defaultOpen />);
    expect(m.container.querySelector("[role=dialog]")).not.toBeNull();
    await click(button(m.container, "Minimize the chat"));
    await click(button(m.container.querySelector("[data-aia-pill]")!, "Close the chat"));
    expect(m.container.querySelector("[data-aia-pill]")).toBeNull();
    await settle();
    expect(document.activeElement?.textContent).toContain("Questions?");
    await click(button(m.container, "Questions?"));
    await click(button(m.container.querySelector("[role=dialog]")!, "Close the chat"));
    await settle();
    expect(document.activeElement?.textContent).toContain("Questions?");
    await m.unmount();
  });
});
