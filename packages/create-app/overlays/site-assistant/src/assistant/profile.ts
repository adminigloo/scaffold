import type { SiteProfile } from "__SCOPE__/site-assistant";
import { CAPABILITIES } from "./capabilities";
import { CONTACT_NOTE, FACTS, KNOWLEDGE, LAYOUT_LINES } from "./facts";
import { CHECK, LINES } from "./lines";
import { PERSONA, RULES, WORDS } from "./persona";

/**
 * THE PUBLIC ASSISTANT'S PROFILE: its four config files in the one shape the
 * route, the check and the tests read. Nothing in it reads the environment
 * or the database, so the prompt and every line can be tested with nothing
 * configured, and a test can build the same profile against a frozen copy of
 * the pages.
 *
 *   persona.ts       who it is, how it answers, the business's words
 *   facts.ts         the pages it reads, the facts it kept guessing, what
 *                    the business doesn't do (yet), the contacts it never says
 *   capabilities.ts  what it can do and never does
 *   lines.ts         the business's own rules and the lines the check may add
 *
 * As generated, all four describe a MADE-UP demo business (facts.ts says
 * which, and how to make it yours).
 */
export const PROFILE: SiteProfile<null> = {
  words: WORDS,
  prompt: { persona: PERSONA, rules: RULES, facts: FACTS, layoutLines: LAYOUT_LINES, contactNote: CONTACT_NOTE },
  knowledge: KNOWLEDGE,
  capabilities: CAPABILITIES,
  check: CHECK,
  lines: LINES,
};
