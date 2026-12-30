---
"@adminigloo/site-assistant": minor
---

**A card the page can book from.** `CallTimesCardWire` gains an optional `booking?: { typeKey: string }` (inside `WIRE:BEGIN/END`): when the app's card builder sets it, the panel can book one of the card's times in place (`@adminigloo/assistant-widget`'s `renderBooking` with `@adminigloo/booking-widget`'s `<QuickBook>`). Only the type's key rides on the wire. Where the booking API is, and so where a visitor's name and email are posted, is the page's own to know, never an answer's. The route passes the card through as the app built it; a card without `booking` is byte for byte the 0.2 card.

Nothing else moves: `check.ts`, `capabilities.ts`, the prompt and the route are unchanged, so the model is asked exactly what it was. The signature still covers the reply's text only, and a chat request carrying a card (or anything but `role`, `content` and `sig` on a message) is still refused as `bad_request`, so nothing typed into a card can reach the chat. The README's "Not included" says how the pieces fit.
