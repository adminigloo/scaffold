---
"@adminigloo/estimator-widget": patch
---

A customer who finishes the form faster than the server's fill-time floor is no longer refused as spam by a millisecond. The widget now waits until the clock says the floor has passed instead of for one timer, which can fire a millisecond early: it could send `fillMs` 399 against a floor of 400, and the server answers that with `spam_suspected`.
