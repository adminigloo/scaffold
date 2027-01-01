---
"@adminigloo/invoicing": patch
---

A test no longer assumes the current year is 2026. `listOverdueInvoices`' test checked the invoice number against `INV-2026-`, but the number takes the year the invoice was created in, so it failed once the UTC clock reached 2027. No change to the package's code.
