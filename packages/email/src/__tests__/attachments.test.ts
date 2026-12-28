import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanFilename,
  createEmailSender,
  createResendTransport,
  EmailMessageInvalidError,
  type EmailMessage,
  type OutboundEmail,
  type TransportResult,
} from "../send.js";

/**
 * Attachments (0.6): what a booking needs to send its calendar invite with
 * the confirmation, instead of a raw .ics link the invitee has to find.
 */

const FROM = "Alma <hello@alma.example.com>";
const ICS = "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n";
const ICS_BASE64 = Buffer.from(ICS, "utf8").toString("base64");

const message: EmailMessage = {
  to: "pat@example.com",
  subject: "Booked: First call",
  text: "You're booked.",
  attachments: [{ filename: "invite.ics", content: ICS_BASE64, contentType: "text/calendar; method=REQUEST; charset=UTF-8" }],
};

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

describe("attachments reach the transport", () => {
  it("hands base64 content over as given, with its size", async () => {
    const { calls, transport } = recording();
    const outcome = await createEmailSender({ from: FROM, send: transport }).send(message);
    expect(outcome.status).toBe("sent");
    expect(calls[0]?.attachments).toEqual([
      { filename: "invite.ics", content: ICS_BASE64, contentType: "text/calendar; method=REQUEST; charset=UTF-8", bytes: ICS.length },
    ]);
  });

  it("turns raw bytes into base64", async () => {
    const { calls, transport } = recording();
    await createEmailSender({ from: FROM, send: transport }).send({
      ...message,
      attachments: [{ filename: "invite.ics", content: new TextEncoder().encode(ICS), contentType: "text/calendar" }],
    });
    expect(calls[0]?.attachments?.[0]?.content).toBe(ICS_BASE64);
    expect(calls[0]?.attachments?.[0]?.bytes).toBe(ICS.length);
  });

  it("defaults the content type, and a message without files reaches the transport as before", async () => {
    const { calls, transport } = recording();
    const sender = createEmailSender({ from: FROM, send: transport });
    await sender.send({ ...message, attachments: [{ filename: "a.bin", content: "AAEC" }] });
    expect(calls[0]?.attachments?.[0]?.contentType).toBe("application/octet-stream");
    await sender.send({ to: "pat@example.com", subject: "Hi", text: "Hi" });
    await sender.send({ to: "pat@example.com", subject: "Hi", text: "Hi", attachments: [] });
    expect(Object.keys(calls[1] ?? {})).not.toContain("attachments");
    expect(Object.keys(calls[2] ?? {})).not.toContain("attachments");
  });

  it("the Resend transport sends them in Resend's shape", async () => {
    const spy = vi.fn(async () => new Response(JSON.stringify({ id: "re_1" }), { status: 200 }));
    vi.stubGlobal("fetch", spy);
    await createResendTransport("re_test_000")({
      from: FROM,
      to: "pat@example.com",
      replyTo: null,
      subject: "Hi",
      html: null,
      text: "Hi",
      attachments: [{ filename: "invite.ics", content: ICS_BASE64, contentType: "text/calendar; method=REQUEST", bytes: ICS.length }],
    });
    const [, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).attachments).toEqual([
      { filename: "invite.ics", content: ICS_BASE64, content_type: "text/calendar; method=REQUEST" },
    ]);
  });

  it("the Resend transport sends no attachments key for a message with none", async () => {
    const spy = vi.fn(async () => new Response(JSON.stringify({ id: "re_1" }), { status: 200 }));
    vi.stubGlobal("fetch", spy);
    await createResendTransport("re_test_000")({ from: FROM, to: "pat@example.com", replyTo: null, subject: "Hi", html: null, text: "Hi" });
    const [, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(Object.keys(JSON.parse(String(init.body)))).not.toContain("attachments");
  });
});

