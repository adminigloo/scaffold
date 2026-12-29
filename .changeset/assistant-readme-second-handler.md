---
"@adminigloo/assistant": patch
---

README: documents the second handler, your own site's assistant for your staff: the same `createAssistantHandlers` with a fixed `tenantId: ASSISTANT_PLATFORM` (`"*"`) instead of `resolveTenant`, its own `authorize` on staff keys, mounted on a route of its own (`/api/admin/assistant` in a project made with create-app). No code changed.
