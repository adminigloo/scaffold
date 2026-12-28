import { createSiteCheck, type HonestyInput } from "../check.js";
import { createSiteKnowledge } from "../knowledge.js";
import { PROFILE } from "./synthetic-site.js";

/** The made-up site's check and knowledge, built once for every suite. */
export const site = createSiteCheck(PROFILE);
export const knowledge = createSiteKnowledge(PROFILE);
export const ctx = knowledge.agentHonestyContext();
export const LINES = PROFILE.lines.texts;

export function check(reply: string, message = "Tell me about the shop.", extra: Partial<HonestyInput> = {}) {
  return site.checkAgentReply({ reply, message, visitorText: message, ...extra }, ctx);
}