describe("the log names each file, never its content", () => {
  it("records filename, type and size in metadata, beside the caller's own", async () => {
    const { transport } = recording();
    const outcome = await createEmailSender({ from: FROM, send: transport }).send({ ...message, metadata: { bookingId: "b1" } });
    expect(outcome.log.metadata).toEqual({
      bookingId: "b1",
      attachments: [{ filename: "invite.ics", contentType: "text/calendar; method=REQUEST; charset=UTF-8", bytes: ICS.length }],
    });
    expect(JSON.stringify(outcome.log)).not.toContain(ICS_BASE64);
  });

  it("records them on a skipped send too (no transport)", async () => {
    const outcome = await createEmailSender({ from: FROM }).send(message);
    expect(outcome.status).toBe("skipped");
    expect(outcome.log.metadata).toEqual({
      attachments: [{ filename: "invite.ics", contentType: "text/calendar; method=REQUEST; charset=UTF-8", bytes: ICS.length }],
    });
  });

  it("leaves metadata alone for a message with no files", async () => {
    const outcome = await createEmailSender({ from: FROM }).send({ to: "pat@example.com", subject: "Hi", text: "Hi" });
    expect(outcome.log.metadata).toBeNull();
  });
});

describe("filenames are cleaned, never refused", () => {
  it.each([
    ["invite.ics", "invite.ics"],
    ["../../etc/passwd", "passwd"],
    ["C:\\Users\\pat\\invite.ics", "invite.ics"],
    ['in"vi<te>|?*:.ics', "invite.ics"],
    ["line\r\nBcc: x@y.com.ics", "lineBcc x@y.com.ics"],
    ["  ..hidden. ", "hidden"],
    ["", "attachment"],
    ["///", "attachment"],
    ["Café menu 🍰.pdf", "Café menu 🍰.pdf"],
  ])("%j -> %j", (input, expected) => {
    expect(cleanFilename(input)).toBe(expected);
  });

  it("cuts a long name to 120 characters and keeps the extension", () => {
    const cleaned = cleanFilename(`${"a".repeat(300)}.ics`);
    expect(cleaned).toHaveLength(120);
    expect(cleaned.endsWith(".ics")).toBe(true);
  });

  it("sends the cleaned name", async () => {
    const { calls, transport } = recording();
    await createEmailSender({ from: FROM, send: transport }).send({ ...message, attachments: [{ filename: "../x/in\nvite.ics", content: ICS_BASE64 }] });
    expect(calls[0]?.attachments?.[0]?.filename).toBe("invite.ics");
  });
});

describe("a file that can't be sent is refused before anything is sent", () => {
  const refused = async (attachments: unknown) => {
    const { calls, transport } = recording();
    const error = await createEmailSender({ from: FROM, send: transport })
      .send({ ...message, attachments: attachments as EmailMessage["attachments"] })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EmailMessageInvalidError);
    expect((error as EmailMessageInvalidError).field).toBe("attachments");
    expect(calls).toHaveLength(0);
    return error as EmailMessageInvalidError;
  };

  it("more than 10 files", async () => {
    await refused(Array.from({ length: 11 }, (_, i) => ({ filename: `f${i}.txt`, content: "AAAA" })));
  });

  it("an empty file", async () => {
    await refused([{ filename: "a.txt", content: "" }]);
    await refused([{ filename: "a.txt", content: new Uint8Array(0) }]);
  });

  it("content that isn't base64", async () => {
    await refused([{ filename: "a.txt", content: "not base64!" }]);
    await refused([{ filename: "a.txt", content: "AAA" }]);
    await refused([{ filename: "a.txt", content: 42 }]);
  });

  it("one file over 10 MB, and files over 25 MB together", async () => {
    await refused([{ filename: "big.bin", content: new Uint8Array(10 * 1024 * 1024 + 1) }]);
    const nine = new Uint8Array(9 * 1024 * 1024);
    await refused([
      { filename: "a.bin", content: nine },
      { filename: "b.bin", content: nine },
      { filename: "c.bin", content: nine },
    ]);
  });

  it("a content type that isn't a MIME type, or carries a line break", async () => {
    await refused([{ filename: "a.ics", content: "AAAA", contentType: "calendar" }]);
    await refused([{ filename: "a.ics", content: "AAAA", contentType: "text/calendar\r\nBcc: x@y.com" }]);
  });

  it("not a list", async () => {
    await refused({ filename: "a.ics", content: "AAAA" });
  });

  it("accepts a quoted parameter and base64 with line breaks", async () => {
    const { calls, transport } = recording();
    await createEmailSender({ from: FROM, send: transport }).send({
      ...message,
      attachments: [{ filename: "a.ics", content: `${ICS_BASE64.slice(0, 20)}\r\n${ICS_BASE64.slice(20)}`, contentType: 'text/calendar; method="REQUEST"' }],
    });
    expect(calls[0]?.attachments?.[0]?.content).toBe(ICS_BASE64);
  });
});
