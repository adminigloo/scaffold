---
"@adminigloo/booking-widget": minor
---

`NORTH_AMERICA_TIME_ZONES` (`timeZones="north-america"`) adds Manitoba Time (`America/Winnipeg`), Alberta Time (`America/Edmonton`) and British Columbia Time (`America/Vancouver`). From November 2026 those provinces keep one clock all year: UTC-5, UTC-6 and UTC-7 (tzdata 2026e, 2026c, 2026b).

**Why:** without these entries, on a runtime with current tz data a 2027 Vancouver visitor matched "Arizona Time", an Edmonton visitor "Saskatchewan Time", and a Winnipeg visitor no choice at all. The times were right but the names were wrong.

**Order:** each new entry sits right after the US zone it shared a clock with until then (Central, Mountain, Pacific). A US zone that isn't listed still matches the US name, never a Canadian one, whichever tz data the runtime has.

The list now has 13 entries.
