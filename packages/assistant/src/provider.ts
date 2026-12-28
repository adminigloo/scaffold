/**
 * The provider seam lives in @adminigloo/provider since 0.12.0 (the public site
 * assistant speaks the same vocabulary). Everything this module exported is
 * re-exported here, so the rest of this package and every app on it import
 * exactly what they did before.
 */
export { replayMessages } from "@adminigloo/provider";
export type {
  ContentBlock,
  NeutralMessage,
  ProviderAdapter,
  ProviderErrorClass,
  ProviderEvent,
  ProviderRequest,
  StepUsage,
} from "@adminigloo/provider";
