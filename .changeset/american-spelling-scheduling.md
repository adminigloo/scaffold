---
"@adminigloo/scheduling": patch
---

Visible text now uses American spelling; no identifiers, stored values or event names changed. Email subjects and bodies ("Canceled: …", "is canceled, as you asked"), the office notice ("Visit canceled"), the alert title, the alert kind's description and two permission descriptions say "canceled"/"canceling". The status `cancelled`, the event `visit.cancelled`, the template key `visit_cancelled`, the alert kind `scheduling.visit.cancelled` and its dedupe keys are unchanged. Email templates are inserted only when a tenant has none, so a tenant whose `visit_cancelled` template was already saved keeps its stored subject until someone edits it.
