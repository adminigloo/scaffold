---
"@adminigloo/social": patch
---

social 0.9.1: "Move the link to the first comment". Where an app's rules put a platform's link in the first comment (`{ facebook: { linkIn: "comment" } }`) but a draft's text still carries it (one written before the rule), the post card offers one tap to move it, and the "Links to …" line says where the link is now instead of where it should be. `moveLinksToComment(text, comment)` at the root.
