import { errorOf, type AssistantTransport } from "./client.js";
import type { ThreadOutcome, ThreadTransport } from "./thread.js";
import { ERROR_COPY, type ActionWire, type ChatMessage, type WidgetStreamEvent } from "./types.js";

/**
 * THE STAFF ASSISTANT'S STREAM as a thread transport: the versioned SSE
 * protocol of @adminigloo/assistant's handler (the server holds the
 * conversation; the browser sends one question and the conversation's id).
 *
 *   - Text streams live. When a step turns out to end in a tool call, its text
 *     was preamble ("Let me check…"), so it is cleared and the tool's label
 *     reported instead; the answer is whatever the last step said.
 *   - A stop keeps what was said, marked as stopped (the server keeps and
 *     meters it).
 *   - The changes the assistant offers to make (`action` events) ride on the
 *     answer as its `actions`, for the card the chat draws.
 *   - A refusal before the stream is the server's own sentence when it sent
 *     one, else the widget's copy for its code. An error mid-stream is the
 *     copy for its class, with the partial answer marked as cut short.
 */
export function sseThreadTransport(client: AssistantTransport): ThreadTransport<ChatMessage> {
  return {
    question: (text) => ({ role: "user", text }),
    async send({ question, conversationId, signal }, progress): Promise<ThreadOutcome<ChatMessage>> {
      let acc = "";
      let currentConversation = conversationId;
      const collected: ActionWire[] = [];
      try {
        const res = await client.chat(question, conversationId, signal);
        if (!res.ok || !res.body) {
          const { code, message } = await errorOf(res);
          return {
            kind: "failed",
            failure: { code, message: message || ERROR_COPY[code] || ERROR_COPY.internal!, status: res.status },
            // The conversation is gone: the next question starts a fresh one.
            ...(code === "not_found" && conversationId ? { conversationId: null } : {}),
          };
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let at: number;
          while ((at = buffer.indexOf("\n\n")) !== -1) {
            const raw = buffer.slice(0, at).trim();
            buffer = buffer.slice(at + 2);
            if (!raw.startsWith("data:")) continue;
            let event: WidgetStreamEvent;
            try {
              event = JSON.parse(raw.slice(5).trim()) as WidgetStreamEvent;
            } catch {
              continue;
            }
            if (event.v !== 1) continue;
            if (event.type === "start") {
              currentConversation = event.conversationId;
              progress.conversation(event.conversationId);
            } else if (event.type === "text") {
              acc += event.delta;
              progress.text(acc);
            } else if (event.type === "step") {
              acc = "";
              progress.text("");
              progress.activity(event.tools.map((t) => t.label));
            } else if (event.type === "action") {
              collected.push({ id: event.actionId, summary: event.summary, status: "pending", fields: event.fields ?? [] });
            } else if (event.type === "error") {
              return {
                kind: "failed",
                failure: { code: event.errorClass, message: ERROR_COPY[event.errorClass] ?? ERROR_COPY.internal! },
                ...(acc ? { partial: { role: "assistant", text: acc, status: "errored", actions: [...collected] } } : {}),
              };
            } else if (event.type === "done") {
              const fromFaq = event.meta.answeredFrom === "faq";
              return {
                kind: "reply",
                conversationId: event.meta.conversationId,
                message: {
                  id: event.meta.messageId,
                  role: "assistant",
                  text: acc,
                  status: event.meta.status === "truncated" ? "truncated" : "complete",
                  actions: [...collected],
                  fromFaq,
                },
              };
            }
          }
        }
        // The stream closed with no `done` and no `error`: the connection dropped.
        return {
          kind: "failed",
          failure: { code: "network", message: ERROR_COPY.network! },
          ...(acc ? { partial: { role: "assistant", text: acc, status: "errored", actions: [...collected] } } : {}),
        };
      } catch {
        if (signal.aborted) {
          return {
            kind: "stopped",
            partial: { role: "assistant", text: acc, status: "stopped", actions: [...collected] },
            ...(currentConversation ? { conversationId: currentConversation } : {}),
          };
        }
        return { kind: "failed", failure: { code: "network", message: ERROR_COPY.network! } };
      }
    },
  };
}
