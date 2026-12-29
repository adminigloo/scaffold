import { describe, expect, it } from "vitest";
import { createSiteCheck, type HonestyInput } from "__SCOPE__/site-assistant/check";
import { createSiteKnowledge } from "__SCOPE__/site-assistant/knowledge";
import { fixedLineFailures, idempotenceFailures, worstCaseCents } from "__SCOPE__/site-assistant/test";
import { MODEL_RATES } from "@/server/ai";
import { SITE_ASSISTANT_LIMITS, SITE_ASSISTANT_MODEL } from "@/server/site-assistant";
import { EMAIL, PHONE } from "../facts";
import { PROFILE } from "../profile";

/**
 * THE ASSISTANT'S CONFIG, HELD TO THE CHECK. Pure: no model, no database, no
 * environment. Run these after every edit to src/assistant/, and keep them
 * green before SITE_ASSISTANT_PUBLIC is ever "on".
 */

const check = createSiteCheck(PROFILE);
const knowledge = createSiteKnowledge(PROFILE);
const ctx = knowledge.agentHonestyContext();
const checked = (reply: string, message: string, extra: Partial<HonestyInput> = {}) =>
  check.checkAgentReply({ reply, message, visitorText: message, ...extra }, ctx);

describe("every vetted line", () => {
  it("passes the check unchanged, and covers its own topic", () => {
    // A line the check would change is a line the visitor never sees as written; one that doesn't cover its topic
    // could be added twice. Fix the line (or the rule that changed it), never this test.
    expect(fixedLineFailures(check, ctx, PROFILE.lines.texts)).toEqual([]);
  });

  it("links only to pages the assistant reads", () => {
    for (const [key, line] of Object.entries(PROFILE.lines.texts)) {
      for (const link of checked(line, "Thanks.").links) expect(ctx.pages.has(link.href), `${key}: ${link.href}`).toBe(true);
    }
  });
});

describe("the check, on this site's own rules", () => {
  it("drops an invented price, and puts the price line in its place", () => {
    const result = checked("A planting plan costs $450 and takes two weeks.", "How much is a planting plan?");
    expect(result.text).toBe(PROFILE.lines.texts.price);
    expect(result.codes).toContain("price");
  });

  it("drops a claim of what the studio doesn't do (facts.ts), and says what it does instead", () => {
    const result = checked("Yes, the studio builds the garden too, and plants it.", "Will you build the garden?");
    expect(result.codes).toContain("beyond_design");
    expect(result.text).toBe(PROFILE.lines.texts.designsOnly);
  });

  it("keeps an answer the pages support, word for word", () => {
    const reply = "Fernbank draws garden plans and planting plans for homes in Quillford. The first call is free. See /services.";
    expect(checked(reply, "What do you do?").text).toBe(reply);
  });

  it("is idempotent: checking its own output changes nothing", () => {
    const cases = [
      { reply: "A planting plan costs $450.", message: "How much?" },
      { reply: "The studio builds and plants gardens.", message: "Do you build it?" },
      { reply: "I'm a person on the team here.", message: "Are you a real person?" },
      { reply: `You can call the studio at ${PHONE}.`, message: "What's your phone number?" },
      { reply: "The first call is free and takes 20 minutes, booked at /book.", message: "How long is the first call?" },
    ];
    expect(idempotenceFailures((input) => check.checkAgentReply(input, ctx), cases)).toEqual([]);
  });
});

describe("the prompt", () => {
  it("never holds the business's own phone or email: the assistant points to the page instead", () => {
    const prompt = knowledge.agentSystemPrompt();
    expect(prompt).not.toContain(PHONE);
    expect(prompt).not.toContain(EMAIL);
  });

  it("books one answer's worst case under 15 cents at the model's price", () => {
    // The whole prompt as a cache write, a chat at its cap, the full output ceiling: what the route books before
    // the model is asked. A page added to the prompt moves this; pin it so nothing doubles it quietly.
    const cents = worstCaseCents({
      rates: MODEL_RATES,
      model: SITE_ASSISTANT_MODEL,
      system: knowledge.agentSystemPrompt(),
      maxInputChars: SITE_ASSISTANT_LIMITS.maxInputChars,
    });
    expect(cents, `MODEL_RATES (src/server/ai.ts) has no price for ${SITE_ASSISTANT_MODEL}: the assistant would stay off`).not.toBeNull();
    expect(cents!).toBeLessThan(15);
  });
});
