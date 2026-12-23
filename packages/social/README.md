# @adminigloo/social

Social posts for each company, written by the app and posted by a person.

A business types what's true ("We're open on Saturdays now, 9 to 1") or the
app works out a fact it already knows (a release, a number). The package turns
it into **one draft per platform, each in that platform's own format**, with
its images, and puts the drafts in a queue. A person edits them (with a phone
preview and a caption checklist beside each, 0.9) and marks them ready, then
**posts them by hand** (or an agent in their browser does, from the
posting-session list) and marks each one posted with its link.

- **Code writes every fact.** The AI writes only the words around them: the
  line on the image and a short sign-off in the business's voice ("aside"
  mode), or each platform's words ("words" mode). Every number the AI writes
  must already be in the facts (the number guard: `70%`, `$45` and `17 of 24`
  are fine; `$15` worked out from them is refused). Links, hashtags and
  @-mentions are code's, never the AI's.
- **Honest by default.** The AI is told never to promise, predict or claim more
  than the facts say, and code checks every word it writes against a generic
  list (guarantees, hype, pressure to buy, miracle claims) plus the app's own
  rules. Any part that fails goes out in the business's own words, with the
  reason on the draft's card.
- **Cheap and metered.** One call per post, Claude Haiku 4.5 by default, about
  a third of a cent at worst, held against the company's AI allowance before
  it's asked and settled at what the provider reported.
- **Each platform's format** (the founder's list, Oct 2026; hashtags and Bluesky's link card, Nov 2026):

  | Platform | Text | Link | Hashtags | Image |
  | --- | --- | --- | --- | --- |
  | X | punchy, 280 (links count 23) | in the first comment | 2 | 1:1 quote card |
  | LinkedIn | the hook first, short paragraphs | in the first comment | 5 | 4:5 quote card |
  | Bluesky | a few short lines, 300 | a link card (not in the 300) | 3 | 1:1 quote card |
  | Threads | a few short lines | in the text | 1 | 1:1 quote card |
  | Facebook | the hook first, a few lines | in the text | 2 | 4:5 carousel |
  | Instagram | the hook first, a caption | "Link in bio." | 5 | 4:5 carousel |
  | TikTok | a short caption (hook, sign-off, hashtags) | "Link in bio." | 5 | 9:16 carousel, inside TikTok's safe zone |
  | Telegram, Discord | a few short lines | in the text | none | 1:1 quote card |
  | Reddit | a plain title line, then the body | in the text | none | none |

  The hashtags are the post's own, the first few in order. Where a text runs
  long they go one at a time, after the sign-off and before any fact.

- **Per company.** Every draft belongs to one company (`tenant_id`), and every
  read and write is inside it: one company never sees, approves or forgets
  another's posts, even under the same key. `"*"` is the site's own posts.

## New in 0.13: the app's own rule for a post's day, and cards kept as paths

- **A day rule** (`DayRule`): `(post, day) => null | "why not"`, the app's own
  rule for the days a post can move to, beside today-to-a-year-ahead. A
  seasonal post kept to its season, say ("… is for Christmas, which ends Fri
  Dec 25. Pick a day by then."). Give the same pure function to the handler
  (`createSocialAdminHandlers({ dayRule })`: the move route answers 400 with
  its sentence) and to the screen (`<PostsAdmin dayRule>`): Change day leaves
  a refused day's button off with the sentence under it, and a calendar drop
  there moves nothing and says why ("Not moved: …", shown, not only read out).
  `dayRefusal(post, day, today, rule)` is the check both use.
- **Cards kept as paths.** `cardImage(spec, { base: "/api/social/card", … })`
  stores `/api/social/card?…`, so a draft names no server and shows on
  whichever of the app's servers serves the screen (a draft written on a
  laptop pointed at the shared database used to point at localhost for good).
  The posting session's list hands them out absolute (`absoluteImageUrl`).
  Every server that shows the drafts signs with the same key. Drafts written
  before keep their absolute addresses, and an absolute `base` still works.
- **A month on a phone**: below 480 px each date is at least 40 px wide (44 px
  on an iPhone 14; 37 px before).

## New in 0.12: a reminder when there's something to do

