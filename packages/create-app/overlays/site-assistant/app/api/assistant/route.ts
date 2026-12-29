import { createSiteAssistantRoute } from "__SCOPE__/site-assistant/server";
import { siteAssistantConfig } from "@/server/site-assistant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * THE PUBLIC SITE ASSISTANT: POST /api/assistant, one JSON answer, on
 * __SCOPE__/site-assistant's route. Anyone may ask, with no sign-in, so the
 * package runs every step that costs nothing before every step that costs
 * money, each failing closed: the switch, a model, a price and a signing key
 * (any missing is a 503 before anything is read); a cross-site or non-JSON
 * request refused; the visitor by a signed httpOnly cookie; four rate limits
 * (per visitor and per network, a minute and a day); the bounded body and
 * the signed history; the answer's worst case BOOKED in ai_usage; one model
 * call, never streamed to the browser; the reply CHECKED against this site's
 * pages before anyone reads it; the checked words signed as the history.
 *
 * NOT STREAMED, on purpose: the check needs the whole reply before a word of
 * it is shown, and a streamed sentence can't be taken back.
 *
 * Everything this site chooses (the switch, the key, the model, the caps, the
 * ledger, the card) is in src/server/site-assistant.ts; what it knows and
 * says is src/assistant/. The launcher speaks this route's wire
 * (__SCOPE__/assistant-widget/site).
 */
const route = createSiteAssistantRoute(siteAssistantConfig());

export const POST = route.POST;
