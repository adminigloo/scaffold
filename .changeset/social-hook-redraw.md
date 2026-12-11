---
"@adminigloo/social": patch
"@adminigloo/create-app": patch
---

A saved hook reaches the post's cards: the handler's new `redraw` is called after every saved edit of a row with pictures, with the hook as saved, the hook before and the platform, and its pictures replace the row's. `rehookCards` (`./cards`) swaps the hook on the quote card and a carousel's cover, clipped as each keeps it. A redraw that throws keeps the pictures, reports to `onError`, and the edit is still saved. `QueueWire.hookOnImages` says the app redraws; without it the hook's label says the pictures keep the one they were drawn with.

- create-app pins social 0.7.6.
