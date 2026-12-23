/**
 * @adminigloo/social — social posts for each company (social 0.2).
 *
 * The app BUILDS posts into a queue, a person APPROVES them, and a person
 * (or an agent in their browser) POSTS them by hand. Code writes every fact;
 * the AI (the app's own metered call, the cheapest model) writes only the
 * words around them, every number checked against the facts. Nothing in
 * this package posts anything or calls any platform.
 *
 * The root is pure (no database, no React, safe in a browser): each
 * platform's format, the number guard, the writer, the generic honesty
 * list, the generic sources, the view, the route table and the permission
 * keys. The table is "@adminigloo/social/schema", the queue and the handler
 * "@adminigloo/social/server", the screens "@adminigloo/social/ui", the
 * cards "@adminigloo/social/cards" (their fonts "@adminigloo/social/fonts"),
 * and the metered Claude call "@adminigloo/social/anthropic".
 */
export * from "./types.js";
export {
  ASIDE_MAX,
  ASPECT_SIZE,
  composeUrl,
  cutToFit,
  fits,
  FOLD_AT,
  HOOK_MAX,
  measure,
  mergePlatformRuleOverrides,
  PLATFORMS,
  redditParts,
  resolvePlatformRules,
  SHORT_ASIDE_MAX,
  textLength,
  X_LINK_LENGTH,
  type ImageAspect,
  type Measure,
  type PlatformRule,
  type PlatformRuleOverride,
  type PlatformRuleOverrides,
  type PlatformRules,
} from "./platforms.js";
export { allowedNumbers, inventedNumbers, numbersIn } from "./guard.js";
export {
  aiWritesOf,
  ASIDE_CANDIDATES,
  asideTokens,
  candidatesRequest,
  composeText,
  firstCommentFor,
  fixedAside,
  HOOK_ONLY_TOKENS,
  linkLine,
  pickAsides,
  writePost,
  type AiWrites,
  type AsideCandidate,
  type AsidePick,
  type Around,
  type Complete,
  type CompleteRequest,
  type HonestyCheck,
  type WriterOptions,
  type WrittenPost,
} from "./writer.js";
// social 0.2, from Almanac: tagged links, the AI-smell check, posts that go stale, the queue in sections, one view a post.
export { linkTagsOf, postLinkTags, SOCIAL_MEDIUM, taggedLink, type LinkTags } from "./links.js";
export {
  APPROVED_NAMES,
  CAPPED,
  CAPS_WORD,
  CONTRACTION,
  inventedNames,
  LIVE_ONLY,
  REJECT,
  REJECT_WHY,
  smell,
  smells,
  STAGE_DIRECTION,
  VOCATIVES,
  type RejectName,
  type SmellOptions,
  type SpeakerStyle,
} from "./smell.js";
export { asOf, effectiveStatus, isOpen, OPEN_STATUSES, type Aging } from "./expiry.js";
export { queueSectionsOf, type QueueSections, type SectionOptions } from "./sections.js";
export { combineHonesty, genericHonesty, GENERIC_HONESTY_RULES, honestyFrom, type HonestyRule } from "./honesty.js";
export { firstSentence, hookOf, LAUNCH_FACTS_MAX, launchSource, MAX_HASHTAGS, parseHashtags, releaseSource, type ReleaseFacts, type SourceTarget } from "./sources.js";
export { dayText, groupPosts, postAnchor, postView, type ImageSet, type PostGroupView, type QueuePostView } from "./view.js";
// social 0.5: a card's parts, for a video that moves them.
export { cardLayerUrl, isCardLayer, splitCardLayer, type CardEntrance, type CardLayer, type CardMotion, type CardMotionPiece, type CardWordsEntrance } from "./card-parts.js";
// social 0.7: a look as two choices, a background and a switch over it.
export { firstLook, lookKey, lookKeys, lookParts } from "./look-choices.js";
// social 0.8: a person's own photo or video as a post's media (UploadedMedia is in ./types).
export {
  aspectName,
  drawnCardsOf,
  imagesToPost,
  isHttpsAddress,
  MEDIA_ALT_MAX,
  mediaWarnings,
  readUploadedMedia,
  uploadOf,
  withDrawnCards,
  withUpload,
  type MediaCheck,
  type MediaShape,
} from "./media.js";
// social 0.9: the post builder's caption checklist and fold, and the screen's words that depend on the app.
export {
  callToActionIn,
  captionChecks,
  CTA_PHRASES,
  CTA_VERBS,
  foldCaption,
  hashtagsIn,
  linksIn,
  moveLinksToComment,
  openingLine,
  type CaptionCheck,
  type CaptionCheckId,
  type CaptionInput,
  type CheckLevel,
  type Fold,
} from "./caption.js";
export { composeHint, hashtagHint, listOf, type Workflow } from "./hints.js";
// social 0.10: planning posts by day, and a person's own choices for the screen.
export { addDays, addMonths, CALENDAR_MAX_DAYS, calendarRange, daysBetween, daysFrom, isDay, monthStart, PLAN_AHEAD_DAYS, plannable, weekdayOf, weekStart } from "./days.js";
// social 0.13: the app's own rule for a post's day (a seasonal post kept to its season), and image addresses kept as paths.
export { dayRefusal, PLAN_AHEAD_WORDS, type DayRule, type DayRulePost } from "./days.js";
export { absoluteImageUrl } from "./media.js";
export { shownPlatforms, socialPreferencesOf } from "./preferences.js";
// social 0.12: what's due for one person, for a reminder the app sends.
export { ASK_UNTIL_DAYS, postingReminder, type PostingReminder, type PostingReminderOptions, type ReminderNumbers, type ReminderPost, type ReminderRow } from "./reminders.js";
// social 0.11: how a post did.
export { latestReading, METRIC_FIELDS, METRIC_LABELS, METRIC_TIMES, postMetricsOf, readingDue, readPostNumbers, type MetricField, type MetricTime, type PostMetrics, type PostNumbers, type PostResultMeasure, type PostResults } from "./results.js";
export { SOCIAL_ADMIN_ROUTES, SOCIAL_ADMIN_ROUTE_PERMISSIONS, type SocialAdminRouteKind, type SocialRoute } from "./routes.js";
export { SOCIAL_PERMISSION_KEYS, socialPermissions, type SocialPermission, type SocialPermissionDefinition } from "./permissions.js";
export type * from "./wire.js";
