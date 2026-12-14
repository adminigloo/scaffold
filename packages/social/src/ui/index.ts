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
 */
export { PostsAdmin, type PostsAdminProps } from "./PostsAdmin.js";
export { PostQueue, type PostQueueProps } from "./PostQueue.js";
export { PostCard, attempt, lookOf, messageOf, type ActionResult, type QueueActions } from "./PostCard.js";
export { canShareFiles, fileExtension, imageFileName, imageFiles, mediaFile, saveFile, ShareImages, shareLabel, ShareVideoFile, type ShareImagesProps, type ShareVideoFileProps } from "./share.js";
// social 0.8: a person's own photo or video as a post's media.
export { completeMedia, OwnMedia, readMediaFile, type MediaUploader, type OwnMediaProps } from "./upload.js";
export type { UploadedMedia } from "../types.js";
export type { MediaShape } from "../media.js";
export { fullScreenSlides, MakeVideo, videoFileName, videoSize, type MakeVideoProps } from "./video.js";
export { ImageViewer, useImageViewer, viewOnPlainClick, type ViewerImage } from "./viewer.js";
export { LookControls } from "./LookControls.js";
export { ComposeForm, type ComposeInput } from "./ComposeForm.js";
export { CardFormats } from "./CardFormats.js";
export { createSocialClient, type SocialClient } from "./client.js";
export { SocialStyles, socialCss } from "./styles.js";
export type { QueuePostView } from "../view.js";
export type * from "../wire.js";
