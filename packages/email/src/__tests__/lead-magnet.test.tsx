import { describe, expect, it } from "vitest";
import { leadMagnetPlainText, renderLeadMagnetEmail, renderLeadMagnetHtml, type LeadMagnetEmailProps } from "../emails.js";

/**
 * The lead-magnet / welcome email. The assertions worth having: the postal
 * footer and the unsubscribe link are in BOTH bodies (never conditional on
 * anything the caller passes — they're required props), the
 * `List-Unsubscribe` headers come back from `renderLeadMagnetEmail` itself,
 * and a resource label can't become markup.
 */

const BASE: LeadMagnetEmailProps = {
  subject: "Your planning checklist",
  headline: "Your planning checklist",
  intro: "Here's what you asked for.",
  resources: [{ label: "Open the checklist", href: "https://example.com/checklist" }],
  cta: { label: "Get started", href: "https://example.com/start" },
  productName: "Example App",
  postalAddress: "Example Co, 123 Main St, Springfield",
  unsubscribeUrl: "https://example.com/api/signups/v1/unsubscribe?t=abc.def",
};

describe("renderLeadMagnetEmail", () => {
  it("always includes the postal address and a visible unsubscribe link in both bodies", () => {
    const message = renderLeadMagnetEmail(BASE);
    expect(message.html).toContain(BASE.postalAddress);
    expect(message.html).toContain(BASE.unsubscribeUrl);
    expect(message.text).toContain(BASE.postalAddress);
    expect(message.text).toContain(BASE.unsubscribeUrl);
  });

  it("returns the List-Unsubscribe / List-Unsubscribe-Post headers from unsubscribeUrl", () => {
    const message = renderLeadMagnetEmail(BASE);
    expect(message.headers).toEqual({
      "List-Unsubscribe": `<${BASE.unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("produces a non-empty plain-text part alongside the HTML", () => {
    const message = renderLeadMagnetEmail(BASE);
    expect(message.text.length).toBeGreaterThan(0);
    expect(message.html.startsWith("<!DOCTYPE html>")).toBe(true);
  });

  it("escapes a resource label instead of letting it become markup", () => {
    const html = renderLeadMagnetHtml({
      ...BASE,
      resources: [{ label: "<img src=x onerror=alert(1)>", href: "https://example.com/x" }],
    });
    expect(html).not.toContain("<img src=x onerror");
    expect(html).toContain("&lt;img");
  });

  it("falls back to a signed-off-by-the-product line with no signOff given", () => {
    expect(leadMagnetPlainText(BASE)).toContain("The Example App team");
  });

  it("omits the resources section when there are none, without breaking the footer", () => {
    const html = renderLeadMagnetHtml({ ...BASE, resources: [] });
    expect(html).toContain(BASE.postalAddress);
  });
});
