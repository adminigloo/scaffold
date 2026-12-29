"use client";

import { usePathname } from "next/navigation";
import { SiteAssistantLauncher as Launcher } from "__SCOPE__/assistant-widget/site";
import { SITE_ASSISTANT_COPY, SITE_ASSISTANT_STARTERS, siteAssistantOff } from "@/assistant/launcher";

/**
 * THE PUBLIC SITE ASSISTANT'S BUTTON AND CHAT (create-app 0.50): the corner
 * launcher from __SCOPE__/assistant-widget/site, speaking /api/assistant's
 * JSON wire. Drawn by src/components/SiteAssistantSlot.tsx, and only while
 * the assistant is on (src/server/site-assistant.ts, siteAssistantAvailable).
 * Its words, its starters and the pages it never shows on are in
 * src/assistant/launcher.ts.
 */
export interface SiteAssistantLauncherProps {
  /** The route's limits.answersPerChat and limits.maxMessageChars (src/server/site-assistant.ts). */
  readonly answersPerChat: number;
  readonly maxChars: number;
}

export function SiteAssistantLauncher({ answersPerChat, maxChars }: SiteAssistantLauncherProps) {
  const path = usePathname() ?? "/";
  if (siteAssistantOff(path)) return null;
  return (
    <Launcher
      endpoint="/api/assistant"
      label="Ask a question"
      starters={SITE_ASSISTANT_STARTERS}
      answersPerChat={answersPerChat}
      maxChars={maxChars}
      copy={SITE_ASSISTANT_COPY}
    />
  );
}
