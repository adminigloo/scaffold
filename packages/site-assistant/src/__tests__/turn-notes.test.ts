import { describe, expect, it } from "vitest";
import { STYLE_NOTE, createSiteKnowledge } from "../knowledge.js";
import type { SiteProfile } from "../profile.js";
import type { SitePage } from "../site-page.js";
import { voiceKitDump } from "../test.js";
import { knowledge } from "./harness.js";
import { PAGES, PROFILE } from "./synthetic-site.js";

/**
 * THE SITE'S OWN TURN NOTES (0.4, profile.prompt.turnNotes): a line of the site's own beside the visitor's last
 * message, after the package's notes, in what withTurnNotes builds and so in buildRequest, the route and the voice
 * kit. The note here is a made-up one about pages pointed to earlier in the chat.
 */

const seen: { content: string; earlier: readonly string[]; pages: readonly SitePage[] }[] = [];
const POINTED = /\/(?:services|about)\b/;
const NOTED: SiteProfile<boolean> = {
  ...PROFILE,
  prompt: {
    ...PROFILE.prompt,
    turnNotes: (content, earlier, pages) => {
      seen.push({ content, earlier, pages });
      return earlier.some((answer) => POINTED.test(answer)) ? ["(Style: an earlier answer already pointed to a page; don't point there again unless they ask where to go.)"] : [];
    },
  },
};
const noted = createSiteKnowledge(NOTED);
const NOTE = "(Style: an earlier answer already pointed to a page; don't point there again unless they ask where to go.)";

describe("the site's own notes beside the visitor's last message", () => {
  it("come last, each on its own line, after the package's notes", () => {
    const earlier = ["The work at /services is what the shop does."];
    const base = knowledge.withTurnNotes("Do you fix drains?", earlier);
    expect(noted.withTurnNotes("Do you fix drains?", earlier)).toBe(`${base}\n${NOTE}`);
    expect(base.startsWith(`Do you fix drains?\n\n${STYLE_NOTE}`)).toBe(true);
  });

  it("an empty list adds nothing, byte for byte", () => {
    for (const [message, earlier] of [
      ["Do you fix drains?", []],
      ["Can I email you instead?", ["A first call at /book is where you'd talk it through."]],
      ["How big a tank for four showers?", []],
    ] as const) {
      expect(noted.withTurnNotes(message, earlier)).toBe(knowledge.withTurnNotes(message, earlier));
    }
  });

  it("an empty note is no line", () => {
    const blank = createSiteKnowledge({ ...PROFILE, prompt: { ...PROFILE.prompt, turnNotes: () => ["", NOTE, ""] } });
    expect(blank.withTurnNotes("Hi", [])).toBe(`${knowledge.withTurnNotes("Hi", [])}\n${NOTE}`);
  });

  it("the hook reads the message, the earlier answers and the pages the notes are read against: a frozen copy, or the live ones", () => {
    seen.length = 0;
    const frozen = PAGES.slice(0, 2);
    noted.withTurnNotes("Do you fix drains?", ["First."], frozen);
    expect(seen.at(-1)).toEqual({ content: "Do you fix drains?", earlier: ["First."], pages: frozen });
    noted.withTurnNotes("Do you fix drains?", []);
    expect(seen.at(-1)!.pages).toEqual(noted.agentPages());
  });

  it("buildRequest puts them on the last message only, after the English note on a Spanish one", () => {
    const messages = [
      { role: "user" as const, content: "What do you fix?" },
      { role: "assistant" as const, content: "Leaks and heaters; /services has the list." },
      { role: "user" as const, content: "¿Y los desagües?" },
    ];
    const request = noted.buildRequest(messages, { model: "claude-sonnet-5" });
    expect(request.messages[0]!.content).toBe("What do you fix?");
    expect(request.messages.at(-1)!.content).toBe(noted.withTurnNotes("¿Y los desagües?\n\n(Answer in English.)", ["Leaks and heaters; /services has the list."]));
    expect(request.messages.at(-1)!.content.endsWith(`\n${NOTE}`)).toBe(true);
    const plain = knowledge.buildRequest(messages, { model: "claude-sonnet-5" });
    expect(request.system).toEqual(plain.system);
    expect(request.messages.at(-1)!.content).toBe(`${plain.messages.at(-1)!.content}\n${NOTE}`);
  });

  it("the voice kit's dump builds each case with them, when it's given the site's withTurnNotes", () => {
    const always = createSiteKnowledge({ ...PROFILE, prompt: { ...PROFILE.prompt, turnNotes: () => [NOTE] } });
    const site = { name: "Bramblewick Plumbing", bookingPath: "/book" };
    const dump = (withTurnNotes: (content: string, earlier: readonly string[]) => string) =>
      Object.values(voiceKitDump({ system: always.agentSystemPrompt(), site, withTurnNotes }).files).join("\n");
    expect(dump((content, earlier) => always.withTurnNotes(content, earlier))).toContain(NOTE);
    expect(dump((content, earlier) => knowledge.withTurnNotes(content, earlier))).not.toContain(NOTE);
  });
});
