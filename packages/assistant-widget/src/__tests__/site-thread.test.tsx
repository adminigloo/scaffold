// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { SiteAssistantClient, SiteAssistantResult } from "../site/client.js";
import { useSiteAssistant, type SiteAssistant } from "../site/transport.js";
import type { SiteAssistantAnswerWire, SiteAssistantRequestWire } from "../site/wire.js";
import { mount, settle } from "./dom.js";

/**
 * The public thread, headless: what goes over the wire each turn (the whole
 * signed chat), what a refusal does to the thread (the question comes back
 * out), Retry, the retry-after count, the watchdog, and the end of the chat.
 */

afterEach(() => {
  document.body.innerHTML = "";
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

/** The hook, mounted; `current` is its latest return. */
async function hook(client: SiteAssistantClient, options: { watchdogMs?: number } = {}) {
  const box: { current: SiteAssistant | null } = { current: null };
  function Probe() {
    box.current = useSiteAssistant({ client, ...options });
    return null;
  }
  const m = await mount(<Probe />);
  return {
    get t() {
      return box.current!;
    },
    unmount: m.unmount,
  };
}

const run = async (work: () => Promise<unknown>) => {
  await act(async () => {
    await work();
  });
  await settle();
};

describe("the public thread", () => {
  it("sends the whole chat each turn, each answer with its signature, and the chat's id from the first answer on", async () => {
    const f = fakeClient((_req, n) => reply(`Answer ${n}`, n));
    const h = await hook(f.client);
    await run(() => h.t.send("First?"));
    expect(f.requests[0]).toEqual({ messages: [{ role: "user", content: "First?" }] });
    expect(h.t.messages.map((m) => m.text)).toEqual(["First?", "Answer 1"]);
    expect(h.t.conversationId).toBe("chat_1");
    expect(h.t.answersLeft).toBe(5);
    await run(() => h.t.send("Second?"));
    expect(f.requests[1]).toEqual({
      chatId: "chat_1",
      messages: [
        { role: "user", content: "First?" },
        { role: "assistant", content: "Answer 1", sig: "sig_1" },
        { role: "user", content: "Second?" },
      ],
    });
    expect(h.t.messages).toHaveLength(4);
    await h.unmount();
  });

  it("takes a refused question back out of the thread, keeps it for Retry, and Retry sends it again", async () => {
    let fail = true;
    const f = fakeClient((_req, n) => (fail ? { ok: false, code: "model_failed", message: "Couldn't answer.", status: 502 } : reply("Now it worked.", n)));
    const h = await hook(f.client);
    await run(() => h.t.send("Hard one?"));
    expect(h.t.messages).toEqual([]);
    expect(h.t.error).toEqual({ code: "model_failed", message: "Couldn't answer.", status: 502 });
    expect(h.t.tone).toBe("trouble");
    expect(h.t.retryable).toBe(true);
    expect(h.t.lastQuestion).toBe("Hard one?");
    expect(h.t.canRetry).toBe(true);
    fail = false;
    await run(() => h.t.retry());
    expect(f.requests[1]).toEqual({ messages: [{ role: "user", content: "Hard one?" }] });
    expect(h.t.error).toBeNull();
    expect(h.t.messages.map((m) => m.text)).toEqual(["Hard one?", "Now it worked."]);
    await h.unmount();
  });

  it("counts a retry-after down to zero, and only then may Retry", async () => {
    const f = fakeClient(() => ({ ok: false, code: "rate_limited", message: "Wait a moment.", status: 429, retryAfter: 1 }));
    const h = await hook(f.client);
    await run(() => h.t.send("Again?"));
    expect(h.t.tone).toBe("busy");
    expect(h.t.retryIn).toBe(1);
    expect(h.t.canRetry).toBe(false);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });
    await settle();
    expect(h.t.retryIn).toBe(0);
    expect(h.t.canRetry).toBe(true);
    await h.unmount();
  });

  it("stops a send that never answers, after the watchdog's time, as no_response with Retry", async () => {
    const f = fakeClient(
      (_req, _n, signal) =>
        new Promise<SiteAssistantResult>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const h = await hook(f.client, { watchdogMs: 60 });
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = h.t.send("Anyone there?");
    });
    expect(h.t.busy).toBe(true);
    expect(h.t.messages.map((m) => m.text)).toEqual(["Anyone there?"]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    await settle();
    await pending;
    expect(h.t.busy).toBe(false);
    expect(h.t.error?.code).toBe("no_response");
    expect(h.t.error?.message).toBe("No response yet. Try again.");
    expect(h.t.messages).toEqual([]);
    expect(h.t.canRetry).toBe(true);
    await h.unmount();
  });

  it("ends the chat at zero answers left, or when the server says it's full; the follow-ups come from the server and stop at the end", async () => {
    const f = fakeClient((_req, n) => (n === 1 ? reply("One left.", n, { followUps: ["And then?", "How much?"] }, 1) : reply("Last.", n, { followUps: ["More?"] }, 0)));
    const h = await hook(f.client);
    await run(() => h.t.send("Q1"));
    expect(h.t.answersLeft).toBe(1);
    expect(h.t.ended).toBe(false);
    expect(h.t.followUps).toEqual(["And then?", "How much?"]);
    await run(() => h.t.send("Q2"));
    expect(h.t.answersLeft).toBe(0);
    expect(h.t.ended).toBe(true);
    expect(h.t.followUps).toEqual([]);
    expect(h.t.transcript()).toBe("You: Q1\n\nAssistant: One left.\n\nYou: Q2\n\nAssistant: Last.");
    await run(async () => h.t.reset());
    expect(h.t.ended).toBe(false);
    expect(h.t.messages).toEqual([]);
    expect(h.t.conversationId).toBeNull();

    const full = fakeClient(() => ({ ok: false, code: "chat_full", message: "This chat is full.", status: 429 }));
    const g = await hook(full.client);
    await run(() => g.t.send("Q"));
    expect(g.t.ended).toBe(true);
    expect(g.t.retryable).toBe(false);
    await h.unmount();
    await g.unmount();
  });
});
