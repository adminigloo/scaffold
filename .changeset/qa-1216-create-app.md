---
"@adminigloo/create-app": patch
---

The generated customers timeline's invoice map is a `Partial` record, with "sent" and "voided" entries, so a project on invoicing 0.8 (which adds `invoice.sent` and `invoice.voided`) still typechecks and shows both on the customer's timeline. The pins follow the minors this release makes: aeo 0.4, booking 0.4, customers 0.4, feedback 0.15, feedback-widget 0.7, invoicing 0.8, seo-reports and storage one minor up, estimator-widget one patch up.
