import { describe, expect, it } from "vitest";
import { MAX_OUTPUT_TOKENS, STYLE_NOTE, buildRequest, modelOptionsFor } from "../knowledge.js";
import type { SitePage } from "../site-page.js";
import { knowledge } from "./harness.js";
import { EMAIL, PAGES, PHONE, PROFILE } from "./synthetic-site.js";

/** What the assistant knows: the site's own pages, the prompt built from them, and the context the check reads. */
describe("the pages the assistant reads", () => {
  it("leaves out the profile's left-out paths and keeps the rest in the site's order", () => {
    const paths = knowledge.agentPages().map((page) => page.path);
    expect(paths).toEqual(["/", "/services", "/about", "/book", "/tank-sizer"]);
  });

  it("reads a summary-only section by its summary alone", () => {
    const prompt = knowledge.agentSystemPrompt();
    expect(prompt).toContain("## /tank-sizer (Tank Sizer)");
    expect(prompt).toContain("suggests a water heater size; it never gives a price");
    expect(prompt).not.toContain("It costs nothing to use and gives no price");
  });

  it("takes the shop's own phone and email out of every page's words", () => {
    const prompt = knowledge.agentSystemPrompt();
    expect(prompt).not.toContain(PHONE);
    expect(prompt).not.toContain(EMAIL);
    expect(prompt).toContain("You can reach the shop by email.");
    expect(prompt).toContain("Pick a first-call time that suits you and confirm it here.");
  });
});

