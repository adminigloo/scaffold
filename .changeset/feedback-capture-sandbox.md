---
"@adminigloo/feedback-widget": patch
---

Screenshots work again on real pages. 0.5.0 paused the copy every 80 elements to stay cancellable, and that let the capture library's style sandbox (an iframe it loads with `srcdoc`) swap its document mid-copy, so every capture of a page with varied markup failed with "Taking a screenshot didn't work this time". The sandbox is now made up front with its document written synchronously, so it can't swap (from the Igloo, millatix/kit#6).
