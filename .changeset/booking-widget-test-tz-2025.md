---
"@adminigloo/booking-widget": patch
---

The Canadian time zone test asks about 2025, so it no longer depends on which Node runs it. From November 2026, British Columbia, Alberta and Manitoba keep one clock all year (tzdata 2026b/c/e). On a Node with that data, a 2027 Winnipeg visitor now matches no North America choice and sees their own zone; a new test checks that, and only runs where the data has the change. No change to the package's code.
