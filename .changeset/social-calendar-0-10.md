---
"@adminigloo/social": minor
---

social 0.10.0: plan posts by day, and see only your platforms.

- **A day for every post**: "Post it on" on the write-a-post form (today up to a year ahead), `POST v1/admin/compose` takes an optional `day`, and an **Upcoming** section (`QueueWire.sections.upcoming`, soonest first) holds posts planned for a later day.
- **Change day** on each open post's card (`<MoveDay>`, `POST v1/admin/posts/{post}/day`, `store.reschedule`, `QueueActions.reschedule`): every platform still to do moves together.
- **The calendar** (`<PostCalendar>`, `GET v1/admin/calendar?from=&to=`, `CalendarWire`): a week or a month of posts by day, drag to another day on a computer, "Plan a post" on a day; a day list on a phone.
- **The Instagram grid** (`<InstagramGrid>`, `gridTiles`): the next Instagram posts as the profile grid will show them.
- **"Show posts for"** (`<PlatformFilter>`): an unchecked platform is hidden everywhere on the screen and still drafted; the checkmarks are kept per person through `createSocialAdminHandlers({ preferences: { read, write } })` (`QueueWire.preferences`, `POST v1/admin/preferences`), or in the browser when the app keeps none.
- `days.ts` (`addDays`, `calendarRange`, `plannable`, …) and `preferences.ts` (`socialPreferencesOf`, `shownPlatforms`) at the root.
