---
"@adminigloo/storage": minor
---

`createStorageHandlers({ onEvent })`: told after a file is added (the library's upload, or an attachment on a record) or removed, with `{ type: "file.added" | "file.removed", tenantId, fileId, name, bytes, purpose, record, userId }`, so an app's audit log can say who added or removed what. Awaited before the answer and contained: a listener that throws goes to `onError` and the upload or removal still answers.
