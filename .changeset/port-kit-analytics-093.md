---
"@adminigloo/analytics": patch
"@adminigloo/create-app": patch
---

marketing-pro fixes from the private kit's 0.9.1–0.9.3:

- **Ad link tags:** double-encoded ones ("Utah+Deck+-+...", "Advantage%2B") are stored as their names. Some in-app browsers send them that way.
- **Server-safe helpers:** AD_TAG_FIELDS and the ad-tag validators now come from `./server-conversions`. `./ads` is a client entry.
- **Meta pixel:** automatic setup is off (`autoConfig` false).
- **Meta Conversions API:**
  - every send needs `sourceUrl` and always carries the visitor's user agent;
  - the IP address and hashed email stay behind `sendHashedEmail`;
  - the token travels in the POST body;
  - Graph API v25.0.
- **GA4 server copy:** sent only for a purchase with a transaction id, or when `webhookOnly` is set, so it never double counts the browser's own copy.
- **Consent:** `<AdTags>` records its automatic US allow in the `kit_ads_auto` cookie. `adRequestFacts` treats only that cookie or an explicit "granted" as allowed. List `kit_ads_auto` in your privacy page's cookie list.
- **Ad tag IDs:** `getAdTagIds` falls back to env only for the platform's own site tenant, or with `envFallback: true`.
- **Exports:** `./ad-platforms` is a real export now.
- **Manual ad spend:** a date that doesn't exist on the calendar ("2027-02-30") is refused.
- **create-app conversion route:** it accepts only `{kind, eventId}`, looks up a real paid order, and refuses sign_up/lead. A lead's server copy belongs in the sign-up server action.
- **Doctor:** it reads the privacy page.
