---
"@adminigloo/create-app": minor
---

New projects install `@adminigloo/comms` 0.7 and `@adminigloo/estimator` 0.11 (and `@adminigloo/tenancy` 0.9.3, which records the logo's size): every estimate and quote email arrives designed, with the company's logo (drawn at its recorded size, so Outlook for Windows shows it too), color and address, the quote's lines and totals, and a button instead of a raw link. No generated file changes: the comms senders already pass comms' `html` part to the mailer, and the estimator's `company` seam (`tenancy.companyProfile`) already hands over the company's address and, from tenancy 0.9.3, the logo's size.
