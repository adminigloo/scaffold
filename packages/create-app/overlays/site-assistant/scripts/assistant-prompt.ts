/**
 * Print the public site assistant's system prompt, exactly as the model is
 * sent it, and the notes one question gets beside it:
 *
 *   pnpm assistant:prompt
 *   pnpm assistant:prompt "Do you build the garden too?"
 *
 * NO MODEL IS CALLED, and nothing is read from the environment or the
 * database: the prompt is built from src/assistant/ alone. This is how to
 * read what the assistant is told, and the text a coding agent (Claude Code)
 * plays the assistant from when it tests the voice (docs/assistant-testing.md).
 */
import { createSiteKnowledge } from "__SCOPE__/site-assistant/knowledge";
import { PROFILE } from "../src/assistant/profile";

const knowledge = createSiteKnowledge(PROFILE);
const question = process.argv.slice(2).join(" ").trim();

process.stdout.write(`${knowledge.agentSystemPrompt()}\n`);
if (question) {
  process.stdout.write(`\n--- the question, as the model reads it ---\n${knowledge.withTurnNotes(question, [])}\n`);
}
