import { describe, expect, it, vi } from "vitest";
import { createEmailSender, type EmailMessage, type OutboundEmail, type TransportResult } from "../send.js";

/**
 * The optional, additive suppression hook (0.8): `category: "bulk"` plus
 * `isSuppressed` on `createEmailSender`. Every assertion here is about the
 * NEW behavior staying out of the way of the OLD one — a message with no
 * `category`, or `category: "transactional"`, must send exactly as it did
 * before this existed, suppressed or not.
 */

const FROM = "Example App <hello@example.com>";

function recordingTransport() {
  const calls: OutboundEmail[] = [];
  return {
    calls,
    transport: async (outbound: OutboundEmail): Promise<TransportResult> => {
      calls.push(outbound);
      return { id: "msg_1" };
    },
  };
}

const bulkMessage: EmailMessage = {
  to: "visitor@example.com",
  subject: "Your checklist",
  html: "<p>Here it is.</p>",
  category: "bulk",
};

describe("createEmailSender — the isSuppressed hook", () => {
  it("skips a bulk message to a suppressed address, with no network call", async () => {
    const { transport, calls } = recordingTransport();
    const isSuppressed = vi.fn().mockResolvedValue(true);
    const sender = createEmailSender({ from: FROM, send: transport, isSuppressed });
    const outcome = await sender.send(bulkMessage);

    expect(outcome.status).toBe("skipped");
    expect(outcome.status === "skipped" && outcome.reason).toBe("suppressed");
    expect(calls).toHaveLength(0);
    expect(isSuppressed).toHaveBeenCalledWith("visitor@example.com");
  });

  it("sends a bulk message to an address isSuppressed says no to", async () => {
    const { transport, calls } = recordingTransport();
    const sender = createEmailSender({ from: FROM, send: transport, isSuppressed: () => false });
    const outcome = await sender.send(bulkMessage);

    expect(outcome.status).toBe("sent");
    expect(calls).toHaveLength(1);
  });

  it("never checks isSuppressed for a transactional message (no category, or category explicitly transactional)", async () => {
    const { transport, calls } = recordingTransport();
    const isSuppressed = vi.fn().mockResolvedValue(true);
    const sender = createEmailSender({ from: FROM, send: transport, isSuppressed });

    const noCategory = await sender.send({ to: "a@example.com", subject: "Receipt", text: "Thanks" });
    const explicit = await sender.send({ to: "b@example.com", subject: "Receipt", text: "Thanks", category: "transactional" });

    expect(noCategory.status).toBe("sent");
    expect(explicit.status).toBe("sent");
    expect(calls).toHaveLength(2);
    expect(isSuppressed).not.toHaveBeenCalled();
  });

  it("with no isSuppressed hook, a bulk message sends exactly as before (fully backward compatible)", async () => {
    const { transport, calls } = recordingTransport();
    const sender = createEmailSender({ from: FROM, send: transport });
    const outcome = await sender.send(bulkMessage);

    expect(outcome.status).toBe("sent");
    expect(calls).toHaveLength(1);
  });
});
