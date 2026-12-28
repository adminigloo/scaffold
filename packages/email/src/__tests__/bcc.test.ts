import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmailSender, createResendTransport, EmailMessageInvalidError, type OutboundEmail, type TransportResult } from "../send.js";

/**
 * Blind copies (0.7): the business's own inbox on a booking confirmation, so
 * the owner sees exactly what the customer got.
 */

const FROM = "Alma <hello@alma.example.com>";

function recording() {
  const calls: OutboundEmail[] = [];
  return {
    calls,
    transport: async (outbound: OutboundEmail): Promise<TransportResult> => {
      calls.push(outbound);
      return { id: "msg_1" };
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("bcc", () => {
  it("reaches the transport, formatted, and the log lists it", async () => {
    const { calls, transport } = recording();
    const outcome = await createEmailSender({ from: FROM, send: transport }).send({
      to: "pat@example.com",
      subject: "Booked",
      text: "You're booked.",
      bcc: ["hello@alma.example.com"],
    });
    expect(outcome.status).toBe("sent");
    expect(calls[0]?.bcc).toEqual(["hello@alma.example.com"]);
    expect(calls[0]?.to).toBe("pat@example.com");
    expect(outcome.log.metadata).toEqual({ bcc: ["hello@alma.example.com"] });
  });

  it("sits beside the caller's metadata and the attachment list", async () => {
    const { transport } = recording();
    const outcome = await createEmailSender({ from: FROM, send: transport }).send({
      to: "pat@example.com",
      subject: "Booked",
      text: "You're booked.",
      metadata: { bookingId: "b1" },
      attachments: [{ filename: "invite.ics", content: "QUJD", contentType: "text/calendar" }],
      bcc: "hello@alma.example.com",
    });
    expect(outcome.log.metadata).toEqual({
      bookingId: "b1",
      attachments: [{ filename: "invite.ics", contentType: "text/calendar", bytes: 3 }],
      bcc: ["hello@alma.example.com"],
    });
  });

  it("takes one address as a string, drops the recipient and repeats", async () => {
    const { calls, transport } = recording();
    const sender = createEmailSender({ from: FROM, send: transport });
    await sender.send({ to: "pat@example.com", subject: "Hi", text: "Hi", bcc: "Owner <owner@alma.example.com>" });
    expect(calls[0]?.bcc).toEqual(["Owner <owner@alma.example.com>"]);
    await sender.send({ to: "pat@example.com", subject: "Hi", text: "Hi", bcc: ["PAT@example.com", "a@alma.example.com", "A@alma.example.com", " "] });
    expect(calls[1]?.bcc).toEqual(["a@alma.example.com"]);
    await sender.send({ to: "pat@example.com", subject: "Hi", text: "Hi", bcc: ["pat@example.com"] });
    expect(Object.keys(calls[2] ?? {})).not.toContain("bcc");
    await sender.send({ to: "pat@example.com", subject: "Hi", text: "Hi", bcc: null });
    expect(Object.keys(calls[3] ?? {})).not.toContain("bcc");
  });

  it("refuses an address it can't send to, a header injection, and more than five", async () => {
    const { calls, transport } = recording();
    const sender = createEmailSender({ from: FROM, send: transport });
    await expect(sender.send({ to: "pat@example.com", subject: "Hi", text: "Hi", bcc: ["not an address"] })).rejects.toBeInstanceOf(EmailMessageInvalidError);
    await expect(sender.send({ to: "pat@example.com", subject: "Hi", text: "Hi", bcc: ["a@b.com\r\nX-Evil: 1"] })).rejects.toBeInstanceOf(Error);
    const six = ["a", "b", "c", "d", "e", "f"].map((x) => `${x}@alma.example.com`);
    await expect(sender.send({ to: "pat@example.com", subject: "Hi", text: "Hi", bcc: six })).rejects.toMatchObject({ field: "bcc" });
    expect(calls).toHaveLength(0);
  });

  it("the Resend transport sends Resend's bcc list, and no key when there is none", async () => {
    const spy = vi.fn(async () => new Response(JSON.stringify({ id: "re_1" }), { status: 200 }));
    vi.stubGlobal("fetch", spy);
    await createResendTransport("re_test_000")({ from: FROM, to: "pat@example.com", replyTo: null, subject: "Hi", html: null, text: "Hi", bcc: ["hello@alma.example.com"] });
    await createResendTransport("re_test_000")({ from: FROM, to: "pat@example.com", replyTo: null, subject: "Hi", html: null, text: "Hi" });
    const bodies = spy.mock.calls.map((call) => JSON.parse(String((call as unknown as [string, RequestInit])[1].body)));
    expect(bodies[0].bcc).toEqual(["hello@alma.example.com"]);
    expect(bodies[0].to).toEqual(["pat@example.com"]);
    expect(Object.keys(bodies[1])).not.toContain("bcc");
  });
});