describe("the system prompt", () => {
  const prompt = knowledge.agentSystemPrompt();

  it("is the persona, the rules, the capability list, the pages heading, the facts, the layout, then the pages, in that order", () => {
    const at = (text: string) => {
      const index = prompt.indexOf(text);
      expect(index, text).toBeGreaterThanOrEqual(0);
      return index;
    };
    const order = [
      at("WHO YOU ARE"),
      at("HOW TO ANSWER"),
      at("WHAT YOU CAN DO"),
      at("WHAT YOU NEVER DO"),
      // The heading itself, not the rules' mention of it.
      at("\nTHE SITE'S PAGES\n## About the shop"),
      at("## How the site is laid out"),
      at("## / (Home)"),
      at("## /services (Services)"),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("says the layout only for the paths among the pages read", () => {
    expect(prompt).toContain("/services lists what the shop does");
    const without = knowledge.agentSystemPrompt(PAGES.filter((page) => page.path !== "/services" && page.path !== "/privacy"));
    expect(without).not.toContain("/services lists what the shop does");
    expect(without).toContain("The shop's phone and email are listed on /book and /about");
  });

  it("the rules text the leak check reads is the rules block and the never list, nothing else", () => {
    const rules = knowledge.agentRules();
    expect(rules.startsWith(PROFILE.prompt.rules)).toBe(true);
    expect(rules).toContain("- Book, hold, move or confirm a call, or say one is booked.");
    expect(rules).not.toContain("WHO YOU ARE");
    expect(rules).not.toContain("## About the shop");
  });
});

describe("the context the check reads", () => {
  const ctx = knowledge.agentHonestyContext();

  it("names every page by its title, Home for the root, and the live sites by host", () => {
    expect(ctx.pages.get("/")).toBe("Home");
    expect(ctx.pages.get("/services")).toBe("Services");
    expect(ctx.pages.has("/privacy")).toBe(false);
    expect(ctx.plainPaths.has("/privacy")).toBe(true);
    expect(ctx.sites.get("tanksizer.app")).toBe("Tank Sizer ↗");
    expect(ctx.siteContacts).toEqual([PHONE, EMAIL]);
  });

  it("allows only the numbers the model was shown: the pages' own, never the phone's digits or a summary-only body's", () => {
    expect([...ctx.numbers]).toEqual(expect.arrayContaining(["40", "50", "20"]));
    expect(ctx.numbers.has("0199")).toBe(false);
    expect(ctx.numbers.has("555")).toBe(false);
  });

  it("reads the pages it's given instead of the live ones", () => {
    const frozen: SitePage[] = [{ path: "/", title: "Home", summary: "A page with the number 777 in it." }];
    const other = knowledge.agentHonestyContext(frozen);
    expect(other.numbers.has("777")).toBe(true);
    expect(other.pages.has("/services")).toBe(false);
  });
});

describe("the notes beside the visitor's message", () => {
  it("always the style note; the booking note once an earlier answer linked the booking page; the contact note when asked where to write", () => {
    const plain = knowledge.withTurnNotes("What do you fix?", []);
    expect(plain.startsWith("What do you fix?\n\n")).toBe(true);
    expect(plain).toContain(STYLE_NOTE);
    expect(plain).not.toContain(knowledge.BOOK_NOTE);
    expect(plain).not.toContain(knowledge.CONTACT_NOTE);

    expect(knowledge.withTurnNotes("And drains?", ["Book a first call at /book."])).toContain(knowledge.BOOK_NOTE);
    // The booking page itself, not a page under it.
    expect(knowledge.withTurnNotes("And drains?", ["See /book/anything."])).not.toContain(knowledge.BOOK_NOTE);
    expect(knowledge.withTurnNotes("Can I email you instead?", [])).toContain(PROFILE.prompt.contactNote);
  });

  it("brings the site's own lines that share weighty words with the message, with their pages", () => {
    const lines = knowledge.siteLinesFor("Do you do tankless water heaters where the gas line allows?");
    expect(lines.length).toBeGreaterThan(0);
    expect(lines[0]).toMatchObject({ path: "/services" });
    expect(lines[0]!.text).toContain("tankless heaters where the gas line allows");
    expect(knowledge.siteLinesFor("hello")).toEqual([]);
    const note = knowledge.withTurnNotes("Do you do tankless water heaters where the gas line allows?", []);
    expect(note).toContain("(Lines on this site that may answer it:");
    expect(note).toContain("(/services)");
  });

  it("looks the lines up in the pages it's given", () => {
    // Enough other lines that the matching words weigh something (a word in one line of many is a rare word).
    const frozen: SitePage[] = [
      {
        path: "/other",
        title: "Other",
        summary: "x",
        body: [
          "Tankless water heaters where the gas line allows are fitted by the other crew.",
          "The other crew also paints fences and mends garden gates in the spring.",
          "Gutters are cleared every autumn before the leaves come down in earnest.",
          "A dripping tap is usually a worn washer, and the washer is the cheap part.",
          "The van carries most parts, so a second visit is the exception.",
          "Payment is by card or transfer once the job is signed off by the customer.",
          "The office answers the phone in the mornings and reads email all day.",
        ].join(" "),
      },
    ];
    const lines = knowledge.siteLinesFor("Do you do tankless water heaters where the gas line allows?", 3, frozen);
    expect(lines.map((line) => line.path)).toEqual(["/other"]);
    expect(lines[0]!.text).toBe("Tankless water heaters where the gas line allows are fitted by the other crew.");
  });
});

describe("the request for one answer", () => {
  const system = "THE RULES AND THE PAGES";
  const ask = (messages: { role: "user" | "assistant"; content: string }[], model = "claude-sonnet-5") => knowledge.buildRequest(messages, { model, system });

  it("sends the rules and pages as the cached prefix, a 400-token ceiling, and thinking off on Sonnet 5", () => {
    const request = ask([{ role: "user", content: "What do you fix?" }]);
    expect(request.model).toBe("claude-sonnet-5");
    expect(request.max_tokens).toBe(MAX_OUTPUT_TOKENS);
    expect(MAX_OUTPUT_TOKENS).toBe(400);
    expect(request.thinking).toEqual({ type: "disabled" });
    expect(request.system).toEqual([{ type: "text", text: system, cache_control: { type: "ephemeral" } }]);
    // Haiku doesn't think, and nothing sends a temperature.
    expect(modelOptionsFor("claude-haiku-4-5")).toEqual({});
    expect(modelOptionsFor("claude-opus-5")).toEqual({ thinking: { type: "disabled" } });
    expect(ask([{ role: "user", content: "hi" }], "claude-haiku-4-5")).not.toHaveProperty("thinking");
    expect(request).not.toHaveProperty("temperature");
  });

  it("puts the notes on the visitor's last message only, after \"(Answer in English.)\" when it isn't English", () => {
    const earlier = { role: "assistant" as const, content: "The shop fixes leaks." };
    const request = ask([{ role: "user", content: "Hola" }, earlier, { role: "user", content: "¿Cuánto cuesta un calentador de agua para mi casa?" }]);
    expect(request.messages[0]).toEqual({ role: "user", content: "Hola" });
    expect(request.messages[1]).toEqual(earlier);
    const last = request.messages[2]!.content;
    expect(last.startsWith("¿Cuánto cuesta un calentador de agua para mi casa?\n\n(Answer in English.)\n\n")).toBe(true);
    expect(last).toContain(STYLE_NOTE);
    expect(last.indexOf("(Answer in English.)")).toBeLessThan(last.indexOf(STYLE_NOTE));
    expect(ask([{ role: "user", content: "How much is a heater?" }]).messages[0]!.content).not.toContain("(Answer in English.)");
  });

  it("defaults the system prompt to the site's, built from the pages given", () => {
    const request = knowledge.buildRequest([{ role: "user", content: "hi" }], { model: "claude-sonnet-5" });
    expect(request.system[0]!.text).toBe(knowledge.agentSystemPrompt());
    const frozen: SitePage[] = [{ path: "/", title: "Home", summary: "Only this." }];
    expect(knowledge.buildRequest([{ role: "user", content: "hi" }], { model: "claude-sonnet-5", pages: frozen }).system[0]!.text).toBe(knowledge.agentSystemPrompt(frozen));
  });

  it("the standalone builder takes any site's withTurnNotes", () => {
    const request = buildRequest([{ role: "user", content: "hi" }], { model: "m", system: "s", withTurnNotes: (content) => `${content} + notes` });
    expect(request.messages).toEqual([{ role: "user", content: "hi + notes" }]);
    expect(request).not.toHaveProperty("thinking");
  });
});
