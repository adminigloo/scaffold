import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  emailBrandColors,
  emailHref,
  emailLogoSize,
  mailtoHref,
  normalizeHexColor,
  renderEmailDocument,
  telHref,
  type EmailDocument,
} from "../layout.js";

/** Everything outside tags: what a reader sees (and what a mail client might auto-link). */
function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<title>[\s\S]*?<\/title>/gi, " ")
    // An inline span (a number kept on one line) adds no space.
    .replace(/<\/?span\b[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#847;|&zwnj;/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&middot;/g, "·")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const QUOTE_URL = "https://acme.test/t/acme-glass/quote/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-ABCDE";

function quoteDoc(overrides: Partial<EmailDocument> = {}): EmailDocument {
  return {
    title: "Your quote from Acme Glass (Q-1001)",
    preheader: "Quote Q-1001 for $1,200.00.",
    brand: { name: "Acme Glass", logoUrl: "https://acme.test/logo.png", color: "#0d6b64" },
    blocks: [
      { type: "text", text: "Hi Jordan,", tone: "strong" },
      { type: "text", text: "Here's your quote for the work we talked about." },
      {
        type: "items",
        title: "Quote Q-1001",
        badge: { text: "Open", tone: "neutral" },
        meta: [
          { label: "Date", value: "March 1, 2027" },
          { label: "Valid until", value: "March 31, 2027" },
        ],
        rows: [
          { name: "Frameless shower door", details: ["60 in wide", "Glass: Clear"], quantity: 1, amount: "$1,000.00" },
          { name: "Hardware upgrade", quantity: 2, amount: "$200.00" },
        ],
        totals: [
          { label: "Subtotal", value: "$1,200.00" },
          { label: "Discount", value: "−$100.00" },
          { label: "Sales tax (8%)", value: "$88.00" },
          { label: "Total", value: "$1,188.00", strong: true },
        ],
        notes: ["Half due on booking."],
      },
      { type: "button", label: "Review and accept", url: QUOTE_URL, caption: "No account needed." },
    ],
    footer: { name: "Acme Glass", address: "100 Main St, Springfield", phone: "(555) 010-0100", email: "hello@acme.test" },
    lang: "en-US",
    ...overrides,
  };
}

describe("renderEmailDocument: the frame", () => {
  it("is a whole email-safe document: doctype, lang, viewport, color scheme, the title escaped", () => {
    const html = renderEmailDocument(quoteDoc({ title: "Tom & Jerry's <quote>" }));
    expect(html.startsWith("<!DOCTYPE html>\n<html lang=\"en-US\"")).toBe(true);
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain("<title>Tom &amp; Jerry&#39;s &lt;quote&gt;</title>");
    expect(html).toContain("max-width:600px");
    // Tables for layout, no web fonts, no script.
    expect(html).toContain('role="presentation"');
    expect(html).not.toMatch(/<script|@import|fonts\.googleapis|<link /i);
  });

  it("sets an explicit background everywhere a dark mode could flip it, and adds a dark theme", () => {
    const html = renderEmailDocument(quoteDoc());
    expect(html).toMatch(/<body class="em-bg" style="[^"]*background-color:#f4f5f7/);
    expect(html).toContain('class="em-card" bgcolor="#ffffff"');
    expect(html).toContain("@media (prefers-color-scheme:dark)");
    expect(html).toContain("[data-ogsc] .em-text");
  });

  it("shows the logo only from an https URL, with alt text", () => {
    const html = renderEmailDocument(quoteDoc());
    expect(html).toMatch(/<img src="https:\/\/acme\.test\/logo\.png" alt="Acme Glass logo" height="40"/);
    for (const logoUrl of ["http://acme.test/logo.png", "/logo.png", "data:image/png;base64,AAAA", "javascript:alert(1)"]) {
      const without = renderEmailDocument(quoteDoc({ brand: { name: "Acme Glass", logoUrl } }));
      expect(without).not.toContain("<img");
      expect(without).toContain("Acme Glass</td>");
    }
  });

  it("a logo of known size: written at the size it is drawn, never stretched, and shown to Outlook too", () => {
    const logo = (logoWidth: number, logoHeight: number) =>
      renderEmailDocument(quoteDoc({ brand: { name: "Acme Glass", logoUrl: "https://acme.test/l.png", logoWidth, logoHeight } }));
    // A square upload of any size: 40 by 40.
    expect(logo(1024, 1024)).toContain('width="40" height="40" style="display:block;width:40px;height:40px;');
    // A 3:1 wordmark: 120 by 40.
    expect(logo(600, 200)).toContain('width="120" height="40"');
    // A very wide wordmark (12:1): 240 across, and only as high as its shape allows (not squeezed to 240 by 40).
    const wide = logo(1200, 100);
    expect(wide).toContain('width="240" height="20" style="display:block;width:240px;height:20px;');
    expect(wide).not.toContain("max-width:240px");
    // Outlook for Windows gets it: it is not inside a not-Outlook block.
    expect(wide).not.toMatch(/<!--\[if !mso\]><!--><td[^>]*><img/);
  });

  it("emailLogoSize: 40 high, at most 240 wide, in the logo's own shape; null when unknown", () => {
    expect(emailLogoSize(80, 80)).toEqual({ width: 40, height: 40 });
    expect(emailLogoSize(300, 100)).toEqual({ width: 120, height: 40 });
    expect(emailLogoSize(2400, 200)).toEqual({ width: 240, height: 20 });
    expect(emailLogoSize(100, 1000)).toEqual({ width: 4, height: 40 });
    for (const [w, h] of [[null, 80], [80, undefined], [0, 80], [80, -1], [Number.NaN, 80], [80, Number.POSITIVE_INFINITY]] as const) {
      expect(emailLogoSize(w, h)).toBeNull();
    }
  });

  it("a logo of unknown size: kept within 40 by 240 in its own shape by CSS, and hidden from Outlook for Windows", () => {
    const html = renderEmailDocument(quoteDoc());
    expect(html).toContain("width:auto;height:auto;max-width:240px;max-height:40px;");
    // Outlook for Windows ignores that CSS and would draw a big upload at full size: it shows the name alone.
    expect(html).toMatch(/<!--\[if !mso\]><!--><td style="padding-right:12px;vertical-align:middle;"><img [^>]+><\/td><!--<!\[endif\]-->/);
    expect(html).toContain("Acme Glass</td>");
    // A WebP logo is hidden from Outlook for Windows even with its size known: it can't draw one.
    const webp = renderEmailDocument(quoteDoc({ brand: { name: "Acme Glass", logoUrl: "https://acme.test/l.WEBP?v=2", logoWidth: 80, logoHeight: 80 } }));
    expect(webp).toMatch(/<!--\[if !mso\]><!--><td[^>]*><img src="https:\/\/acme\.test\/l\.WEBP\?v=2"[^>]*width="40" height="40"/);
  });

  it("renders without a logo, a color or a footer", () => {
    const html = renderEmailDocument({ title: "Hi", brand: { name: "Acme Glass" }, blocks: [{ type: "text", text: "Hello." }] });
    expect(html).not.toContain("<img");
    expect(visibleText(html)).toContain("Acme Glass Hello.");
    // The default accent is a near-black.
    expect(html).toContain('bgcolor="#101828"');
  });

  it("an unknown lang falls back to en", () => {
    expect(renderEmailDocument(quoteDoc({ lang: '"><script>' }))).toContain('<html lang="en"');
  });
});

describe("renderEmailDocument: blocks", () => {
  it("draws every line item, its details and quantity, and every total, the total bold", () => {
    const text = visibleText(renderEmailDocument(quoteDoc()));
    expect(text).toContain("Quote Q-1001 Open");
    expect(text).toContain("Date March 1, 2027 Valid until March 31, 2027");
    expect(text).toContain("Frameless shower door 60 in wide Glass: Clear Qty 1 $1,000.00");
    expect(text).toContain("Hardware upgrade Qty 2 $200.00");
    // With the price of one, a quantity over 1 says what the amount is for.
    const each = visibleText(
      renderEmailDocument({
        title: "x",
        brand: { name: "Acme Glass" },
        blocks: [{ type: "items", rows: [{ name: "Mirror", quantity: 2, unitAmount: "$100.00", amount: "$200.00" }, { name: "Door", quantity: 1, unitAmount: "$900.00", amount: "$900.00" }] }],
      }),
    );
    expect(each).toContain("Mirror 2 × $100.00 $200.00");
    expect(each).toContain("Door Qty 1 $900.00");
    expect(text).toContain("Subtotal $1,200.00 Discount −$100.00 Sales tax (8%) $88.00 Total $1,188.00");
    expect(text).toContain("Half due on booking.");
    expect(renderEmailDocument(quoteDoc())).toMatch(/font-weight:700;color:#101828;">\$1,188\.00</);
  });

  it("the button shows its label, never its URL; the URL lives only in href", () => {
    const html = renderEmailDocument(quoteDoc());
    expect(visibleText(html)).toContain("Review and accept");
    expect(visibleText(html)).not.toContain("https://");
    expect(visibleText(html)).not.toContain("acme.test/t/");
    // In the link and the Outlook shape, nowhere else.
    const hits = html.split(QUOTE_URL).length - 1;
    expect(hits).toBe(2);
    expect(html).toContain(`<a href="${QUOTE_URL}" target="_blank" rel="noopener"`);
    expect(html).toContain(`<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${QUOTE_URL}"`);
  });

  it("a button whose URL isn't http(s), mailto: or tel: is left out, with its secondary link", () => {
    for (const url of ["javascript:alert(1)", "data:text/html,hi", "/relative", "https://a.test/\"onmouseover=x", "https://a .test"]) {
      const html = renderEmailDocument(quoteDoc({ blocks: [{ type: "button", label: "Go", url, secondary: { label: "Also", url: "https://ok.test" } }] }));
      expect(html).not.toContain(">Go<");
      expect(html).not.toContain(">Also<");
    }
    const mail = renderEmailDocument(quoteDoc({ blocks: [{ type: "button", label: "Email us", url: "mailto:hello@acme.test" }] }));
    expect(mail).toContain('href="mailto:hello@acme.test"');
  });

  it("the secondary link is small, short and labeled", () => {
    const html = renderEmailDocument(
      quoteDoc({ blocks: [{ type: "button", label: "Pick a time", url: "https://acme.test/book", secondary: { label: "View or print your quote", url: QUOTE_URL } }] }),
    );
    expect(html).toMatch(/<a href="https:\/\/acme\.test\/t\/acme-glass\/quote\/[^"]+" class="em-link" style="color:#[0-9a-f]{6};text-decoration:underline;">View or print your quote<\/a>/);
    expect(visibleText(html)).not.toContain("https://");
  });

  it("a summary card, a details card with mailto: and tel: links, a note and a divider", () => {
    const html = renderEmailDocument(
      quoteDoc({
        blocks: [
          { type: "summary", eyebrow: "Quote accepted", title: "Jordan Rivera accepted Q-1001", amount: "$1,188.00", caption: "including $88.00 sales tax", tone: "success" },
          {
            type: "details",
            title: "Customer",
            rows: [
              { label: "Name", value: "Jordan Rivera" },
              { label: "Email", value: "jordan@example.test", href: mailtoHref("jordan@example.test") },
              { label: "Phone", value: "(555) 010-0199", href: telHref("(555) 010-0199") },
              { label: "Address", value: "" },
            ],
          },
          { type: "note", label: "Their note", text: "Please call before you come." },
          { type: "divider" },
        ],
      }),
    );
    const text = visibleText(html);
    expect(text).toContain("Quote accepted Jordan Rivera accepted Q-1001 $1,188.00 including $88.00 sales tax");
    expect(text).toContain("Customer Name Jordan Rivera Email jordan@example.test Phone (555) 010-0199");
    expect(text).not.toContain("Address");
    expect(html).toContain('href="mailto:jordan@example.test"');
    expect(html).toContain('href="tel:5550100199"');
    expect(text).toContain("Their note Please call before you come.");
  });

  it("a quote number in a title never breaks at its hyphen on a narrow phone", () => {
    const html = renderEmailDocument(
      quoteDoc({
        blocks: [
          { type: "summary", eyebrow: "Quote accepted", title: "Pat & Jo <Co> accepted quote Q-2027-0001.", amount: "$1.00" },
          { type: "items", title: "Quote Q-2027-0001", rows: [{ name: "Door", amount: "$1.00" }] },
        ],
      }),
    );
    expect(html).toContain('accepted quote <span style="white-space:nowrap;">Q-2027-0001</span>.');
    expect(html).toContain('>Quote <span style="white-space:nowrap;">Q-2027-0001</span></td>');
    // Still escaped around it.
    expect(html).toContain("Pat &amp; Jo &lt;Co&gt; accepted");
    expect(visibleText(html)).toContain("Pat & Jo <Co> accepted quote Q-2027-0001.");
  });

  it("text keeps its line breaks and paragraphs, and never links a web address", () => {
    const html = renderEmailDocument(quoteDoc({ blocks: [{ type: "text", text: "One\nTwo\n\nSee https://evil.test/pay now" }] }));
    expect(html).toContain("One<br>Two</p>");
    expect(html).toContain(">See https://evil.test/pay now</p>");
    expect(html).not.toContain('href="https://evil.test');
  });

  it("drops empty blocks: blank text, an items card with nothing in it, a summary without a title", () => {
    const html = renderEmailDocument(
      quoteDoc({
        blocks: [
          { type: "text", text: "  \n\n " },
          { type: "items", rows: [] },
          { type: "summary", title: " " },
          { type: "note", text: "" },
          { type: "details", rows: [{ label: "Phone", value: " " }] },
          { type: "text", text: "Only this." },
        ],
      }),
    );
    // The header row has its own padding; one block row is left.
    expect(html.match(/<tr><td class="em-pad" style="padding:(?:24|20)px 32px 0;">/g)).toHaveLength(1);
    expect(html).toContain("Only this.");
  });

  it("the footer: name, address, the phone as tel:, the email as mailto:", () => {
    const html = renderEmailDocument(quoteDoc());
    expect(html).toContain('<a href="tel:5550100100" class="em-foot-link"');
    expect(html).toContain('<a href="mailto:hello@acme.test" class="em-foot-link"');
    expect(visibleText(html)).toContain("Acme Glass 100 Main St, Springfield (555) 010-0100 · hello@acme.test");
  });
});

describe("renderEmailDocument: everything a business or customer typed is escaped", () => {
  const nasty = `<script>alert("x")</script> & "Bob's" <img src=x onerror=alert(1)>`;

  it("in every block, the brand, the footer and the preheader", () => {
    const html = renderEmailDocument({
      title: nasty,
      preheader: nasty,
      brand: { name: nasty, logoUrl: "https://acme.test/logo.png", color: nasty },
      blocks: [
        { type: "text", text: nasty },
        { type: "summary", eyebrow: nasty, title: nasty, amount: nasty, caption: nasty },
        { type: "details", title: nasty, rows: [{ label: nasty, value: nasty, href: nasty }] },
        {
          type: "items",
          title: nasty,
          badge: { text: nasty },
          meta: [{ label: nasty, value: nasty }],
          rows: [{ name: nasty, details: [nasty], quantity: nasty, amount: nasty }],
          totals: [{ label: nasty, value: nasty, strong: true }],
          notes: [nasty],
        },
        { type: "note", label: nasty, text: nasty },
        { type: "button", label: nasty, url: "https://acme.test/q", secondary: { label: nasty, url: "https://acme.test/s" } },
      ],
      footer: { name: nasty, address: nasty, phone: nasty, email: nasty, note: nasty },
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain('"Bob');
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;Bob&#39;s&quot; &lt;img src=x onerror=alert(1)&gt;");
    // The bad color falls back to the default accent; the bad href links nothing.
    expect(html).toContain('bgcolor="#101828"');
    expect(html).not.toContain('href="&lt;script');
    // The only tags are the layout's own.
    const tags = new Set([...html.matchAll(/<([a-z:]+)[\s>/]/gi)].map((match) => match[1]!.toLowerCase()));
    expect([...tags].sort()).toEqual(["a", "body", "br", "center", "div", "head", "html", "img", "meta", "noscript", "o:officedocumentsettings", "o:pixelsperinch", "p", "span", "style", "table", "td", "title", "tr", "v:roundrect", "w:anchorlock", "xml"].sort());
  });

  it("an ampersand in a URL is escaped in the href (still the same link)", () => {
    const html = renderEmailDocument(quoteDoc({ blocks: [{ type: "button", label: "Open it", url: "https://acme.test/app/switch/acme?next=%2Fapp&x=1" }] }));
    expect(html).toContain('href="https://acme.test/app/switch/acme?next=%2Fapp&amp;x=1"');
  });
});

describe("links and colors", () => {
  it("emailHref keeps http(s), mailto: and tel:, and refuses everything else", () => {
    expect(emailHref("https://a.test/x?y=1")).toBe("https://a.test/x?y=1");
    expect(emailHref(" http://a.test ")).toBe("http://a.test");
    expect(emailHref("mailto:pat@a.test")).toBe("mailto:pat@a.test");
    expect(emailHref("tel:+15550100")).toBe("tel:+15550100");
    for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "vbscript:x", "//a.test", "/a", "https://a.test/<x>", "https://a.test/'x", "https://", null, undefined, ""]) {
      expect(emailHref(bad as string)).toBeNull();
    }
  });

  it("telHref keeps the digits (and a leading +), or null", () => {
    expect(telHref("(555) 010-0100")).toBe("tel:5550100100");
    expect(telHref("+1 555 010 0100")).toBe("tel:+15550100100");
    expect(telHref("call me")).toBeNull();
    expect(telHref("12345")).toBeNull();
  });

  it("mailtoHref encodes each half, or null", () => {
    expect(mailtoHref("pat@acme.test")).toBe("mailto:pat@acme.test");
    expect(mailtoHref("pat?cc=x@acme.test")).toBe("mailto:pat%3Fcc%3Dx@acme.test");
    expect(mailtoHref("not an email")).toBeNull();
  });

  it("a brand color: white or dark text, whichever reads; a link color that reads on white", () => {
    expect(normalizeHexColor("#ABC")).toBe("#aabbcc");
    expect(normalizeHexColor("teal")).toBeNull();
    const dark = emailBrandColors("#0d6b64");
    expect(dark).toMatchObject({ accent: "#0d6b64", onAccent: "#ffffff", accentText: "#0d6b64" });
    const light = emailBrandColors("#fde047");
    expect(light.onAccent).toBe("#101828");
    expect(contrastRatio(light.accentText, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(emailBrandColors(null).accent).toBe("#101828");
  });

  it("a dark accent gets a light button and links in dark mode; a bright one keeps its own", () => {
    expect(renderEmailDocument(quoteDoc({ brand: { name: "A", color: "#101828" } }))).toContain(".em-btn-fill{background-color:#f5f6f8 !important;}");
    expect(renderEmailDocument(quoteDoc({ brand: { name: "A", color: "#22c55e" } }))).not.toContain(".em-btn-fill{");
    // A mid teal keeps its button, but its link color is too dark to read there.
    const teal = renderEmailDocument(quoteDoc({ brand: { name: "A", color: "#0d6b64" } }));
    expect(teal).not.toContain(".em-btn-fill{");
    expect(teal).toContain(".em-link{color:#f5f6f8 !important;}");
  });
});

describe("@adminigloo/comms/layout: the frame on its own", () => {
  it("exports the frame and escapeHtml, and pulls in no database code", async () => {
    const entry = await import("../layout-entry.js");
    expect(typeof entry.renderEmailDocument).toBe("function");
    expect(typeof entry.emailLogoSize).toBe("function");
    expect(entry.escapeHtml(`<a & "b">`)).toBe("&lt;a &amp; &quot;b&quot;&gt;");
    // Only its own two files: no drizzle-orm, no zod, nothing from comms' database side.
    const { readFileSync } = await import("node:fs");
    const imports = (file: string) => [...readFileSync(new URL(`../${file}`, import.meta.url), "utf8").matchAll(/^(?:import|export)[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
    expect(imports("layout-entry.ts").sort()).toEqual(["./html.js", "./layout.js"]);
    expect(imports("layout.ts")).toEqual(["./html.js"]);
    expect(imports("html.ts")).toEqual([]);
  });
});