`postingReminder(rows, { today, now, hidden, life })` works out what one
person has to do today — posts planned for today with a platform still to
do, earlier ones still waiting, and posted platforms whose 24-hour or 7-day
numbers are due (asked for until day 3 and day 10, `ASK_UNTIL_DAYS`) — with
their hidden platforms left out, or `null` when nothing is due. The package
sends nothing: the app's own job emails (or pushes) it. `<PostsAdmin
reminders={{ defaultOn, when }}>` gives each person a checkbox for it, saved
with their choices (`SocialPreferences.reminders`), where choices are kept to
the account.

## New in 0.11: how each post did

Each post that went out now shows how it did, from two places kept apart:

- **The site's own numbers.** `createSocialAdminHandlers({ results })` is asked
  for the keys of posts with something posted, and answers what the app
  measured from each one's tagged link (`utm_content` is the post's key):
  visits, and what those visitors did, as `PostResults` (`measures`, each a
  label and a value, and a `note` on how they're counted). Shown on the card as
  "From this post, on the site" (`QueueWire.results`, `<PostResultsBlock>`).
- **The platform's own numbers**, typed in. Each posted platform's panel has
  boxes for reach, likes, comments, shares and saves "At 24 hours" and "At 7
  days" (`<PostNumbers>`, `POST v1/admin/posts/{post}/metrics` with `{ at,
  …numbers }`, stored on the row's new `metrics` column, `store.setMetrics`).
  The boxes open by themselves when a reading is due ("It's been a day: add
  what Instagram shows for it now", `readingDue`). No platform API is read.
- **What worked** (`<WhatWorked>`, `GET v1/admin/results?days=90`,
  `ResultsWire`): the posts that went out lately, ordered by visits, reach or
  date, each with the site's numbers and every platform's latest reading.

A table made before 0.11 gets the column from `sql/social-0.11.0.sql`
(`pnpm db:generate` in a create-app project).

## New in 0.10: plan posts by day, and see only your platforms

The posts screen now plans ahead. Everything new is optional: an app that
changes nothing gets the calendar, the Upcoming section and Change day, and the
platform filter keeps its checkmarks in the browser.

- **A day for every post.** "Post it on" on the write-a-post form (today up to
  a year ahead: `PLAN_AHEAD_DAYS`, `plannable`); `POST v1/admin/compose` takes
  an optional `day`, and `ComposeRequest.day` is the day picked. A post planned
  for a later day sits under **Upcoming** (`QueueWire.sections.upcoming`,
  soonest first), never under "Still waiting from earlier days".
- **Change day.** Each open post's card offers it (`<MoveDay>`): every
  platform still a draft or ready moves together, and what's been posted or
  skipped keeps its day (`POST v1/admin/posts/{post}/day` with `{ day }`,
  `store.reschedule(key, day)`; `QueueActions.reschedule`).
- **The calendar** (`<PostCalendar>`, on `<PostsAdmin>` under "Plan your
  posts"): a week or a month, each post once with its platforms and where they
  stand, from `GET v1/admin/calendar?from=&to=` (six weeks at most;
  `CalendarWire`, `CalendarEntry`). A post opens its card; on a computer one
  still to do can be dragged to another day; "Plan a post" on a day from today
  on fills in the write-a-post form. A week is a list of days on a phone and
  seven columns on a wide screen; a month is a grid of dates with the day
  picked listed under it.
- **The Instagram grid** (`<InstagramGrid>`, `gridTiles`): the next posts
  planned for Instagram set in the profile grid with what's already up, the
  newest top left.
- **"Show posts for"** (`<PlatformFilter>`): a checkbox per platform. An
  unchecked platform's drafts are hidden from the cards, their counts, Mark all
  ready, the calendar and the grid, and still written, so checking it again
  shows them. What's kept is what's hidden (`SocialPreferences.hidden`), so a
  platform the app adds later shows up. Kept per person by the app:
  `createSocialAdminHandlers({ preferences: { read, write } })`, read into
  `QueueWire.preferences` and saved by `POST v1/admin/preferences`; with none,
  the screen keeps them in the browser (`localStorage`).
- **Readable accent words** (0.10.1): `--social-accent-text` colors every
  word drawn in the accent (links, the folding summaries, a preview's
  hashtags). Set it darker when the accent is a light brand color that's fine
  as a button but too light to read as text; without it, words take the accent.
- **One screen to plan on.** `<PostsAdmin between={…} refresh={n} onPlanDay={…}>`:
  the app's own panel (a library of ready-made posts) sits between the plan
  and today's posts, outside the package's styles; changing `refresh` reads
  the queue again after the app drafts posts itself; and "Plan a post" on a
  day calls `onPlanDay(day)`, so the app can start the post from its panel
  (the write-a-post form's day is set either way).

## New in 0.9: the post builder

Each platform's draft on the posts screen now has a phone preview and a
caption checklist beside its editor, a video made in the browser can be kept
on the post, an app can change a platform's rules (Facebook's link in the
first comment), and the steps read **Draft → Ready → Posted**. Everything new
is optional: an app that changes nothing gets the previews, the checklist and
the new words, with the same routes and data.

- **Phone preview.** Beside the editor (under it on a phone), a plain mock of
  how the draft shows in its feed, from the post's own pictures (or a
  person's own video) and the text as typed: Instagram's caption under a 4:5
  carousel (its count and dots), TikTok's caption over a 9:16 video with the
  icons down the right, Facebook's and LinkedIn's text over the picture with
  the first comment under it where the link goes there, and the rest whole
  (Reddit as a title and a body). The text is cut where that feed folds it,
  with the platform's own "…more", and a line under the phone says how much
  is behind it. Its chrome is hidden from screen readers; the words aren't.
  It's a `<details>`, open at first. `<PhonePreview>` in `./ui`.
- **Where each feed folds** is data: `PlatformRule.foldAt` (`FOLD_AT`):
  Instagram 125, TikTok 90, LinkedIn 210, Facebook 477 characters, from the
  caption guides cited in `platforms.ts`. LinkedIn shows about 140 on a phone;
  an app that wants that passes `platformRules: { linkedin: { foldAt: 140 } }`.
  `foldCaption(text, foldAt)` at the root.
- **Caption checklist.** Soft checks on the text as typed, never a block:
  the hook inside the fold, a call to action (a phrase like "learn more", a
  sentence that starts with an asking verb, or a question; the link alone is
  a tip), the hashtags against the platform's guidance (`PlatformRule.hashtags`),
  the link where the platform wants it (`linkIn`: in the text, the first
  comment, a link card, or "Link in bio."), and the words' length against the
  platform's usual `target` (and its limit). Each is fine, a tip, or worth a
  look. `captionChecks(platform, { text, firstComment, linkUrl }, rules)` at
  the root; `<CaptionChecklist checks>` in `./ui`.
- **Keep this video on the post.** Make a video renders an MP4 in the
  browser, and until now it lived only in that tab. With the app's
  `uploadMedia` (0.8), a made video offers **Keep this video on the post**:
  it goes through the same uploader, with its progress, and is recorded with
  the 0.8 media route (its size, its length, and the hook as its alt text),
  so it's there after a reload and can be sent from a phone; **Use the drawn
  cards again** goes back. Until it's kept, the screen says plainly: "This
  video lives only in this tab." Without an uploader it says to download it.
  `<KeepMadeVideo>`; `MakeVideo` takes `postId`, `uploadMedia`, `setMedia`, `alt`.
- **Your own platform rules.** Give the handler (or the writer) changes over
  `PLATFORMS`, field by field, and drafting and the screen both follow them:

  ```ts
  createSocialAdminHandlers({ ...yours, platformRules: { facebook: { linkIn: "comment" } } });
  // or, where the app calls writePost itself as well (a ready-made post):
  const writer = { complete, honesty, mode: "aside", platformRules: { facebook: { linkIn: "comment" } } };
  ```

  With that, Facebook's link goes in the first comment exactly as LinkedIn's
  does: out of the text, into `firstComment`, and the screen says "in the
  first comment", shows it under the preview and checks it there. The
  handler's rules go under the writer's; both reach the screen
  (`QueueWire.platformRules`). A value that isn't a rule (an unknown platform
  or field, a `linkIn` of "wall") throws when the handler is made.
  `resolvePlatformRules` and `mergePlatformRuleOverrides` at the root; `measure`,
  `fits`, `textLength`, `composeText`, `firstCommentFor` and `mediaWarnings`
  take the resolved rules as an optional last argument, and `launchSource`
  takes `platformRules` so a changed `hookFirst` lays the words out to match.
- **Draft → Ready → Posted.** For a person who writes and posts alone, the
  buttons read **Mark ready** and **Mark all ready (3)**, the summary "3 ready",
  and each platform's panel shows the three steps with the current one marked.
  The status values and the routes are unchanged ("approved", `v1/admin/approve`).
  A team with a sign-off passes `<PostsAdmin workflow="review">` (or
  `<PostQueue workflow="review">`) for 0.8's **Approve** words.
- **Jump to it.** Once a post is written, the compose form says so with
  **Jump to it**, which scrolls the new post into view (smoothly, unless the
  person asked for less motion) and puts focus on it; the post is marked New.
  `jumpToPost(key)` in `./ui`; a `ComposeForm`'s `onCompose` may answer `{ key }`.
- **Words that say only what's true.** The compose hint says what the app's
  writer really has the AI write (`QueueWire.aiWrites`, from `aiWritesOf`):
  the line on the images and a short sign-off, the line alone (`candidates: 0`:
  no sign-off promised), each platform's words, or nothing. The hashtag hint
  names only the app's platforms ("Instagram and TikTok take all 5, Facebook
  the first 2"): pass `platforms` to the handler, or it reads them from the
  queue's posts (`hashtagHint`). The posting session's JSON link sits behind
  a small **For developers** disclosure. To work these out, the handler asks
  the app's `writer` for its options when the queue is listed (no AI call is
  made).

## New in 0.8: your own photo or video as a post's media

A draft's pictures were always the drawn cards (and the cards' **Make a
video**). Since 0.8 a person can use the business's own photo or video
instead, on any platform with pictures, while the draft is a draft or
approved and not yet posted. The package never touches the file's bytes: the
app stores it, wherever it keeps files, and hands the screen back where it is.

```tsx
import { PostsAdmin, type MediaUploader } from "@adminigloo/social/ui";

