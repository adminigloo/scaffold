---
"@adminigloo/feedback-widget": patch
---

Two fixes from the sibling project's (Riddler Go) own copy of the feedback UI, found by comparing its October-to-November fixes with this package. No action is needed by integrators.

- **The screenshot's canvas now matches the page behind it, not a hardcoded white.** The bundled capture reads the page's own painted color (`body`'s `background-color`, else `documentElement`'s, else white) and fills with that. A dark host (a game screen, a dark dashboard) used to come back as dark content on a white rectangle wherever the capture library left something unpainted.
- **Cmd+Shift+B now opens feedback on macOS, and Print Screen opens it anywhere.** The shortcut only matched `ctrlKey`, so a Mac reporter got nothing. `enableShortcut` now also matches `metaKey` with Shift+B, and a bare `PrintScreen` key.

Two more items from the comparison were checked and are not ported, because a browser repro showed the bug doesn't exist in this package's capture library (`modern-screenshot`), only in the sibling's (`html-to-image`): a class-styled SVG descendant's colors already survive, and a scrolled inner pane or a same-origin iframe already captures at its current scroll position (`features.restoreScrollPosition`).

General file attachments on a report stay out of this release: they're a feature (a file picker and multipart upload on the widget, a sniffed attachment purpose on the platform), already listed as a deliberate deferral in the design doc, and belong in their own minor version.
