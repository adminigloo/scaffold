# @adminigloo/assistant-widget

The assistant's screens. For the staff assistant: a launcher on every page (a floating button and a slide-over chat, full screen on a phone), and the owner's settings, talking to [`@adminigloo/assistant`](../assistant)'s company handler. For the public site assistant: an inline panel and a corner launcher under `./site`, talking to [`@adminigloo/site-assistant`](../site-assistant)'s route. React is its only peer; it carries its own styles and follows your page's light or dark theme.

## What each install gets you

| You install | You get |
| --- | --- |
| `@adminigloo/assistant-widget` | `AssistantLauncher` — the "Ask the assistant" button and the chat as a real dialog (focus moved in and kept there, Escape and the backdrop close it, focus goes back to the button; the page behind doesn't scroll; the conversation is kept while it's closed). `AssistantChat` — the chat on its own, for a page of its own: streamed answers with what it's looking up, **Stop**, starter questions (yours, then the business's own FAQ questions), history (your earlier conversations, to read or carry on), **safely rendered Markdown**, the **"ask before acting" card** ("Yes, do it" / "No", locked on the first click), and the month's allowance when it's used up. `renderMarkdown`, `safeLink`, the transport (`createAssistantTransport`) and the wire types. The headless core underneath: `useAssistantThread` and `sseThreadTransport`. |
| `@adminigloo/assistant-widget/site` | `SiteAssistantPanel` — the public chat, drawn in your page; `SiteAssistantLauncher` — the same as a corner card with expand and minimize; `useSiteAssistant`, `jsonThreadTransport` and `createSiteAssistantClient` for a site with its own look. Below. |
| `@adminigloo/assistant-widget/admin` | `AssistantSettings` — the owner's screen: about your business, answers to common questions (add, edit, remove), house rules, words you use, this month's AI use (questions and cents against the allowance, and when it starts again) and recent changes, in plain words. |
| `@adminigloo/assistant` | The handler the staff screens speak to. Required on your server; the widget never imports it. |
| `@adminigloo/site-assistant` | The route the public panel speaks to. Required on your server; the widget never imports it (the wire types are a checked copy). |

## Install

```bash
npm install @adminigloo/assistant-widget   # with @adminigloo/assistant on the server
```

(The `.npmrc` lines are the same as for [`@adminigloo/assistant`](../assistant#install).)

## Use

```tsx
import { AssistantLauncher } from "@adminigloo/assistant-widget";

<AssistantLauncher
  config={{
    baseUrl: `/api/app/${company.id}/assistant`,
    title: `${company.name}'s assistant`,
    settingsHref: "/app/assistant", // shown only to someone who may change the settings
  }}
/>;
```

```tsx
import { AssistantSettings } from "@adminigloo/assistant-widget/admin";

<AssistantSettings baseUrl={`/api/app/${company.id}/assistant`} />;
```

Both are client components (`"use client"` is on the bundle), so a server component can render them with plain props. 0.2's `config.chatUrl` / `config.confirmUrl` still work (no history or starters there).

## Ask before acting

A change the assistant offers is a card with **everything it will save, in full, as plain text** — "Yes, do it", **Change it** (edit any of it first) and "No". What is saved is what the person saw and confirmed. The buttons lock on the first click.

## Safe Markdown

Answers are rendered as the subset people see — paragraphs, headings, bullets, numbers, **bold**, *italic*, `code`, fenced code, and links — as React elements. **Never HTML**: `<script>` in an answer shows as text. A link is kept only to `http(s)`, `mailto:`, `tel:` or a path on your site; anything else (`javascript:`, `data:`) is shown as plain text, and links to other sites open in a new tab with no referrer. An answer the business saved (answered word for word, to everyone who asks) keeps only links to your own site's paths; any other address is shown as text.

## The public site assistant (`./site`)

A visitor's chat for a marketing site, speaking `@adminigloo/site-assistant`'s JSON wire: the browser sends the whole chat each turn, each earlier answer with the signature it came with, and the answer comes back whole, after the server's honesty check. Never streamed, on purpose: a streamed sentence can't be taken back. Nothing is stored in the browser, no one signs in, and no failure speaks of permission.

**On the server**, the route from [`@adminigloo/site-assistant`](../site-assistant#use) (the switch, secret, provider, limiter and ledger are yours; the package reads no environment):

```ts
// app/api/assistant/route.ts
import { createSiteAssistantRoute } from "@adminigloo/site-assistant/server";
import { deriveKey } from "@adminigloo/site-assistant/visitor";
import { PROFILE } from "@/assistant/profile";

