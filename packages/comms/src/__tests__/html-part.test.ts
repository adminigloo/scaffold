import { describe, expect, it } from "vitest";
import {
  commsTemplates,
  commsScheduled,
  type EmailHtmlContext,
  type OutboundEmail,
  type OutboundSms,
  plainTextToEmailHtml,
  runDueMessages,
  sendNow,
} from "../index.js";
import { createFakeDb } from "./fake-db.js";

/**
 * 0.7: a send may build its own HTML part (`SendInput.html`, and `html` from
 * `beforeSend` for a queued one). The plain text, the subject and the log
 * stay the template's; any failure falls back to 0.6's escaped paragraphs.
 */

const T = "t1";
const NOW = new Date("2026-09-23T15:00:00Z");

function setup() {
  const fake = createFakeDb();
  fake.seed(commsTemplates, [
    { tenantId: T, key: "quote", channel: "email", subject: "Your quote {{number}}", body: "Hi {{name}},\n\nSee it here: {{url}}" },
    { tenantId: T, key: "text", channel: "sms", subject: null, body: "Hi {{name}}" },
  ]);
  const emails: OutboundEmail[] = [];
  const texts: OutboundSms[] = [];
  const senders = {
    email: async (m: OutboundEmail) => {
      emails.push(m);
      return { id: `em_${emails.length}` };
    },
    sms: async (m: OutboundSms) => {
      texts.push(m);
      return { sid: "SM_1" };
    },
    smsCompliance: { senderName: "Acme Glass" },
  };
  return { ...fake, emails, texts, senders };
}

const vars = { name: "Jordan", number: "Q-1", url: "https://acme.test/q/abc" };
const TEXT = "Hi Jordan,\n\nSee it here: https://acme.test/q/abc";

describe("sendNow with an html renderer", () => {
  it("is told the template as stored, the subject and the text as sent, and its HTML goes out", async () => {
    const s = setup();
    const seen: EmailHtmlContext[] = [];
    const row = await sendNow(
      s.db,
      {
        tenantId: T,
        to: "jordan@example.test",
        templateKey: "quote",
        vars,
        html: (context) => {
          seen.push(context);
          return "<!DOCTYPE html><p>designed</p>";
        },
      },
      s.senders,
    );
    expect(seen).toEqual([
      {
        tenantId: T,
        templateKey: "quote",
        template: { subject: "Your quote {{number}}", body: "Hi {{name}},\n\nSee it here: {{url}}" },
        subject: "Your quote Q-1",
        text: TEXT,
        vars,
      },
    ]);
    expect(s.emails[0]).toMatchObject({ subject: "Your quote Q-1", body: TEXT, html: "<!DOCTYPE html><p>designed</p>" });
    // The log keeps the text, never the HTML.
    expect(row).toMatchObject({ status: "sent", body: TEXT, subject: "Your quote Q-1" });
    expect(JSON.stringify(row)).not.toContain("designed");
  });

  it("null, an empty string or a throw: the escaped paragraphs, and the email still goes", async () => {
    for (const html of [() => null, () => "   ", () => undefined, () => { throw new Error("layout broke"); }]) {
      const s = setup();
      const row = await sendNow(s.db, { tenantId: T, to: "jordan@example.test", templateKey: "quote", vars, html }, s.senders);
      expect(row.status).toBe("sent");
      expect(s.emails[0]!.html).toBe(plainTextToEmailHtml(TEXT));
    }
  });

  it("without one: as before 0.7", async () => {
    const s = setup();
    await sendNow(s.db, { tenantId: T, to: "jordan@example.test", templateKey: "quote", vars }, s.senders);
    expect(s.emails[0]!.html).toBe(plainTextToEmailHtml(TEXT));
  });

  it("a text message ignores it", async () => {
    const s = setup();
    let called = false;
    await sendNow(s.db, { tenantId: T, to: "(801) 555-1234", templateKey: "text", vars, html: () => ((called = true), "<p>x</p>") }, s.senders);
    expect(called).toBe(false);
    expect(s.texts).toHaveLength(1);
  });
});

describe("runDueMessages: beforeSend may hand back an html renderer", () => {
  it("a queued email goes with the HTML beforeSend built, at send time", async () => {
    const s = setup();
    s.seed(commsScheduled, [{ tenantId: T, channel: "email", toAddress: "jordan@example.test", templateKey: "quote", vars: { name: "Jordan" }, sendAt: new Date(NOW.getTime() - 60_000) }]);
    const result = await runDueMessages(s.db, s.senders, {
      now: NOW,
      beforeSend: () => ({ vars: { number: "Q-1", url: "https://acme.test/q/abc" }, html: (context) => `<p>${context.subject}</p>` }),
    });
    expect(result.sent).toBe(1);
    expect(s.emails[0]).toMatchObject({ body: TEXT, html: "<p>Your quote Q-1</p>" });
  });

  it("the renderer is told the vars as they finally went: the queued ones, beforeSend's over them, a host's wrapper after", async () => {
    const s = setup();
    s.seed(commsScheduled, [{ tenantId: T, channel: "email", toAddress: "jordan@example.test", templateKey: "quote", vars: { name: "Jordan", number: "EST-1" }, sendAt: new Date(NOW.getTime() - 60_000) }]);
    // What the feature's beforeSend built, its HTML renderer closing over its own copy of the number.
    const feature = () => ({ vars: { number: "EST-1", url: "https://acme.test/q/abc" }, html: (context: EmailHtmlContext) => `<p>${String(context.vars.number)}</p>` });
    // A host that shows its numbers differently maps the words on the way out (as a dealer's "Q-" over the kit's "EST-").
    const shown = <D extends { vars?: Record<string, string> }>(decision: D): D => ({ ...decision, vars: Object.fromEntries(Object.entries(decision.vars ?? {}).map(([k, v]) => [k, v.replace(/^EST-/, "Q-")])) });
    await runDueMessages(s.db, s.senders, { now: NOW, beforeSend: () => shown(feature()) });
    expect(s.emails[0]).toMatchObject({ subject: "Your quote Q-1", html: "<p>Q-1</p>" });
  });

  it("a beforeSend without one: the escaped paragraphs", async () => {
    const s = setup();
    s.seed(commsScheduled, [{ tenantId: T, channel: "email", toAddress: "jordan@example.test", templateKey: "quote", vars, sendAt: new Date(NOW.getTime() - 60_000) }]);
    await runDueMessages(s.db, s.senders, { now: NOW, beforeSend: () => "send" });
    expect(s.emails[0]!.html).toBe(plainTextToEmailHtml(TEXT));
  });
});
