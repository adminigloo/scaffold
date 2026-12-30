/**
 * `@adminigloo/assistant-widget/site`: the public chat for @adminigloo/site-assistant.
 * The panel and the launcher with their default look; underneath, the headless
 * core a site with its own look renders itself: `useSiteAssistant` (the public
 * thread), `jsonThreadTransport` and `createSiteAssistantClient` (the wire), and
 * `useAssistantThread` (the thread any transport can drive).
 */
export {
  CallTimesCard,
  SiteAssistantPanel,
  formatCallTime,
  revealInLog,
  runtimeLocale,
  type BookableCallTimesCard,
  type SiteAssistantBooked,
  type SiteAssistantCardContext,
  type SiteAssistantPanelProps,
} from "./SiteAssistantPanel.js";
export { SiteAssistantLauncher, type SiteAssistantLauncherProps } from "./SiteAssistantLauncher.js";
export {
  PUBLIC_ERROR_COPY,
  createSiteAssistantClient,
  retryable,
  toneOf,
  type SiteAssistantClient,
  type SiteAssistantClientOptions,
  type SiteAssistantFailureCode,
  type SiteAssistantResult,
  type SiteAssistantTone,
} from "./client.js";
export { jsonThreadTransport, useSiteAssistant, type SiteAssistant, type UseSiteAssistantOptions } from "./transport.js";
export { DEFAULT_SITE_COPY, describeWait, siteCopy, type SiteAssistantCopy } from "./copy.js";
export { useVisualViewport } from "./viewport.js";
export {
  useAssistantThread,
  type AssistantThread,
  type ThreadFailure,
  type ThreadOutcome,
  type ThreadProgress,
  type ThreadSend,
  type ThreadTransport,
  type ThreadTurn,
  type UseAssistantThreadOptions,
} from "../thread.js";
export { resolveHostTheme, type ThemeChoice } from "../theme.js";
export { ASSISTANT_WIDGET_CSS } from "../styles.js";
export type {
  CallTimesCardWire,
  SiteAssistantAnswerWire,
  SiteAssistantCardWire,
  SiteAssistantDiagnosticsWire,
  SiteAssistantErrorCode,
  SiteAssistantErrorWire,
  SiteAssistantLinkWire,
  SiteAssistantMessageWire,
  SiteAssistantRequestWire,
  SiteAssistantTurn,
} from "./wire.js";