const route = createSiteAssistantRoute({
  profile: PROFILE,
  secret: env.SESSION_SECRET ? deriveKey(env.SESSION_SECRET, "site-assistant:visitor:v1") : null,
  switchedOn: () => env.SITE_ASSISTANT_PUBLIC === "on",
  provider: anthropic ? createAnthropicProvider({ client: anthropic, model: "claude-sonnet-5" }) : null,
  rates: MODEL_RATES,
  limiter: failClosedLimiter,
  networkKey: (req) => networkKeyOf(req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "unknown"),
  reserve: ({ reserveMicros, model }) => reserveAiAllowance(db, { /* your tenant, operation and allowances */ model, reserveMicros }),
  settle: (id, outcome) => settleAiReservation(db, MODEL_RATES, id, outcome).then(() => undefined),
  cards: { call_times: proposeCallTimes },
});

export const POST = route.POST;
export const assistantAvailable = route.available; // draw the panel only when this is true
```

**In the page**, the panel in your own frame (a hero, a page of its own), with this page's starter questions:

```tsx
import { SiteAssistantPanel } from "@adminigloo/assistant-widget/site";

<SiteAssistantPanel
  endpoint="/api/assistant"
  starters={["What do you build?", "How does a first call work?"]}
  answersPerChat={6}   // the route's limits.answersPerChat, for the "answers left" note
  maxChars={500}       // the route's limits.maxMessageChars
  copy={{ title: "Ask about our work", intro: "An AI assistant that answers from this site's pages. Each answer is checked against them before it's shown." }}
/>;
```

Or the launcher on every page:

```tsx
import { SiteAssistantLauncher } from "@adminigloo/assistant-widget/site";

