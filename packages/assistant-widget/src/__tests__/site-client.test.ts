import { describe, expect, it } from "vitest";
import { PUBLIC_ERROR_COPY, createSiteAssistantClient, retryable, toneOf } from "../site/client.js";
import type { SiteAssistantAnswerWire, SiteAssistantRequestWire } from "../site/wire.js";

/**
 * The JSON client against a fake fetch: what it posts, what it makes of a
 * good answer, and what each refusal becomes (code, sentence, retry-after).
 */

const answer: SiteAssistantAnswerWire = {
  chatId: "chat_1",
  reply: { text: "The booking page has the open times.", sig: "sig_1", links: [{ href: "/book", label: "Book a call", external: false }], card: null },
  answersLeft: 5,
};

function fetchReturning(body: unknown, response: ResponseInit = {}): { fetch: typeof fetch; calls: Array<{ url: string; init: RequestInit | undefined }> } {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fake: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    if (body === undefined) return new Response("not json", response);
    return new Response(JSON.stringify(body), { ...response, headers: { "content-type": "application/json", ...(response.headers as Record<string, string> | undefined) } });
  };
  return { fetch: fake, calls };
}

const request: SiteAssistantRequestWire = { messages: [{ role: "user", content: "When can we talk?" }] };

describe("the JSON client", () => {
  it("posts the chat as JSON, same-origin, and hands back the answer", async () => {
    const f = fetchReturning(answer);
    const client = createSiteAssistantClient({ endpoint: "/api/assistant", fetch: f.fetch });
    const res = await client.ask(request);
    expect(res).toEqual({ ok: true, data: answer });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe("/api/assistant");
    expect(f.calls[0]!.init?.method).toBe("POST");
    expect(f.calls[0]!.init?.credentials).toBe("same-origin");
    expect(JSON.parse(String(f.calls[0]!.init?.body))).toEqual(request);
  });

  it("sends the host's extra headers (a challenge token, say)", async () => {
    const f = fetchReturning(answer);
    const client = createSiteAssistantClient({ endpoint: "/api/assistant", fetch: f.fetch, headers: () => ({ "x-challenge": "tok" }) });
    await client.ask(request);
    expect((f.calls[0]!.init?.headers as Record<string, string>)["x-challenge"]).toBe("tok");
  });

  it.each([
    ["off", 503],
    ["forbidden", 403],
    ["challenge_failed", 403],
    ["bad_request", 400],
    ["input_too_large", 413],
    ["rate_limited", 429],
    ["chat_full", 429],
    ["allowance_unavailable", 503],
    ["allowance_used_up", 429],
    ["model_failed", 502],
  ] as const)("a %s refusal keeps its code and the server's sentence", async (code, status) => {
    const f = fetchReturning({ error: code, message: `The server's own words for ${code}.` }, { status });
    const res = await createSiteAssistantClient({ endpoint: "/x", fetch: f.fetch }).ask(request);
    expect(res).toEqual({ ok: false, code, message: `The server's own words for ${code}.`, status });
  });

  it("carries retryAfter from the body, else from the Retry-After header", async () => {
    const body = fetchReturning({ error: "rate_limited", message: "Wait.", retryAfter: 12 }, { status: 429 });
    expect(await createSiteAssistantClient({ endpoint: "/x", fetch: body.fetch }).ask(request)).toMatchObject({ ok: false, code: "rate_limited", retryAfter: 12 });
    const header = fetchReturning({ error: "rate_limited", message: "Wait." }, { status: 429, headers: { "retry-after": "7" } });
    expect(await createSiteAssistantClient({ endpoint: "/x", fetch: header.fetch }).ask(request)).toMatchObject({ ok: false, retryAfter: 7 });
  });

  it("uses its own visitor's sentence when the server sent none, and reads the status when the body isn't JSON", async () => {
    const empty = fetchReturning({ error: "forbidden", message: "" }, { status: 403 });
    const res = await createSiteAssistantClient({ endpoint: "/x", fetch: empty.fetch }).ask(request);
    expect(res).toEqual({ ok: false, code: "forbidden", message: PUBLIC_ERROR_COPY.forbidden, status: 403 });
    expect(PUBLIC_ERROR_COPY.forbidden).not.toMatch(/permission/i);
    const html = fetchReturning(undefined, { status: 429, headers: { "retry-after": "30" } });
    expect(await createSiteAssistantClient({ endpoint: "/x", fetch: html.fetch }).ask(request)).toEqual({
      ok: false,
      code: "rate_limited",
      message: PUBLIC_ERROR_COPY.rate_limited,
      status: 429,
      retryAfter: 30,
    });
    const big = fetchReturning(undefined, { status: 413 });
    expect(await createSiteAssistantClient({ endpoint: "/x", fetch: big.fetch }).ask(request)).toMatchObject({ ok: false, code: "input_too_large" });
  });

  it("calls a failed connection `network`, a malformed answer `internal`, and lets an abort through", async () => {
    const down = createSiteAssistantClient({ endpoint: "/x", fetch: async () => Promise.reject(new TypeError("Failed to fetch")) });
    expect(await down.ask(request)).toEqual({ ok: false, code: "network", message: PUBLIC_ERROR_COPY.network, status: 0 });
    const odd = fetchReturning({ chatId: "c", reply: { text: 1 } });
    expect(await createSiteAssistantClient({ endpoint: "/x", fetch: odd.fetch }).ask(request)).toMatchObject({ ok: false, code: "internal" });
    const controller = new AbortController();
    const slow = createSiteAssistantClient({
      endpoint: "/x",
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    });
    const pending = slow.ask(request, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
  });

  it("treats a 503 with no code as trouble to retry, not the switch being off", async () => {
    const bare = fetchReturning(undefined, { status: 503 });
    const res = await createSiteAssistantClient({ endpoint: "/x", fetch: bare.fetch }).ask(request);
    expect(res).toEqual({ ok: false, code: "internal", message: PUBLIC_ERROR_COPY.internal, status: 503 });
    expect(retryable(res.ok ? "" : res.code)).toBe(true);
    const withWait = fetchReturning(undefined, { status: 503, headers: { "retry-after": "20" } });
    expect(await createSiteAssistantClient({ endpoint: "/x", fetch: withWait.fetch }).ask(request)).toMatchObject({ ok: false, code: "internal", retryAfter: 20 });
    // The server's own "off" still reads as off.
    const off = fetchReturning({ error: "off", message: "Switched off." }, { status: 503 });
    expect(await createSiteAssistantClient({ endpoint: "/x", fetch: off.fetch }).ask(request)).toMatchObject({ ok: false, code: "off" });
  });

  it("lets an abort through while the body is still being read, so the watchdog's own words are shown", async () => {
    const controller = new AbortController();
    // Headers arrived; the body is still coming. Like fetch, reading it fails the moment the signal is aborted.
    const slowBody: typeof fetch = (_url, init) =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: () =>
          new Promise((_resolve, reject) => {
            const abort = () => reject(new DOMException("aborted", "AbortError"));
            if (init?.signal?.aborted) abort();
            else init?.signal?.addEventListener("abort", abort);
          }),
      } as unknown as Response);
    const client = createSiteAssistantClient({ endpoint: "/x", fetch: slowBody });
    const pending = client.ask(request, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
  });

  it("gives each code a tone, and says which are worth a Retry", () => {
    expect(toneOf("rate_limited")).toBe("busy");
    expect(toneOf("allowance_used_up")).toBe("resting");
    expect(toneOf("allowance_unavailable")).toBe("resting");
    expect(toneOf("input_too_large")).toBe("too-long");
    expect(toneOf("off")).toBe("off");
    expect(toneOf("model_failed")).toBe("trouble");
    expect(toneOf("no_response")).toBe("trouble");
    expect(retryable("model_failed")).toBe(true);
    expect(retryable("rate_limited")).toBe(true);
    expect(retryable("no_response")).toBe(true);
    expect(retryable("off")).toBe(false);
    expect(retryable("allowance_used_up")).toBe(false);
    expect(retryable("input_too_large")).toBe(false);
  });
});
