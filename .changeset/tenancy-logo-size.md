---
"@adminigloo/tenancy": patch
---

The logo's own size is recorded on upload, so an email can draw it at the right size.

- **`setLogo`** reads the uploaded PNG, JPEG or WebP's width and height from its header (headers only, every offset bounds-checked; a header it can't read keeps no size, and the logo is saved all the same) and keeps them with the logo (`branding.logoWidth`, `branding.logoHeight`). A new logo replaces the old one's size; `removeLogo` clears it.
- **`companyProfile`** returns `logoWidth` and `logoHeight` (null without a logo, or for one uploaded before this release: upload it again to record them). `company: (id) => tenancy.companyProfile(id)` hands them to the estimator as they are, and its quote emails (estimator 0.11, comms 0.7) write the size they draw the logo at, which Outlook for Windows needs.

No migration (the size lives in the `branding` JSON beside the logo's URL), and nothing else changes.
