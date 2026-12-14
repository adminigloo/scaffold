---
"@adminigloo/social": minor
---

social 0.8.0: your own photo or video as a post's media.

- `<PostsAdmin uploadMedia>` (a `MediaUploader`, `./ui`): each open platform with pictures offers "Use your own photo or video". The screen reads the file's size and a video's length in the browser, warns (never blocks) when its shape isn't the platform's, uploads it through the app's uploader with progress, and records it. Without `uploadMedia` nothing changes.
- `POST v1/admin/posts/{post}/media` (`{ media: UploadedMedia }`, social.manage), checked strictly (https address, whole-number size above 0, boolean `isVideo`, `alt` up to 500 characters, a video's `durationSeconds` above 0); refuses a post that's been posted, skipped or gone stale, and a platform with no pictures. The handler's new `allowMediaUrl(url, { tenantId })` limits it to the app's own storage.
- `POST v1/admin/posts/{post}/cards` puts the drawn cards back: an upload keeps the cards it took the place of (`DraftImage.drawn`), and a new look or a saved hook reaches them while they wait. A posting session gets the upload without them.
- Her video shows as a muted, looping, inline preview with Send video and Download video; her photo sits as the post's picture. Make a video isn't offered on either, and the platform notes say how to post her own file.
- `DraftImage` gains optional `source`, `isVideo`, `durationSeconds` and `drawn` (jsonb: no migration). `UploadedMedia`, `readUploadedMedia`, `mediaWarnings` and friends at the root; `QueueActions.setMedia` and `.restoreCards`, `<OwnMedia>`, `readMediaFile`, `<ShareVideoFile>` in `./ui`.
- Download from another site's address (a person's own file in the app's storage) reads the file first instead of leaving the page, and says so when its server won't allow it.
