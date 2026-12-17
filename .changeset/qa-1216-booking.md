---
"@adminigloo/booking": minor
---

`booking.rescheduled` and `booking.cancelled` carry `byUserId` when `by` is "host": the signed-in staff member the admin route's `authorize` named (null when it named nobody), so an app's audit log can say who moved or called off a call without reading the request's session. Absent on an invitee's own move or cancel. `hostCancelBooking` and `hostRescheduleBooking` take an optional `byUserId`; the admin routes pass the person `authorize` named.
