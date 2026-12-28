// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { SiteAssistantClient, SiteAssistantResult } from "../site/client.js";
import { SiteAssistantLauncher } from "../site/SiteAssistantLauncher.js";
import { SiteAssistantPanel } from "../site/SiteAssistantPanel.js";
import type { SiteAssistantAnswerWire, SiteAssistantRequestWire } from "../site/wire.js";
import { button, click, mount, settle, type } from "./dom.js";

/**
 * The public panel's review fixes, what a screen reader hears and where
 * focus lands: the retry-after wait said once and kept out of the alert, a
 * long wait in a visitor's words, focus after a starter or a follow-up and
 * on reopening an ended chat, a failed Retry putting the question back,
 * identical answers each announced, the pill's name and the expand button's
 * state, and who said what in the log.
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

const live = (container: ParentNode) => container.querySelector("[data-aia-live]")!;
const alertOf = (container: ParentNode) => container.querySelector("[role=alert]")!;
const failureOf = (container: ParentNode) => container.querySelector("[data-aia-error]")!;

describe("the retry-after wait", () => {
  it("is said once in a visitor's words, outside the alert, and the alert never ticks", async () => {
    const f = fakeClient(() => ({ ok: false, code: "rate_limited", message: "That's today's share of questions. It opens again tomorrow.", status: 429, retryAfter: 7200 }));
    const m = await mount(<SiteAssistantPanel client={f.client} />);
    await type(m.container.querySelector("textarea"), "One more?");
    await click(button(m.container, "Send"));
    const alert = alertOf(m.container);
    expect(alert.textContent).toBe("That's today's share of questions. It opens again tomorrow.");
    expect(alert.textContent).not.toMatch(/7200|seconds/);
    const count = m.container.querySelector("[data-aia-retry-in]")!;
    expect(count.closest("[role=alert]")).toBeNull();
    expect(count.textContent).toBe("You can try again in about 2 hours.");
    expect(live(m.container).textContent).toBe("You can try again in about 2 hours.");
    expect(failureOf(m.container).getAttribute("data-tone")).toBe("busy");
    const before = alert.textContent;
    await wait(1100);
    await settle();
    expect(alertOf(m.container).textContent).toBe(before);
    expect(m.container.querySelector("[data-aia-retry-in]")?.textContent).toBe("You can try again in about 2 hours.");
    await m.unmount();
  });

  it("counts seconds under a minute, and says once more when Retry becomes available", async () => {
    const f = fakeClient(() => ({ ok: false, code: "rate_limited", message: "Wait.", status: 429, retryAfter: 2 }));
    const m = await mount(<SiteAssistantPanel client={f.client} />);
    await type(m.container.querySelector("textarea"), "Now?");
    await click(button(m.container, "Send"));
    expect(m.container.querySelector("[data-aia-retry-in]")?.textContent).toBe("You can try again in 2 seconds.");
    expect(live(m.container).textContent).toBe("You can try again in 2 seconds.");
    const alertBefore = alertOf(m.container).textContent;
    await wait(1100);
    await settle();
    expect(m.container.querySelector("[data-aia-retry-in]")?.textContent).toBe("You can try again in 1 second.");
    expect(alertOf(m.container).textContent).toBe(alertBefore);
    expect(live(m.container).textContent).toBe("You can try again in 2 seconds.");
    await wait(1100);
    await settle();
    expect(m.container.querySelector("[data-aia-retry-in]")).toBeNull();
    expect(button(m.container, "Retry")?.disabled).toBe(false);
    expect(live(m.container).textContent).toBe("You can try again now.");
    await m.unmount();
  });
});

describe("focus after the visitor acts", () => {
  it("moves to the box when a starter sends", async () => {
    const f = fakeClient((_r, n) => reply("Hi.", n));
    const m = await mount(<SiteAssistantPanel client={f.client} starters={["What do you build?"]} />);
    expect(document.activeElement).toBe(document.body);
    await click(button(m.container, "What do you build?"));
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    await m.unmount();
  });

  it("moves to the box when a follow-up sends", async () => {
    const f = fakeClient((_r, n) => (n === 1 ? reply("One.", n, { followUps: ["And prices?"] }) : reply("Two.", n)));
    const m = await mount(<SiteAssistantPanel client={f.client} />);
    await type(m.container.querySelector("textarea"), "First?");
    await click(button(m.container, "Send"));
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(document.activeElement).toBe(document.body);
    await click(button(m.container.querySelector(".aia-followups")!, "And prices?"));
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    await m.unmount();
  });

  // The Failure block (and its Retry button) goes while the retry is busy, so focus must move on (the verifier's probe, 2026-12-28).
  it("moves to the box when Retry sends, whether the retry works or fails again", async () => {
    let fail = true;
    const f = fakeClient((_r, n) => (fail ? { ok: false, code: "model_failed", message: "Couldn't answer that one.", status: 502 } : reply("Now it works.", n)));
    const m = await mount(<SiteAssistantPanel client={f.client} />);
    await type(m.container.querySelector("textarea"), "Hello?");
    await click(button(m.container, "Send"));
    (document.activeElement as HTMLElement | null)?.blur?.();
    await click(button(m.container, "Retry"));
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    fail = false;
    (document.activeElement as HTMLElement | null)?.blur?.();
    await click(button(m.container, "Retry"));
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    await m.unmount();
  });

  it("lands on Start a new chat when the launcher reopens an ended chat", async () => {
    const f = fakeClient((_r, n) => reply("The last one.", n, {}, 0));
    const m = await mount(<SiteAssistantLauncher client={f.client} answersPerChat={1} defaultOpen />);
    const dialog = m.container.querySelector<HTMLElement>("[role=dialog]")!;
    await type(dialog.querySelector("textarea"), "Only one?");
    await click(button(dialog, "Send"));
    expect(dialog.querySelector("[data-aia-ended]")).not.toBeNull();
    await click(button(dialog, "Minimize the chat"));
    await settle();
    await click(m.container.querySelector<HTMLButtonElement>(".aia-pub-pill-open"));
    await settle();
    expect(document.activeElement?.textContent).toBe("Start a new chat");
    await m.unmount();
  });
});

describe("a Retry that fails again", () => {
  it("puts the question back into the box, like a failed send does", async () => {
    const f = fakeClient(() => ({ ok: false, code: "model_failed", message: "Couldn't answer that one.", status: 502 }));
    const m = await mount(<SiteAssistantPanel client={f.client} />);
    await type(m.container.querySelector("textarea"), "Hard one?");
    await click(button(m.container, "Send"));
    expect(m.container.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Hard one?");
    await click(button(m.container, "Retry"));
    expect(f.requests).toHaveLength(2);
    expect(failureOf(m.container)).not.toBeNull();
    expect(m.container.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Hard one?");
    expect(button(m.container, "Retry")).not.toBeNull();
    await m.unmount();
  });
});

describe("the live region", () => {
  it("announces two identical answers in a row, each time", async () => {
    const f = fakeClient(() => reply("The same words.", 1));
    const m = await mount(<SiteAssistantPanel client={f.client} />);
    await type(m.container.querySelector("textarea"), "First?");
    await click(button(m.container, "Send"));
    expect(live(m.container).textContent).toBe("Assistant: The same words.");
    // A screen reader speaks a polite region when its content changes; the same text left in place is silence.
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((list) => records.push(...list));
    observer.observe(live(m.container), { childList: true, characterData: true, subtree: true });
    await type(m.container.querySelector("textarea"), "Again?");
    await click(button(m.container, "Send"));
    records.push(...observer.takeRecords());
    observer.disconnect();
    expect(records.length).toBeGreaterThan(0);
    expect(live(m.container).textContent).toBe("Assistant: The same words.");
    await m.unmount();
  });
});

describe("the launcher's names", () => {
  it("the pill's name is its visible words, and the expand button changes its label, not a pressed state", async () => {
    const f = fakeClient((_r, n) => reply("Hi.", n));
    const m = await mount(<SiteAssistantLauncher client={f.client} defaultOpen />);
    const dialog = m.container.querySelector<HTMLElement>("[role=dialog]")!;
    const expand = dialog.querySelector<HTMLButtonElement>("[data-aia-expand]")!;
    expect(expand.getAttribute("aria-label")).toBe("Make the chat bigger");
    expect(expand.getAttribute("aria-pressed")).toBeNull();
    await click(expand);
    expect(dialog.querySelector("[data-aia-expand]")?.getAttribute("aria-label")).toBe("Make the chat smaller");
    expect(dialog.querySelector("[data-aia-expand]")?.getAttribute("aria-pressed")).toBeNull();
    await click(button(dialog, "Minimize the chat"));
    const pill = m.container.querySelector<HTMLButtonElement>(".aia-pub-pill-open")!;
    expect(pill.textContent).toBe("Ask the assistant");
    expect(pill.getAttribute("aria-label")).toBeNull();
    expect(pill.getAttribute("aria-haspopup")).toBe("dialog");
    await m.unmount();
  });
});

describe("who said what", () => {
  it("each message in the log names its speaker for a screen reader, visually hidden", async () => {
    const f = fakeClient((_r, n) => reply("Sites and small apps.", n));
    const m = await mount(<SiteAssistantPanel client={f.client} copy={{ you: "Visitor", assistant: "Helper" }} />);
    await type(m.container.querySelector("textarea"), "What do you build?");
    await click(button(m.container, "Send"));
    const you = m.container.querySelector(".aia-user [data-aia-speaker]")!;
    expect(you.textContent).toBe("Visitor: ");
    expect(you.classList.contains("aia-sr")).toBe(true);
    const helper = m.container.querySelector("[data-aia-message=assistant] [data-aia-speaker]")!;
    expect(helper.textContent).toBe("Helper: ");
    expect(helper.classList.contains("aia-sr")).toBe(true);
    expect(m.container.querySelector(".aia-user")?.textContent).toBe("Visitor: What do you build?");
    expect([...m.container.querySelectorAll("[data-aia-message=assistant] > p")].map((p) => p.textContent)).toEqual(["Sites and small apps."]);
    await m.unmount();
  });
});
