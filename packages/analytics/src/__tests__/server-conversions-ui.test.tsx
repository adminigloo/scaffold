import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdTagSettingsForm, ServerConversionsPanel } from "../dashboard.js";
import { AD_TAG_FIELDS, type AdTagField } from "../ad-tags.js";
import type { ServerConversionPlatformStatus, ServerConversionStatusRow } from "../server-conversions.js";

/**
 * The two 0.9 panels as the admin first paints them: the test-event-code
 * warning only when one is live, a failed/skipped row's reason shown
 * inline, and the ad-tag form's inline errors as the owner types.
 */

describe("<ServerConversionsPanel>", () => {
  const PLATFORMS: ServerConversionPlatformStatus[] = [
    { platform: "meta", tokenEnvVar: "META_CAPI_ACCESS_TOKEN", tokenSet: true, publicIdSet: true, testCodeSet: false },
    { platform: "tiktok", tokenEnvVar: "TIKTOK_EVENTS_ACCESS_TOKEN", tokenSet: false, publicIdSet: false, testCodeSet: false },
    { platform: "ga4", tokenEnvVar: "GA4_API_SECRET", tokenSet: true, publicIdSet: true, testCodeSet: true },
  ];
  const RECENT: ServerConversionStatusRow[] = [
    { conversionKey: "order-1", platform: "meta", eventName: "Purchase", kind: "purchase", status: "sent", skipReason: null, error: null, attempts: 1, sentAt: new Date(), createdAt: new Date() },
    { conversionKey: "order-2", platform: "ga4", eventName: "purchase", kind: "purchase", status: "failed", skipReason: null, error: "GA4 said: HTTP 500", attempts: 2, sentAt: null, createdAt: new Date() },
    { conversionKey: "order-3", platform: "tiktok", eventName: "CompletePayment", kind: "purchase", status: "skipped", skipReason: "no-secret", error: null, attempts: 0, sentAt: null, createdAt: new Date() },
  ];

  it("warns loudly, and only, when a test-event code is live — naming the platform", () => {
    const html = renderToStaticMarkup(<ServerConversionsPanel platforms={PLATFORMS} recent={RECENT} />);
    expect(html).toContain("GA4 has a test-event code set");
    expect(html).toContain("not counting");
    const calm = renderToStaticMarkup(<ServerConversionsPanel platforms={PLATFORMS.map((p) => ({ ...p, testCodeSet: false }))} recent={RECENT} />);
    expect(calm).not.toContain("test-event code set");
  });

  it("shows each platform's ID/secret state, and a skip or failure reason inline on its row", () => {
    const html = renderToStaticMarkup(<ServerConversionsPanel platforms={PLATFORMS} recent={RECENT} />);
    expect(html).toContain("TIKTOK_EVENTS_ACCESS_TOKEN not set");
    expect(html).toContain("ID set");
    expect(html).toContain("no-secret");
    expect(html).toContain("GA4 said: HTTP 500");
  });

  it("says so when nothing has been sent yet", () => {
    const html = renderToStaticMarkup(<ServerConversionsPanel platforms={PLATFORMS} recent={[]} />);
    expect(html).toContain("Nothing sent from the server yet.");
  });
});

describe("<AdTagSettingsForm>", () => {
  const BLANK: Record<AdTagField, string> = Object.fromEntries(AD_TAG_FIELDS.map((f) => [f, ""])) as Record<AdTagField, string>;

  it("shows one labeled field per platform, blank meaning env fallback", () => {
    const html = renderToStaticMarkup(<AdTagSettingsForm values={BLANK} onChange={() => {}} sendHashedEmail={false} onSendHashedEmailChange={() => {}} onSave={async () => {}} />);
    expect(html).toContain("Meta Pixel ID");
    expect(html).toContain("GA4 Measurement ID");
    expect(html).toContain("Google Ads sign-up conversion label");
    expect(html).toContain("Google Ads lead conversion label");
    expect(html).toContain("use the environment");
  });

  it("flags a badly shaped value inline, with the same wording adTagFieldErrors gives", () => {
    const html = renderToStaticMarkup(
      <AdTagSettingsForm values={{ ...BLANK, metaPixelId: "abc" }} onChange={() => {}} sendHashedEmail={false} onSendHashedEmailChange={() => {}} onSave={async () => {}} />,
    );
    expect(html).toContain("A Meta Pixel ID is 8 to 20 numbers");
  });

  it("shows when it was last saved", () => {
    const html = renderToStaticMarkup(
      <AdTagSettingsForm values={BLANK} onChange={() => {}} sendHashedEmail={false} onSendHashedEmailChange={() => {}} onSave={async () => {}} savedAt={new Date().toISOString()} />,
    );
    expect(html).toContain("Saved just now.");
  });

  it("the hashed-email switch is off by default, shows its warning, and reflects true when turned on", () => {
    const off = renderToStaticMarkup(<AdTagSettingsForm values={BLANK} onChange={() => {}} sendHashedEmail={false} onSendHashedEmailChange={() => {}} onSave={async () => {}} />);
    expect(off).toContain("Send hashed email for matching");
    expect(off).toContain("Off by default");
    expect(off).toContain("your privacy policy says you share hashed contact details");
    expect(off).not.toContain("checked=\"\"");
    const on = renderToStaticMarkup(<AdTagSettingsForm values={BLANK} onChange={() => {}} sendHashedEmail={true} onSendHashedEmailChange={() => {}} onSave={async () => {}} />);
    expect(on).toContain("checked=\"\"");
  });
});
