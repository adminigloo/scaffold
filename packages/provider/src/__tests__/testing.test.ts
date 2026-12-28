import { describe, expect, it } from "vitest";
import type { ProviderEvent, ProviderRequest } from "../provider.js";
import { callsTool, fakeProvider, says, usage } from "../testing.js";

/**
 * The scripted model that every consumer's suite runs on. What a test relies
 * on: the scripts play in order, a call past the last script still answers,
 * what the model was SENT is kept (a copy, so the loop's later edits to its
 * transcript don't rewrite the record), and a stop ends the step unreported
 * the way a real adapter does.
 */

async function collect(stream: AsyncIterable<ProviderEvent>): Promise<ProviderEvent[]> {
  const out: ProviderEvent[] = [];
  for await (const event of stream) out.push(event);
  return out;
}

const request: ProviderRequest = {
  system: "You are the assistant.",
  messages: [{ role: "user", blocks: [{ kind: "text", text: "hi" }] }],
  tools: [],
  maxTokens: 400,
  thinking: "disabled",
};

describe("fakeProvider", () => {
  it("plays the scripts in order, then 'Okay.' for every call after the last", async () => {
    const model = fakeProvider([says("One."), callsTool("count", { open: true })]);
    expect(model.modelId).toBe("claude-haiku-4-5");
    expect(fakeProvider([], "claude-sonnet-5").modelId).toBe("claude-sonnet-5");

    expect(await collect(model.stream(request))).toEqual([
      { type: "text-delta", delta: "One." },
      { type: "step-end", stopReason: "end_turn", usage: usage() },
    ]);
    expect(await collect(model.stream(request))).toEqual([
      { type: "text-delta", delta: "Let me check." },
      { type: "tool-call", toolCallId: "call_count", name: "count", input: { open: true } },
      { type: "step-end", stopReason: "tool_use", usage: usage() },
    ]);
    expect(await collect(model.stream(request))).toEqual(says("Okay."));
    expect(model.calls()).toBe(3);
  });

  it("keeps a copy of every request, with the signal left out", async () => {
    const model = fakeProvider([says("Hi.")]);
    const controller = new AbortController();
    const sent: ProviderRequest = { ...request, messages: [...request.messages], signal: controller.signal };
    await collect(model.stream(sent));
    // The loop appends to its transcript between steps; the record must not follow.
    sent.messages.push({ role: "assistant", blocks: [{ kind: "text", text: "Hi." }] });

    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]).toEqual({ ...request, messages: request.messages });
    expect(model.requests[0]?.thinking).toBe("disabled");
    expect(model.requests[0]).not.toHaveProperty("signal");
  });

  it("ends an aborted call with an unreported step-end, like a real adapter on a stop", async () => {
    const controller = new AbortController();
    controller.abort();
    const model = fakeProvider([says("Never shown.")]);
    expect(await collect(model.stream({ ...request, signal: controller.signal }))).toEqual([
      { type: "step-end", stopReason: "aborted", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reported: false } },
    ]);
  });

  it("usage() is the reported default with overrides on top", () => {
    expect(usage()).toEqual({ inputTokens: 120, outputTokens: 30, cacheReadTokens: 0, cacheWriteTokens: 0, reported: true });
    expect(usage({ outputTokens: 7, estimated: true })).toMatchObject({ inputTokens: 120, outputTokens: 7, estimated: true });
  });
});
