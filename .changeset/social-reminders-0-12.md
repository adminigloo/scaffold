---
"@adminigloo/social": minor
---

social 0.12.0: a reminder when there's something to do. `postingReminder(rows, { today, now, hidden, life })` answers one person's posts to post today, earlier ones still waiting, and numbers due (24 hours until day 3, 7 days until day 10, `ASK_UNTIL_DAYS`), or null; the app sends it. `<PostsAdmin reminders={{ defaultOn, when }}>` offers each person a checkbox for the email, saved as `SocialPreferences.reminders` (shown only where choices are kept to the account).
