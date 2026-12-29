---
"@adminigloo/email": patch
---

The comments, and the example in the `EMAIL_FROM` validation message and in `InvalidSenderAddressError`'s message, name no client any more: the display-name example is now `"Maple Co <hello@example.com>"`. What is accepted and rejected is unchanged; a test pins the new wording and that each example in it parses.
