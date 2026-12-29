import type { SiteAssistantCopy } from "__SCOPE__/assistant-widget/site";

/**
 * WHAT THE LAUNCHER SAYS, AND WHERE IT SHOWS: the words of the corner chat
 * (src/components/SiteAssistantLauncher.tsx) beside the assistant's config
 * files, so they're edited together and tested without a browser.
 *
 * WHAT A VISITOR IS TOLD, before they type: that it's an AI, that its answers
 * come from this site's pages and are checked against them, who answers it
 * (the model provider, which every question is sent to), that nothing typed
 * is kept, and not to share personal details. The same is on the privacy
 * page, when this project has one (src/legal.ts).
 */

/** Where the launcher never shows, the path or anything under it: the signed-in screens, the sign-in pages, checkout, and every page reached by someone's private link. */
export const NO_SITE_ASSISTANT_PATHS: readonly string[] = [
  "/app",
  "/dashboard",
  "/settings",
  "/onboarding",
  "/members",
  "/invite",
  "/setup",
  "/account",
  "/admin",
  "/sign-in",
  "/sign-up",
  "/sign-out",
  "/welcome",
  "/checkout",
  "/store/thanks",
  "/quote",
  "/visit",
  "/invoice",
  "/book/manage",
  "/unsubscribe",
  "/t",
];

/** True on a page where the launcher never shows. */
export function siteAssistantOff(path: string): boolean {
  return NO_SITE_ASSISTANT_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** The starter questions the launcher offers. Each hides once asked. */
export const SITE_ASSISTANT_STARTERS: readonly string[] = [
  "What does the studio do?",
  "How does a first call work?",
  "Do you build the garden too?",
];

/** The model provider every question is sent to, named where the visitor reads it (here and in src/legal.ts). */
export const SITE_ASSISTANT_PROVIDER = "Anthropic";

/** The launcher's words: the panel's defaults, with what this site's visitors are told first. */
export const SITE_ASSISTANT_COPY: Partial<SiteAssistantCopy> = {
  title: "Ask about the studio",
  intro:
    "An AI assistant that answers from this site's pages, and each answer is checked against them before it's shown. " +
    `Your questions are sent to ${SITE_ASSISTANT_PROVIDER}'s Claude to be answered; nothing you type is kept here. Please don't share personal details.`,
  callTimesTitle: "First-call times",
  callTimesNone: "Pick a time and confirm it on the booking page.",
  callTimesCta: "Pick a time",
};