// Store the file your own way (a presigned PUT here), saying how far it's got.
const uploadMedia: MediaUploader = async ({ file, postId, platform, onProgress }) => {
  const { putUrl, url } = await (await fetch("/api/admin/posts/upload-url", { method: "POST", body: JSON.stringify({ postId, platform, type: file.type }) })).json();
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", putUrl);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`the storage said ${xhr.status}`)));
    xhr.onerror = () => reject(new Error("the storage didn't answer"));
    xhr.send(file);
  });
  // A size or length left at 0 is filled from what the browser read from the file.
  return { url, width: 0, height: 0, isVideo: file.type.startsWith("video/") };
};

<PostsAdmin baseUrl="/api/admin/posts" canManage uploadMedia={uploadMedia} />;
```

The contract, exported from `@adminigloo/social/ui` (`UploadedMedia` from the root too):

```ts
interface UploadedMedia { url: string; width: number; height: number; isVideo: boolean; alt?: string; durationSeconds?: number }
type MediaUploader = (input: { file: File; postId: string; platform: string; onProgress?: (fraction: number) => void }) => Promise<UploadedMedia>;
```

- **The screen.** Without `uploadMedia` nothing changes. With it, each open
  platform with pictures has **Use your own photo or video**: a 44px button
  that opens the file picker (`image/*` and `video/*`; a phone offers its
  camera roll). The screen reads the file's size and a video's length in the
  browser, uploads it ("Uploading… 42%", a `role="status"` line), and records
  it on the draft. A failure says what happened in plain words, with **Try
  again** (a failed record isn't uploaded twice). A size the uploader leaves
  at 0 is filled from what the browser read; a file nobody can size isn't sent.
- **Soft checks, never a block.** When the file's shape isn't the platform's
  (`PLATFORMS[platform].image.aspect`, within 2%), a plain warning says so:
  "TikTok shows 9:16 (tall). This one is 16:9, so it may be cropped or shown
  with bars." `./platforms.ts` holds no video length for any platform, so
  there's no length warning, and no size or length is ever capped.
- **Her video** shows as a preview (`<video muted playsInline loop controls>`)
  with **Send video to TikTok** on a phone and **Download video** anywhere,
  as a made video is shared. **Her photo** sits as the post's one picture,
  with Send and Download as the cards have. **Make a video** isn't offered on
  either (it moves the drawn cards' parts, and a person's file has none), the
  hook's label says it isn't on her file, and the platform's note says how to
  post her photo or video there. The Look controls stay while any open
  platform still shows its cards, and go when every one carries her file.
- **Use the drawn cards again** puts the cards back. The upload keeps the
  drawn cards it took the place of (`DraftImage.drawn`), so nothing redraws
  them and the screen sends nothing back; a second upload keeps the first's.
  While they wait, a new look (the Look controls) and a saved hook (`redraw`)
  reach the kept cards, so they come back as the post now reads. A posting
  session (`GET v1/admin/approved`) gets the upload without them.
- **The routes** (`SOCIAL_ADMIN_ROUTES`, both `social.manage`):
  `POST v1/admin/posts/{post}/media` with `{ media: UploadedMedia }`, and
  `POST v1/admin/posts/{post}/cards` (a draft already showing its cards stays
  as it is). The media is checked strictly: an https address (no user name or
  password in it), whole-number `width` and `height` above 0, a boolean
  `isVideo`, an `alt` of 500 characters at most, and a `durationSeconds` above
  0 on a video only. A post that's been posted or skipped, or gone stale by
  your `life`, is refused (409), and so is a platform with no pictures
  (Reddit). Approval stands, as it does for a new look.
- **Only your own storage.** Give the handler `allowMediaUrl(url, { tenantId })`
  and an address it says no to is refused, so the route can't be pointed at
  any file on the web. Without it any https address is taken.

  ```ts
  createSocialAdminHandlers({ ...yours, allowMediaUrl: (url) => url.startsWith("https://files.example.com/social/") });
  ```

- **The storage must let the page read the file** (a cross-origin GET) for a
  phone's share sheet and for Download from another site. Where it won't, the
  screen says so and links the file to open and save. The preview plays
  either way.
- **No migration.** `DraftImage` gains optional fields (`source: "drawn" |
  "upload"`, `isVideo`, `durationSeconds`, `drawn`), in the jsonb column the
  images were always in; a row from before reads as drawn cards.
- **For your own screens:** `QueueActions.setMedia` and `.restoreCards`
  (`createSocialClient` has both), `<PostQueue uploadMedia>`, `<OwnMedia>`,
  `readMediaFile`, `completeMedia` and `<ShareVideoFile>` in `./ui`;
  `readUploadedMedia`, `mediaWarnings`, `aspectName`, `uploadOf`,
  `drawnCardsOf`, `withUpload`, `withDrawnCards` and `imagesToPost` at the root.

## 0.7.6: a saved hook reaches the cards

The posts screen calls the hook "the hook, on the image", and it is: the
quote card and a carousel's first slide carry it. Before 0.7.6 a person could
change it and save, and the cards (and so a video's first frame) still showed
the hook they were drawn with. Give the handler a `redraw`:

```ts
redraw: (images, { hook, previousHook, platform }) => {
  const specs = images.map(storedCard);            // your cards, read back from their addresses
  if (specs.some((s) => !s)) return null;          // not all yours: keep them
  const { specs: next, changed } = rehookCards(specs, previousHook, hook);
  return changed ? next.map(sign) : null;          // sign each again, as restyle does
},
```

It's called after every saved edit of a row with pictures, with the hook as
saved, the hook before the edit and the row's platform, so an app can also
refresh other words of its own (a call that suits the platform, say).
`rehookCards` (`./cards`) swaps the words of every quote card and cover card
that said the previous hook, clipped as that card kind clips it, and leaves
the details, stats, lists and the call. Null keeps the pictures; a redraw that
throws keeps them too and goes to `onError` (route `edit:redraw`), and the
edit is saved either way. With `redraw` the queue says so
(`QueueWire.hookOnImages`); without it the hook's label tells a person the
pictures keep the one they were drawn with.

## 0.7.3: the switch is back beside the dropdown

0.7.2 put the switch in the dropdown as its last entry; 0.7.3 puts it back as
its own button beside it ("Turn on confetti" / "Turn off confetti"), as 0.7
had it, and drops 0.7.2's `toggle.label`.

## New in 0.7: a look is a background, and a switch over it

The looks are offered as two choices instead of one long list: a dropdown
(`label`, `options`: the backgrounds, say) and, if the app has one, a switch
that adds something over any of them (`toggle`: its key `suffix` and its
button's words, "Turn on confetti" / "Turn off confetti"). A look's key is the
option's, with the suffix when the switch is on: `spray`, `spray-confetti`.
The same two controls (`<LookControls>`) are on each post and at the top of
**See every card format**, which now shows every format in the one look
chosen (`cardFormats(tenantId, { look })`, `GET v1/admin/card-formats?look=`,
`sampleCardSets(brand, { look })`) instead of a set per look. The handler's
`looks()` returns `LookChoices`; 0.6's flat list is `{ label, options }`.
`lookKeys`, `lookKey`, `lookParts` and `firstLook` read and build the keys.

## New in 0.6: switch a post's look, and rain

- **The Look picker.** Give the handler your looks and a way to redraw a
  post's pictures in one (`looks: () => [{ key, name }]` and
  `restyle(images, look)`, which re-signs each of your cards with the look),
  and each post on the queue gets a **Look** select under its pictures. One
  choice redraws every platform's pictures that hasn't been posted or skipped
  (`POST v1/admin/posts/{post}/look`); what went out keeps its pictures, and
  what a person has typed isn't touched. A post made before your looks shows
  "Plain". `QueueWire.looks` carries the list; `lookOf(images)` reads a post's.
- **Rain.** `enter: "rain"` falls a piece through the card the whole clip
  long, behind the words, from where the card has it (the first frame is the
  card as posted), wrapping back in at the top: `fall` (seconds to cross the
  card), `sway` (px) and `spin` (degrees a second; none, and it wobbles, as a
  ball with a word on it should). Each repeats a whole number of times in the
  clip, so the loop has no seam, and every card of a video draws it on the
  clip's own clock, so a cross never doubles it. `rainAt` in `./video`.
- **A post that moves.** Each platform with pictures says so on its panel:
  Make a video, then upload the video in place of the picture. A pasted or
  uploaded picture stays still.

## New in 0.5: looks, cards that move, and a viewer

- **Looks.** Give the card route your own looks (`assets.looks`, by key) and
  a post's cards can wear one (`look` in the spec, signed with the words): its
  colours over your theme, and the pieces around its words. A piece is a
  picture (`kind: "art"`, a spray of paint, say, tinted before you hand it
  over), a ball (`kind: "ball"`, a disc in a colour with a picture or a short
  word on it), or a bit of confetti (`kind: "bit"`: a card, a strip or a dot),
  laid out per card size by your `decor(frame)`, clear of the words. A look
  can put a picture behind the small capitals (`eyebrow`, a brush stroke
  stretched to fit them) and give the call its own button colour
  (`theme.button`, `theme.onButton`). A company's card never wears the app's
  look, and a look you retire draws the plain card, so old posts still work.
- **Cards that move.** **Make a video** is on every platform with pictures,
  at the pictures' own size (TikTok's 9:16, Instagram's and Facebook's 4:5,
  X's 1:1). The card route draws each card's parts for it (`&layer=ground`,
  `words`, `piece-N`, and `motion`, the motion sheet, outside the signature:
  a part only ever draws less of the signed card), and the video moves them:
  each piece comes on its own way and in turn (`enter`: a ball pops up and
  settles, paint sprays out from its nozzle, confetti falls in spinning, or a
  fade), a ball bobs once it's on (`bob`), paint sprays once and stays
  (`stays`), the ground pushes in slowly while the words hold still, and a
  later card's words come on as it crosses in (`words`: up from below, in from
  the left, or a fade). The first card's words are whole at the first frame,
  and the clip loops with no seam. `makeCardVideo` in `@adminigloo/social/video`.
- **A viewer.** A picture on the posts screen (and in **See every card
  format**) opens in a pop-up, one at a time with arrows and the ← → keys, or
  side by side; Esc, ✕ or the backdrop closes it; Ctrl- or Cmd-click still
  opens the image itself. `<ImageViewer>` and `useImageViewer()` in `./ui`.
- **The samples show your looks.** `sampleCardSets(undefined, { looks })`
  adds a set per look, with a video for each of its sizes.

## New in 0.2 (from Almanac's month of posting by hand)

- **One card per post**, a tab per platform, and "Approve all" on each post
  (a card per platform read as the same post over and over). `<PostQueue>`
  groups the rows itself (`groupPosts`).
- **Posts go stale.** Give the handler a `life` (a `PostLife`: how long each
  kind is worth posting) and a stale draft reads expired on the spot: it
  can't be approved, it leaves the posting list, and the page shows it under
  Expired. A rebuild keeps the day a draft was first built, so Build now on a
  later day can't stretch its life.
- **Hashtags on X, LinkedIn, Bluesky, Threads and Facebook** (the table above).
- **Bluesky's link is a link card.** Its 300 counted the whole address, so a
  tagged link crowded out the facts. The draft keeps its link (`linkUrl`):
  paste it in Bluesky's composer, wait for the card, delete the address.
- **Tagged links** (`tagLinks: true`): each draft's link carries the platform,
  "social", the post's kind and its key, so the site's visit numbers say
  which post brought each visit.
- **The AI-smell check** (`smell`): the patterns that give a line away as a
  model's (dashes, "it's not X, it's Y", lists of three, invented names).
  Pass your own names (`{ names: [...APPROVED_NAMES, "Lou"] }`).
- **Asides that sound like a person**: in "aside" mode the AI writes six
  candidates and code keeps the least likely one that passes every check;
  an author's fixed lines (`fallbackAsides`) go in wherever none does; a
  post can carry banter between characters.
- **Strict approval, if you want it** (`approval: "strict"` on the store or
  the handler): only an approved post can be marked posted, and editing an
  approved post sends it back to draft. The default stays open.
- **Breaking, for code on 0.1:** `<PostQueue>` lost `filter` and
  `approveAllLabel`; `<PostCard>` takes a post group and a `kindLabel`;
  `PlatformRule.hashtags` is a number; the AI's answer in "aside" mode is
  `{ "hook", "asides": [{ "text", "probability" }] }`; `QueueWire.sections`
  gains `expired`. The table is unchanged: no migration.

## Set it up in your app: one command

In a Next.js app on Drizzle and Postgres (a project made with `create-app
--social` has all of this already):

```sh
npm install @adminigloo/social
npx adminigloo-social init          # --dry-run to see first; --ai to choose the AI
```

It finds your app directory, your Drizzle `db`, your schema and the AI library
you already use (OpenAI, the Vercel AI SDK, Claude, or none), and writes:

| File | What it is |
| --- | --- |
| `lib/social-posts.ts` | The glue: the handler, the cards, the AI, the rules. Three spots marked WIRE. |
| `app/api/admin/posts/[...path]/route.ts` | The posts screen's server route |
| `app/api/social/card/route.tsx` | The card images: public, so a platform can fetch them, and signed |
| `app/admin/posts/page.tsx` | The posts screen |
| one line in your Drizzle schema | The posts table, for `drizzle-kit generate` |
| `SOCIAL_CARD_SECRET` in `.env.local` | The key the card addresses are signed with (never printed) |

It never overwrites a file you have, and the screen stays **closed to everyone
until you wire your staff check** into `authorize` (WIRE 1). Then generate and
apply the migration your usual way, add `SOCIAL_CARD_SECRET` to your host,
and link the screen from your admin menu.

## TikTok, Reels and Shorts: pictures or a video

A TikTok draft comes with 9:16 slides inside TikTok's safe zone and a short
caption with its hashtags. From the posts screen:

- **Send to TikTok** (on a phone): the slides go to the share sheet in order
  and the caption goes on the clipboard; TikTok opens them as a slideshow.
  Where TikTok isn't in the list (some iPhones), save them to Photos and pick
  them in TikTok. Pick a sound, paste the caption, post. A phone that can't
  take the files (Android shares at most 10, 50 MB each) gets Download only.
- **Make a video**: the slides become an MP4 made in the browser (H.264,
  1080 × 1920, 30 fps, about 2.5 seconds a slide with a slow push-in,
  crossfades, the last slide held longer and a seamless loop), with no
  sound track: pick a TikTok sound, which reaches further than any file's.
  **Send video to TikTok** on a phone, **Download video** anywhere. The same
  clip works as an Instagram Reel or a YouTube Short, with no other app's
  watermark on it. On TikTok, video posts get more engagement than photo posts
  (3.39% against 1.92% median, Buffer's study of 45M posts, March 2026).
- **Download images** on a computer, for any platform's own upload page.
- Since 0.5 **Make a video** is on every platform with pictures, at the
  pictures' own size, and each card's parts move (see New in 0.5). A card
  route from before 0.5 has no parts to give, and the clip is the slideshow.
- `@adminigloo/social/video` (`makeCardVideo`, or `makeSlideshowVideo` for
  plain pictures) makes the clip for your own screens. It needs a browser with WebCodecs (Chrome, Edge, Safari 16.4+,
  Firefox 130+); where there's none, the button doesn't show. Keep `fps` at 23
  or more: TikTok and Instagram refuse slower video.

Not in 0.3: posting straight into a TikTok inbox. TikTok's Content Posting API
takes a reviewed TikTok developer app, each owner's sign-in, and JPEG (not PNG)
photos pulled from a verified domain.

## Any AI provider

The writer never calls a provider itself: it calls the `complete` function
you hand it, `({ system, prompt, maxTokens, schema }) => Promise<string>`.
Two come ready-made, each metered the same way (every call's worst case held
on your ledger before it's asked, then settled at what the provider reported):

```ts
// Claude (Haiku 4.5 by default)
import Anthropic from "@anthropic-ai/sdk";
import { createAnthropicComplete } from "@adminigloo/social/anthropic";
const complete = createAnthropicComplete({ client: new Anthropic(), rate, spend, tenantId, userId });

// OpenAI, or any Chat Completions service: you name the model and its price.
// No SDK needed: openAIFetchClient is plain fetch (or pass your own new OpenAI()).
import { createOpenAIComplete, openAIFetchClient } from "@adminigloo/social/openai";
const complete = createOpenAIComplete({ client: openAIFetchClient({ apiKey }), model: "<your model>", rate, spend, tenantId, userId });

// The Vercel AI SDK: any provider it has a model for
import { generateText } from "ai";
import { createAiSdkComplete } from "@adminigloo/social/ai-sdk";
const complete = createAiSdkComplete({ generateText, model: yourModel, rate, spend, tenantId, userId });
```

A reasoning model (OpenAI's gpt-5 family) thinks out of the same small bound
as its answer: pass `reasoningTokens` (room for its thinking, held too) and
keep its effort low.

Anything else (the Vercel AI SDK, a gateway, your own model) is a function of
that same shape. `null` means no AI: every post is your own words.

## What you install, and what you get

| Install | You get |
| --- | --- |
| `pnpm add @adminigloo/social` | Everything below, in one package. |
| … `@adminigloo/social` (the root) | Each platform's format and limits, the number guard, the writer (`writePost`), the AI-smell check (`smell`), tagged links (`taggedLink`), what goes stale (`effectiveStatus`, `asOf`), the queue in sections (`queueSectionsOf`), one view a post (`groupPosts`), the generic honesty list, the launch and release sources, the view, `SOCIAL_ADMIN_ROUTES` and the permission keys. Pure: safe anywhere, a browser included. |
| … `@adminigloo/social/schema` | The table (`social_posts`, or your own prefix with `defineSocialTables({ prefix })`). |
| … `@adminigloo/social/server` | The queue (`postStore(db, { tenantId })`), the HTTP handler the screens talk to (`createSocialAdminHandlers`), and `forgetTenant`. |
| … `@adminigloo/social/ui` | The screens: `<PostsAdmin>` (the whole page), `<PostQueue>`, `<PostCard>`, `<ComposeForm>`, `<CardFormats>`, `<MakeVideo>`, the pictures' pop-up `<ImageViewer>` (0.5), a person's own photo or video on a post (`uploadMedia`, `<OwnMedia>`, 0.8), and the post builder's `<PhonePreview>`, `<CaptionChecklist>`, `<KeepMadeVideo>` and `jumpToPost` (0.9), and planning by day: `<PostCalendar>`, `<PlatformFilter>`, `<InstagramGrid>` and `<MoveDay>` (0.10). Their CSS comes with them. |
| … `@adminigloo/social/cards` | The card images: quote cards and carousels from plain specs, signed addresses, the layout that never lets words run off, the looks (0.5), and `createCardRoute` for the image route and the parts a video moves. |
| … `@adminigloo/social/video` | The clip made in the browser: `makeCardVideo` (each card's parts moving, at the cards' size, 0.5) and `makeSlideshowVideo`. |
| … `@adminigloo/social/fonts` | The cards' fonts, embedded (DM Serif Display and Inter): no file to trace, for the card route alone. |
| … `@adminigloo/social/anthropic` | The metered Claude call (`createAnthropicComplete`). Needs `pnpm add @anthropic-ai/sdk`. |
| … `@adminigloo/social/openai` | The metered OpenAI call (`createOpenAIComplete`), or any service that speaks OpenAI's Chat Completions API (Azure OpenAI, OpenRouter, Groq, Together, a local server). No SDK needed: your `new OpenAI()`, or `openAIFetchClient({ apiKey })` over plain fetch. |
| … `@adminigloo/social/ai-sdk` | The metered call through the Vercel AI SDK (`createAiSdkComplete`): any provider it has a model for. Hand it your `generateText` and model. |
| `sql/social-0.1.0.sql` | The table's DDL, for a host without drizzle-kit. |
| `pnpm add next` (yours already) | `next/og`'s `ImageResponse` paints the cards. Any painter of the same shape works. |

A project made with `create-app --social` has all of it wired: the page, the
routes, the card route, the metering, the migration and the nav entry.

## Not included

- **No posting.** Nothing in this package posts anything, to any platform,
  ever. A person posts each approved draft by hand (Copy text, Open X, attach
  the images) and pastes its link.
- **No platform APIs.** No X, LinkedIn, Meta, TikTok, Reddit or Bluesky API
  calls, no app reviews, no OAuth tokens to keep.
- **No scheduling to post at a time.** A draft has the day it's meant for;
  nothing goes out by itself at an hour.
- **No analytics from the platforms.** No likes, views or followers are read
  back. (A post's own link is kept, so you can open it.)
- **No file storage.** The cards are drawn from words. A business's own photo
  or video can be a post's media (0.8), but the app stores it: the package
  takes the stored file's address, never its bytes.
- **No hashtag or trend research**, and the AI never picks hashtags: a person
  types them, or the app's code passes them.

## Plugging it into an app

1. **The table.** `export * from "@adminigloo/social/schema"` in your drizzle
   schema (or `export const posts = defineSocialTables({ prefix: "myapp_social_" }).posts`
   when `social_posts` is taken), then generate your migration. Without
   drizzle-kit, run `sql/social-0.1.0.sql`.
2. **The queue.** `const queue = postStore(db, { tenantId })` on any drizzle
   Postgres handle: one company's queue. There is no queue across companies.
3. **The AI.** `complete` is your model call: `({ system, prompt, maxTokens, schema }) => text`,
   throwing when it fails. With Claude:

   ```ts
   import Anthropic from "@anthropic-ai/sdk";
   import { createAnthropicComplete } from "@adminigloo/social/anthropic";
   const complete = createAnthropicComplete({ client: new Anthropic(), rate: MODEL_RATES["claude-haiku-4-5"], spend, tenantId, userId });
   ```

   `spend` is your meter: `reserve` holds the call's worst case (refuse with a
   sentence and the model is never asked), `settle` records what the provider
   reported. create-app wires @adminigloo/ai's `reserveAiAllowance` and
   `settleAiReservation` here, against each company's month. Pass
   `complete: null` where there's no AI: every draft is then your own words.
4. **The honesty check.** `honesty: genericHonesty`, or your own on top:
   `combineHonesty(genericHonesty, honestyFrom([[/\bfree\b/i, "a promise of something free"]]))`.
   A source's own `check` adds a rule for that post.
5. **The handler.** Mount `createSocialAdminHandlers` at a route of yours:

   ```ts
   const { handle } = createSocialAdminHandlers({
     db,
     resolveTenant: (req) => companyIdFromPath(req), // or tenantId: "*"
     authorize: (req, permission, tenantId) => can(req, permission, tenantId), // social.view / social.manage
     compose: (input) => launchSource({ ...input, author: company.name, voice, link: input.link ?? companyPage, images }),
     writer: ({ tenantId, userId }) => ({ complete: completeFor(tenantId, userId), honesty: genericHonesty, mode: "aside" }),
     cardFormats: (tenantId) => cardFormatSets(sampleCardSets(brandOf(tenantId)), sign),
     today: (tenantId, now) => dayIn(company.timeZone, now),
   });
   export const GET = handle;
   export const POST = handle;
   ```

   Its routes (`SOCIAL_ADMIN_ROUTES`): the queue, compose, approve, edit,
   mark posted, skip, the posting-session list and the card formats. Each asks
   `authorize` for its one key; a post named in the path is read inside the
   company the request resolved to, so another company's is "not found". POSTs
   from another site are refused.
6. **The screen.** `<PostsAdmin baseUrl="/api/app/{company id}/posts" canManage />`:
   today's posts with Mark all ready (0.9; `workflow="review"` for Approve all),
   drafts waiting from earlier days, what's ready to post (with the posting
   session's list as JSON, under For developers), a post from your own facts,
   the history, and "See every card format". It reads the app's
   colour tokens (`--color-ink`, `--color-accent`, …); set `--social-*` on a
   wrapper to use others.
7. **The cards.** Sign each card's address when a draft is written (`cardImage(spec, { base, secret, byline })`;
   `base` best a path, `"/api/social/card"`, 0.13) and serve them from one public route:

   ```tsx
   import { ImageResponse } from "next/og";
   import { createCardRoute } from "@adminigloo/social/cards";
   import { cardFonts, CARD_SANS, CARD_SERIF } from "@adminigloo/social/fonts";
   export const GET = createCardRoute({ secret: () => CARD_SECRET, assets: () => ({ fonts: cardFonts(), serif: CARD_SERIF, sans: CARD_SANS, theme, author, brand }), paint: ImageResponse });
   ```

   A query whose signature doesn't match its words is a 403: nobody can make a
   card say something the business didn't. A company's card carries its own
   name, address and colour in its signed address (`cardBrand({ name, site, accent })`),
   so it's drawn in that company's name, never the site's.

   `brand.mark` is a square tile (the first letter on the accent when left out). Give
   `brand.logo` your whole logo, as your site and emails show it (`{ src, width, height }`,
   any width), and it becomes the header: top left of every slide in place of the mark and
   the name, and on your own quote card in place of the avatar and the name, the handle under
   it. The mark stays in the footers; a company's card never shows your logo.

   Looks (0.5) go in the same assets, by key, and a spec names one:

   ```ts
   const looks = {
     confetti: {
       decor: ({ width }) => [
         { kind: "ball", color: "#59bc6c", size: 124, x: width - 50, y: 44, label: "GO", ink: "#fff", enter: "pop", delay: 0.1, bob: true },
         { kind: "bit", shape: "strip", color: "#f1a834", size: 40, x: 760, y: 40, rotate: -35, enter: "fall", delay: 0.3 },
       ],
       words: "rise",
     },
   };
   const assets = { ...yourAssets, looks };
   const image = cardImage({ ...quoteCard(hook, "square"), look: "confetti" }, signing);
   ```

   Keep each size's pieces clear of the words: the corners, the bands outside
   `SAFE_AREA`. A picture is drawn as it comes (satori can't size a mask), so
   hand it over in its colour.

## Your own posts

A `PostSource` is one thing worth saying: a `key` (unique per company:
`"report:2026-10"`), the `facts` (a title and lines holding every number the AI
may use), the `author` and its `voice` (null: your words go out as they are),
your `hook`, the `linkUrl` and `linkLabel`, the `hashtags`, `template(platform)`
(your own words for each platform, longest version first) and
`images(platform, hook)`. Then:

```ts
if (!(await queue.keysWithPosts([source.key])).size)
  for (const d of await writePost(source, { complete, honesty, mode: "aside" }))
    await queue.upsertDraft({ ...d, key: source.key, kind: source.kind, author: source.author, day: source.day, linkUrl: source.linkUrl, facts: source.facts });
```

Checking the key first means a rerun costs no AI call; `upsertDraft` never
writes over a draft a person edited, approved, posted or skipped.
`launchSource` (an announcement a person typed) and `releaseSource` (a release
from your changelog: its version, title and items) are ready-made.
