# @adminigloo/aeo

> **Part of the SEO & AEO bundle.** "Add SEO from the igloo" means all of `@adminigloo/seo`, `@adminigloo/seo-reports`, `@adminigloo/analytics` with `@adminigloo/audience`, the Search Console pull (not packaged yet) and the "SEO & AEO" admin report. See [docs/seo-bundle.md](../../docs/seo-bundle.md) before installing any one of them.

AI mentions, per company: for the questions your customers ask an AI assistant, does the answer name you? Asked with web search, read by code (named or not, the quote, the sources, the competitors), metered against each company's AI allowance, and trended week by week.

**Optional and paid.** This package asks AI assistants with web search, so every check costs money on a paid AI API. Install it only with the owner's explicit yes, the model, the cost in cents and a hard monthly cap. The free AEO signals (AI-assistant referrals, AI crawler reads, llms.txt, the audit's AEO score) come from the rest of the bundle.

## The screen

`<AiMentions>` on `@adminigloo/aeo/ui` is the drop-in page: who the business is, the questions, each one's last answer and its trend.

```tsx
import { AiMentions, createAiMentionsTransport } from "@adminigloo/aeo/ui";

<AiMentions transport={createAiMentionsTransport({ baseUrl: `/api/app/${company}/ai-mentions` })} exampleQuestion="wheelchair ramp rental Raleigh" />
```

| Prop | | |
| --- | --- | --- |
| `transport` | required | `createAiMentionsTransport({ baseUrl })` over your mounted handlers, or your own |
| `initial` | none | the overview already fetched on the server, so the first paint has it |
| `headingLevel` | 2 | `3` on a page whose own heading is the h2 |
| `exampleQuestion` | none | an example from the business's own trade, quoted on the empty screen ("Add one a customer might type, like “wheelchair ramp rental Raleigh”.") and shown in the Add box before anything is typed. Without it the screen says what a good question is: "what they'd search for, with their city." |
