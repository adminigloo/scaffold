import { createHash } from "node:crypto";
import type { HonestyContext, HonestyInput } from "../check.js";

/**
 * THE 0.3.0 CORPUS: every reply-like string of the package's own tests (frozen in fixtures/v030-corpus.json, so a
 * later edit to a test doesn't move it), each checked under five messages, after an earlier answer and cut off at
 * the ceiling, with what it covers, and each sent to the model as a question, alone and after an earlier answer. The
 * fixture holds what 0.3.0's own check and knowledge made of them, as hashes; published-figures-030.test.ts holds
 * this release, with no published figures and no turn notes, to them, case for case.
 */

export interface CorpusFixture {
  readonly about: string;
  readonly messages: readonly string[];
  readonly earlier: string;
  readonly replies: readonly string[];
  /** Per reply: everything the check made of it (results and coverage). */
  readonly check: readonly string[];
  /** Per reply: the requests the knowledge built with it as the visitor's message. */
  readonly requests: readonly string[];
  /** The system prompt, the rules text and the honesty context. */
  readonly prompt: string;
}

/** What the runner needs of a check, typed loosely so 0.3.0's and this release's both fit. */
export interface CorpusCheck {
  readonly checkAgentReply: (input: HonestyInput, ctx: HonestyContext) => unknown;
  readonly covers: (sentences: readonly string[], key: never) => boolean;
  readonly LINE_PRIORITY: readonly string[];
}
export interface CorpusKnowledge {
  readonly agentHonestyContext: () => HonestyContext;
  readonly agentSystemPrompt: () => string;
  readonly agentRules: () => string;
  readonly buildRequest: (messages: readonly { readonly role: "user" | "assistant"; readonly content: string }[], options: { readonly model: string }) => unknown;
}

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

export function corpusHashes(check: CorpusCheck, knowledge: CorpusKnowledge, replies: readonly string[], messages: readonly string[], earlier: string) {
  const ctx = knowledge.agentHonestyContext();
  const covers = check.covers as (sentences: readonly string[], key: string) => boolean;
  return {
    check: replies.map((reply) =>
      hash([
        ...messages.map((message) => check.checkAgentReply({ reply, message, visitorText: message }, ctx)),
        check.checkAgentReply({ reply, message: messages[0]!, visitorText: messages.join("\n"), previousReply: earlier, earlierReplies: [earlier] }, ctx),
        check.checkAgentReply({ reply, message: messages[1]!, visitorText: messages[1]!, truncated: true }, ctx),
        check.LINE_PRIORITY.map((key) => covers([reply], key)),
      ]),
    ),
    requests: replies.map((reply) =>
      hash([
        knowledge.buildRequest([{ role: "user", content: reply }], { model: "claude-sonnet-5" }),
        knowledge.buildRequest(
          [
            { role: "user", content: messages[0]! },
            { role: "assistant", content: earlier },
            { role: "user", content: reply },
          ],
          { model: "claude-sonnet-5" },
        ),
      ]),
    ),
    prompt: hash([knowledge.agentSystemPrompt(), knowledge.agentRules(), [...ctx.numbers].sort(), [...ctx.pages], [...ctx.sites], [...ctx.plainPaths], ctx.siteContacts]),
  };
}

/** The reply-like strings of a test file: quoted or backquoted (no `${}`), a dozen characters or more, with a space and a letter. */
export function literalsOf(source: string): string[] {
  const out: string[] = [];
  for (const match of source.matchAll(/"((?:[^"\\\n]|\\.)*)"|`([^`$\\]*)`/g)) {
    let text: string;
    try {
      text = match[1] !== undefined ? (JSON.parse(`"${match[1]}"`) as string) : match[2]!;
    } catch {
      continue;
    }
    if (text.length >= 12 && text.length <= 1200 && /\s/.test(text) && /[a-z]/i.test(text) && !/^(?:\.\.?\/|@adminigloo|node:)/.test(text)) out.push(text);
  }
  return out;
}