<SiteAssistantLauncher endpoint="/api/assistant" label="Ask a question" starters={["What do you build?"]} />;
```

What the panel does, and why:

- **Plain text with the server's links.** An answer is paragraphs, nothing else (no Markdown is rendered: the server already checked the words). The links the server named are chips under the answer; an external one opens in a new tab with a screen-reader note. A link that isn't `http(s)`, `mailto:`, `tel:` or a path is shown as text.
- **A card slot.** The server's card (open first-call times, built by your booking code) is drawn by your `renderCard(card, context)`, or by the built-in `CallTimesCard` in the visitor's time zone and locale (`locale`, default the browser's) with one link to where they book.
- **Booking in the card (0.5).** When the server's card carries `booking: { typeKey }` and you pass `renderBooking`, the built-in card draws your booking UI under its title in place of the list and the link. This package has no booking code of its own; with `@adminigloo/booking-widget`'s `<QuickBook>`:

  ```tsx
  <SiteAssistantPanel
    endpoint="/api/assistant"
    renderBooking={(card, ctx) => (
      <QuickBook
        baseUrl="/api/booking"              // your own booking route: never one from the answer
        typeKey={card.booking.typeKey}
        times={card.times}
        fallbackHref={ctx.bookHref ?? "/book"}
        readOnly={!ctx.newest}
        booked={ctx.booked}
        onBooked={ctx.onBooked}
        onStatus={ctx.announce}
        theme={ctx.theme}
        locale={ctx.locale}
      />
    )}
  />
  ```

  The context (`SiteAssistantCardContext`) is the panel's, kept across turns: `newest` (only the chat's newest card may hold a time; an older one turns read-only and gives its hold back), `booked` (a booking made in this panel, `{ start, manageUrl }`, so later cards show it instead of new times), `onBooked` (the panel keeps only the start and the manage link, in memory, for the page's life), `announce` (the panel's live region, outside the log, which is marked busy while a question is out), `bookHref` (the card's booking page, checked like every link), `theme` (the panel's, so the card can't turn dark inside a light panel) and `locale`. **Start a new chat** after a booking keeps a note of it, "You're booked for …" with **Manage or move it**, instead of wiping the confirmation. Nothing typed into the card is ever in a chat request: the browser posts it to your booking route only.
- **A field in the log stays in view on a phone.** When the keyboard opens on a card's field, the log no longer jumps to its end; the focused field is scrolled into the visible part of the log instead (`revealInLog`).
- **Starters dock above the question box** and each hides once asked, so a long answer never pushes them off a phone screen. `startersPlacement="log"` puts them in the empty log instead. **Follow-up chips** appear when the server sends a `followUps` list with an answer, and nothing appears when it doesn't. `empty` shows something before the first question (a recorded example, say), never sent.
- **Answers left, and the end.** The note under the box counts down (`answersPerChat`, or read off the first answer); at zero the chat says so, the box closes, and focus moves to **Start a new chat**. **Copy chat** puts the transcript on the clipboard.
- **A visitor's failures.** Each code has a tone — busy (the wait until you may try again, in a visitor's words: seconds under a minute, else "in about 3 minutes", "in about 2 hours", "tomorrow"; it sits beside the sentence, outside the alert, and is said once, then once more when Retry is ready), resting (the assistant's limits are spent), too long, off, trouble — the server's own sentence (else `PUBLIC_ERROR_COPY`'s), and **Retry** where sending again can help; the question goes back into the box, after a failed Retry too. A send with no answer for 30 seconds says "No response yet" and offers Retry (`watchdogMs`).
- **Nothing takes focus on load**; the box is focused only when the visitor acts (a starter, a follow-up, Start a new chat) or the host asks (`autoFocus`, for a dialog they just opened). A screen-reader-only live region reads each answer, a repeated one too, and each message in the log names its speaker for a screen reader. Under `prefers-reduced-motion` nothing moves. On a phone the visible viewport is tracked so the box stays above the keyboard.
- **The launcher** is a corner card (400 × 680 at most) with **expand** (640 wide, 90 % tall), **minimize** (a pill at the corner that keeps the chat, named by its visible words) and close; full screen under 640 px; not modal (a visitor keeps the page), Escape closes, focus returns to the button; reopening an ended chat puts focus on **Start a new chat**.
- Every word is in `copy` (`SiteAssistantCopy`), overridable; American spelling.

**Your own look.** A site with its own chat (a full-page one with its own bubbles and bars, say) keeps its screens and uses the core: `useSiteAssistant({ endpoint })` returns the thread (`messages` with each answer's `links`, `card`, `followUps` and `answersLeft`; `busy`; `error` with `tone`, `retryIn`, `canRetry`, `retryable`; `answersLeft`; `ended`; `followUps`; `send`, `retry`, `reset`, `transcript()`). Under it, `useAssistantThread(transport, options)` takes any `ThreadTransport` — `jsonThreadTransport(createSiteAssistantClient({ endpoint }))` for this wire, `sseThreadTransport(createAssistantTransport(config))` for the staff stream — and `useVisualViewport(ref)` writes the visible viewport's height for your styles.

## Theming

Light or dark is decided the way your page decided it (a `data-theme` on an ancestor, a `dark` class, `color-scheme`, the background it sits on, then the OS) and follows a theme switch live. `theme: "light" | "dark"` forces one. Every colour is a `--aia-*` custom property at zero specificity, so `.aia-root { --aia-accent: #7c3aed }` re-themes it; every text pair passes WCAG AA in both themes. On a phone (under 640 px) the chat is full screen and every control is at least 44 px tall.

## Upgrading from 0.2

Nothing to change: `AssistantChat` with `chatUrl`/`confirmUrl` behaves as before, with Markdown, Stop and the new card. To get history, starters and the allowance, mount `@adminigloo/assistant` 0.9's `createAssistantHandlers` and pass its mount as `config.baseUrl`; put `AssistantLauncher` where you want the button.

## Not included

- Voice, file uploads and images in the chat.
- A conversation shared between people: each person's conversations are their own.
- Editing the assistant's personality sections: that's the site's own editor (create-app's /admin/assistant); a company owner writes the profile, answers, rules and words.
