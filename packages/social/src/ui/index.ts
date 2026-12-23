/**
 * @adminigloo/social/ui — the posts screens (social 0.1). A client entry
 * ("use client" is stamped on the bundle by tsup). React is its only peer;
 * the screens talk to the app only through the base URL each is given, or
 * through the actions the app passes.
 *
 *   <PostsAdmin baseUrl="/api/app/{company id}/posts" canManage />   the whole screen
 *   <PostQueue posts actions filter approveAllLabel />              the queue alone
 *   <ComposeForm onCompose />                                       a post from your own facts
 *   <CardFormats sets />                                            every card format
 *   <ImageViewer images start onClose />                            the pictures in a pop-up (0.5)
 *   <PostsAdmin … uploadMedia={yourUploader} />                     a person's own photo or video on a post (0.8)
 *   <PhonePreview platform rule author text images />               a draft in a phone, as its feed shows it (0.9)
 *   <CaptionChecklist checks={captionChecks(platform, input)} />    the soft checks beside the editor (0.9)
 *   <PostCalendar today view anchor data … />                       every post by its day, a week or a month (0.10)
 *   <PlatformFilter platforms shown onChange />                     "Show posts for", remembered per person (0.10)
 *   <InstagramGrid rows today />                                    the profile grid once the planned posts go up (0.10)
 */
export { PostsAdmin, type PostsAdminProps } from "./PostsAdmin.js";
export { PostQueue, type PostQueueProps } from "./PostQueue.js";
export { PostCard, attempt, lookOf, messageOf, statusCount, WORKFLOW_WORDS, type ActionResult, type QueueActions, type WorkflowWords } from "./PostCard.js";
export { canShareFiles, fileExtension, imageFileName, imageFiles, mediaFile, saveFile, ShareImages, shareLabel, ShareVideoFile, type ShareImagesProps, type ShareVideoFileProps } from "./share.js";
// social 0.8: a person's own photo or video as a post's media.
export { completeMedia, OwnMedia, readMediaFile, type MediaUploader, type OwnMediaProps } from "./upload.js";
export type { UploadedMedia } from "../types.js";
export type { MediaShape } from "../media.js";
export { fullScreenSlides, MakeVideo, videoFileName, videoSize, type MakeVideoProps } from "./video.js";
export { ImageViewer, useImageViewer, viewOnPlainClick, type ViewerImage } from "./viewer.js";
export { LookControls } from "./LookControls.js";
export { ComposeForm, type ComposeInput, type ComposeResult } from "./ComposeForm.js";
export { CardFormats } from "./CardFormats.js";
export { createSocialClient, type SocialClient } from "./client.js";
export { SocialStyles, socialCss } from "./styles.js";
// social 0.9: the post builder: a phone preview, the caption checklist, keeping a made video, and jumping to a new post.
export { handleOf, PhonePreview, previewLayout, type PhonePreviewProps } from "./preview.js";
export { CaptionChecklist } from "./checklist.js";
export { KeepMadeVideo, type KeepMadeVideoProps } from "./upload.js";
export { jumpToPost } from "./jump.js";
// social 0.10: planning posts by day, the platform filter, the Instagram grid.
export { PostCalendar, postsByDay, rangeTitle, type PostCalendarProps } from "./PostCalendar.js";
export { PlatformFilter } from "./PlatformFilter.js";
export { gridTiles, GRID_POSTS, InstagramGrid, type GridTile } from "./InstagramGrid.js";
export { MoveDay } from "./MoveDay.js";
// social 0.11: how a post did: the app's own numbers, the platform's typed in, and What worked.
export { numbersLine, PostNumbers, PostResultsBlock } from "./PostNumbers.js";
export { orderResults, WhatWorked } from "./WhatWorked.js";
export { latestReading, METRIC_FIELDS, METRIC_LABELS, METRIC_TIMES, readingDue, type MetricField, type MetricTime, type PostMetrics, type PostNumbers as PostNumbersReading, type PostResultMeasure, type PostResults } from "../results.js";
export { addDays, calendarRange, dayRefusal, PLAN_AHEAD_DAYS, PLAN_AHEAD_WORDS, plannable, type DayRule, type DayRulePost } from "../days.js";
export { shownPlatforms, socialPreferencesOf } from "../preferences.js";
export { captionChecks, foldCaption, type CaptionCheck, type CaptionInput, type CheckLevel, type Fold } from "../caption.js";
export { composeHint, hashtagHint, type Workflow } from "../hints.js";
export { resolvePlatformRules, type PlatformRuleOverrides, type PlatformRules } from "../platforms.js";
export type { QueuePostView } from "../view.js";
export type * from "../wire.js";
