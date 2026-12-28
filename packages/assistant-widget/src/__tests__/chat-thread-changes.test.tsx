// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { AssistantChat } from "../AssistantChat.js";
import { button, click, fakeTransport, mount, ok, settle, sse, type } from "./dom.js";

/**
 * THE THREE THINGS THE STAFF CHAT DOES DIFFERENTLY since it sits on
 * `useAssistantThread` (the changeset names them; chat.test.tsx is the
 * behavior that did not change and stays untouched):
 *
 *   1. a stream that closes with neither `done` nor `error` is a failure
 *      ("Couldn't reach the server"), not a silent end;
 *   2. a send that finishes after New conversation changes nothing in the new
 *      conversation;
 *   3. opening an earlier conversation from History while an answer streams
 *      stops that stream, instead of letting it append into the opened one.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const config = { baseUrl: "/api/app/co1/assistant", title: "Assistant" };

/** A stream of the given events that then stays open until `release`, and reports whether it was aborted. */
function heldStream(events: unknown[]) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const seen = { aborted: false };
  const chat = async (_message: string, _conversation: string | null, signal: AbortSignal) => {
    signal.addEventListener("abort", () => (seen.aborted = true));
    return sse([...events, { v: 1, type: "done", meta: { conversationId: "c1", messageId: "m1", status: "complete", steps: 1 } }], { hold: held });
  };
  return { chat, release: () => release(), seen };
}

describe("the staff chat on the thread hook", () => {
  it("a stream that closes with neither done nor error says the server couldn't be reached (before: a silent end)", async () => {
    const f = fakeTransport({
      chat: async () =>
        sse([
          { v: 1, type: "start", conversationId: "c1" },
          { v: 1, type: "text", delta: "Half an ans" },
        ]),
    });
    const m = await mount(<AssistantChat config={config} transport={f.transport} />);
    await type(m.container.querySelector("textarea"), "Hello?");
    await click(button(m.container, "Send"));
    expect(m.container.querySelector("[role=alert]")?.textContent).toMatch(/Couldn't reach the server/);
    expect(m.container.querySelector("[data-aia-message=assistant]")?.textContent).toContain("Half an ans");
    expect(m.container.querySelector("[data-aia-message=assistant]")?.textContent).toContain("This answer was cut short.");
    expect(button(m.container, "Send")).not.toBeNull();
    await m.unmount();
  });

  it("a send that finishes after New conversation appends nothing to the new conversation (before: it did)", async () => {
    const stream = heldStream([
      { v: 1, type: "start", conversationId: "c1" },
      { v: 1, type: "text", delta: "Hello" },
    ]);
    const f = fakeTransport({ chat: stream.chat });
    const m = await mount(<AssistantChat config={config} transport={f.transport} />);
    await type(m.container.querySelector("textarea"), "First?");
    await click(button(m.container, "Send"));
    expect(m.container.textContent).toContain("Hello");
    await click(button(m.container, "New conversation"));
    expect(stream.seen.aborted).toBe(true);
    stream.release();
    await settle();
    expect(m.container.querySelector("[data-aia-message=assistant]")).toBeNull();
    expect(m.container.querySelector(".aia-user")).toBeNull();
    expect(m.container.querySelector("[role=alert]")).toBeNull();
    // The next question starts a conversation of its own.
    await type(m.container.querySelector("textarea"), "Second?");
    await click(button(m.container, "Send"));
    expect(f.calls.chat.at(-1)).toEqual({ message: "Second?", conversationId: null });
    await m.unmount();
  });

  it("opening an earlier conversation from History while an answer streams stops the stream (before: it kept going and appended into the opened one)", async () => {
    const stream = heldStream([
      { v: 1, type: "start", conversationId: "c1" },
      { v: 1, type: "text", delta: "Still typing" },
    ]);
    const f = fakeTransport({
      chat: stream.chat,
      conversations: async () => ok([{ id: "c7", title: "Overdue invoices", lastMessageAt: "2026-10-15T15:00:00Z" }]),
      conversation: async () =>
        ok({
          id: "c7",
          title: "Overdue invoices",
          messages: [
            { id: "u1", role: "user", text: "Which are overdue?", status: "complete", actions: [], fromFaq: false },
            { id: "a1", role: "assistant", text: "Two.", status: "complete", actions: [], fromFaq: false },
          ],
        }),
    });
    const m = await mount(<AssistantChat config={config} transport={f.transport} />);
    await type(m.container.querySelector("textarea"), "Something new?");
    await click(button(m.container, "Send"));
    expect(m.container.textContent).toContain("Still typing");
    expect(button(m.container, "Your conversations")?.disabled).toBe(false);
    await click(button(m.container, "Your conversations"));
    await click([...m.container.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Overdue invoices")));
    expect(stream.seen.aborted).toBe(true);
    stream.release();
    await settle();
    const texts = [...m.container.querySelectorAll(".aia-msg")].map((el) => el.textContent);
    expect(texts).toEqual(["Which are overdue?", "Two."]);
    expect(m.container.textContent).not.toContain("Still typing");
    expect(button(m.container, "Stop")).toBeNull();
    await type(m.container.querySelector("textarea"), "Thanks");
    await click(button(m.container, "Send"));
    expect(f.calls.chat.at(-1)).toEqual({ message: "Thanks", conversationId: "c7" });
    await m.unmount();
  });
});
