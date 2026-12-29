/**
 * THE PUBLIC SITE ASSISTANT (create-app 0.50): what --site-assistant writes
 * beyond its overlay (overlays/site-assistant: the route, the glue, the demo
 * business's config files, the launcher, the tests, docs/assistant-testing.md).
 *
 *   src/components/SiteAssistantSlot.tsx   in EVERY project: the (site) layout
 *                                          renders it — the launcher while the
 *                                          assistant is on, nothing otherwise
 *
 * The (site) layout renders the slot unconditionally; which of the two it is
 * was decided here, so no emitted file asks which answers it was made with.
 */

import type { Answers } from "./answers.js";

/** src/components/SiteAssistantSlot.tsx, in EVERY project: the (site) layout renders it. */
export function renderSiteAssistantSlot(answers: Answers): string {
  if (!answers.includeSiteAssistant) {
    return `import type { ReactNode } from "react";

/**
 * The public site assistant (create-app 0.50), on every page of the (site)
 * layout. Nothing: this project was generated without --site-assistant.
 * GENERATED in two variants; \`create-app add site-assistant\` (with --ai)
 * writes the other.
 */
export function SiteAssistantSlot(): ReactNode {
  return null;
}
`;
  }
  return `import type { ReactNode } from "react";
import { SiteAssistantLauncher } from "@/components/SiteAssistantLauncher";
import { SITE_ASSISTANT_LIMITS, siteAssistantAvailable } from "@/server/site-assistant";

/**
 * The public site assistant (create-app 0.50), on every page of the (site)
 * layout: the corner launcher, drawn ONLY while the assistant is on — the
 * switch (SITE_ASSISTANT_PUBLIC exactly "on"), a model, a signing key and a
 * price (src/server/site-assistant.ts). As generated it is off, so nothing
 * is drawn. Never on the signed-in, sign-in, checkout or private-link pages
 * (src/assistant/launcher.ts). GENERATED in two variants; --no-site-assistant
 * writes the other.
 */
export function SiteAssistantSlot(): ReactNode {
  if (!siteAssistantAvailable()) return null;
  return <SiteAssistantLauncher answersPerChat={SITE_ASSISTANT_LIMITS.answersPerChat} maxChars={SITE_ASSISTANT_LIMITS.maxMessageChars} />;
}
`;
}
