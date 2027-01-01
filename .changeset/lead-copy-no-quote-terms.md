---
"@adminigloo/estimator": patch
"@adminigloo/create-app": patch
---

**The customer's copy of a lead no longer carries the quote's terms.** A starter's quote wording may name the change rate (`{rate}`), which is for the office and for a quote staff send. Since 0.10 the automatic copy a visitor gets on submitting an estimate (`estimate_lead_customer`) put that wording, rate included, in its estimate line, and 0.11's designed HTML showed it in the estimate card too.

- **estimator**: the event snapshot carries the starter's public wording beside the quote's (`EstimateSnapshot.publicStarter`, filled from the estimate's own kept terms, only when `starter` is set). For a customer, about an estimate no quote has gone out for, `estimatorEmailVars` / `estimatorEmailParts` say the starter in those public words (what the price card showed), or say no starter sentence when the snapshot has none; the text part and the designed card follow. The office's new-lead notice, the quote page, the quote email and every later quote email keep the quote's wording, unchanged. `estimateStarter(…, "public")` is null for a stored public wording that names `{rate}` (the rules already refuse one). A host that writes its own customer emails from the snapshot should use `publicStarter` before a quote is sent.
- **estimator**: the inbox's preview line (the designed email's hidden preheader) of the quote, its follow-up, the thank-you and the office's quote notice writes the total with the same formatter, from the same quote, as the card's bold total ("Quote EST-2026-0001 for $5,000.00."), never from the text's `totalText` / `headline` variables, which had shown "$5000.00" in Gmail's preview while the card said "$5,000.00". The amount is the total alone (the card shows the tax).
- **create-app**: pins `@adminigloo/estimator` 0.11.0.
