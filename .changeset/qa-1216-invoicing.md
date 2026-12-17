---
"@adminigloo/invoicing": minor
---

Send emails first, then marks the invoice sent (QA 2026-12-16): before this a draft moved to "sent" and THEN the email was tried, so a bill nobody got read "Sent" on the list. Now a draft moves to sent only once the email went, or there was none to send (`skipped`, `no-email`); a failed email (thrown, or the sender answering `failed`) leaves it a draft, and the answer says so with `delivery: "failed"`. A sent, viewed or part-paid invoice is emailed again and keeps its status either way. A draft with no lines is refused before anyone is emailed.

Two events for an app's audit log: `invoice.sent` (from the staff "send" route, once the email went or there was none to send, with `delivery` on the event) and `invoice.voided` (from the staff status route, once; voiding a void invoice tells nobody). The actor is the staff member. `InvoiceEmailDelivery` now lives in the events module and is re-exported as before. A listener that switched on `event.type` with a `Record` of every type must list the two new ones (or use `Partial`).
