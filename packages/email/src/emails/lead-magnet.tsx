import {
  Body,
  Button,
  Container,
  Head,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import type { ReactElement } from "react";
import { renderEmailHtml, type RenderedEmail } from "./render.js";

/**
 * The lead-magnet / welcome email: what a visitor gets for leaving their
 * address with `@adminigloo/signups`'s `<SignupForm>`. One template for every
 * project — the checklist, the printable, the resource list differs; the
 * compliance parts don't.
 *
 * ALWAYS A POSTAL ADDRESS AND A VISIBLE UNSUBSCRIBE LINK, BY CONSTRUCTION.
 * `postalAddress` and `unsubscribeUrl` are REQUIRED props with no default —
 * there is no way to call `renderLeadMagnetEmail` without them, so a future
 * project can't ship the exact gap one project's own hand-rolled welcome
 * email (`guidesWelcome()`) shipped: no postal footer and no
 * `List-Unsubscribe` header on a live marketing send, a real CAN-SPAM gap.
 * `renderLeadMagnetEmail` (not just the component) returns the
 * `List-Unsubscribe`/`List-Unsubscribe-Post` headers too, computed from the
 * same `unsubscribeUrl` — nothing left for a caller to remember to add.
 *
 * `unsubscribeUrl` is minted by the app from `@adminigloo/signups`'s
 * `signUnsubscribeToken(secret, email)`; this package has no dependency on
 * that one (or on any suppression list) — see its README's "Suppression"
 * section for how a `category: "bulk"` send consults one.
 */
export interface LeadMagnetEmailProps {
  readonly subject: string;
  readonly headline: string;
  readonly intro: string;
  /** What the visitor asked for — real links, never a placeholder. */
  readonly resources: readonly { readonly label: string; readonly href: string }[];
  /** The main call to action, if the resources list isn't one on its own. */
  readonly cta?: { readonly label: string; readonly href: string } | null;
  readonly signOff?: string | null;
  readonly productName: string;
  /** The sender's real mailing address — CAN-SPAM requires one on every commercial email. No default. */
  readonly postalAddress: string;
  /** Minted by the app; see the module comment. No default. */
  readonly unsubscribeUrl: string;
}

const INK = "#12161a";
const MUTED = "#5f6a76";
const BRAND = "#17635a";
const PAPER = "#ffffff";
const PAGE = "#f7f8f9";
const RULE = "#e3e6ea";

const FONT_STACK = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function leadMagnetSubject(props: Pick<LeadMagnetEmailProps, "subject">): string {
  return props.subject;
}

export function leadMagnetPlainText(props: LeadMagnetEmailProps): string {
  return [
    props.headline,
    "",
    props.intro,
    "",
    ...props.resources.map((r) => `${r.label}: ${r.href}`),
    ...(props.cta ? ["", `${props.cta.label}: ${props.cta.href}`] : []),
    "",
    props.signOff ?? `The ${props.productName} team`,
    "",
    "----",
    props.postalAddress,
    `Unsubscribe: ${props.unsubscribeUrl}`,
  ].join("\n");
}

/** The document. Always ends with the postal address and a visible, plain-text Unsubscribe link — never conditional on anything the caller passes. */
export function LeadMagnetEmail(props: LeadMagnetEmailProps): ReactElement {
  return (
    <Html lang="en">
      <Head />
      <Preview>{props.intro}</Preview>
      <Body style={{ margin: 0, padding: "24px", backgroundColor: PAGE, fontFamily: FONT_STACK, color: INK }}>
        <Container style={{ maxWidth: "560px", margin: "0 auto", backgroundColor: PAPER, border: `1px solid ${RULE}`, borderRadius: "6px" }}>
          <Section style={{ padding: "24px" }}>
            <Text style={{ margin: "0 0 16px", fontSize: "20px", lineHeight: "26px", fontWeight: 700 }}>{props.headline}</Text>
            <Text style={{ margin: "0 0 16px", fontSize: "16px", lineHeight: "24px" }}>{props.intro}</Text>

            {props.resources.length > 0 ? (
              <Section style={{ margin: "0 0 16px" }}>
                {props.resources.map((resource) => (
                  <Text key={resource.href} style={{ margin: "0 0 8px", fontSize: "15px", lineHeight: "22px" }}>
                    <Link href={resource.href} style={{ color: BRAND, fontWeight: 600 }}>
                      {resource.label}
                    </Link>
                  </Text>
                ))}
              </Section>
            ) : null}

            {props.cta ? (
              <Button
                href={props.cta.href}
                style={{
                  display: "inline-block",
                  backgroundColor: BRAND,
                  color: PAPER,
                  textDecoration: "none",
                  padding: "10px 16px",
                  borderRadius: "6px",
                  fontSize: "14px",
                  fontWeight: 600,
                  margin: "0 0 20px",
                }}
              >
                {props.cta.label}
              </Button>
            ) : null}

            <Text style={{ margin: "20px 0 0", fontSize: "15px", lineHeight: "22px" }}>{props.signOff ?? `The ${props.productName} team`}</Text>

            <Hr style={{ borderColor: RULE, margin: "24px 0 16px" }} />

            {/* The postal footer and the unsubscribe link — never skipped. */}
            <Text style={{ margin: "0 0 4px", fontSize: "12px", lineHeight: "18px", color: MUTED }}>{props.postalAddress}</Text>
            <Text style={{ margin: 0, fontSize: "12px", lineHeight: "18px", color: MUTED }}>
              <Link href={props.unsubscribeUrl} style={{ color: MUTED }}>
                Unsubscribe
              </Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

export function renderLeadMagnetHtml(props: LeadMagnetEmailProps): string {
  return renderEmailHtml(<LeadMagnetEmail {...props} />);
}

/** RFC 8058's one-click pair, built from `unsubscribeUrl` — the same two headers `@adminigloo/signups`'s `oneClickUnsubscribeHeaders` builds, duplicated here on purpose (this package has no dependency on that one; see the module comment). */
function leadMagnetUnsubscribeHeaders(unsubscribeUrl: string): Readonly<Record<string, string>> {
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/** Subject, HTML, text and the `List-Unsubscribe` headers in one call — everything `email.send({ ..., category: "bulk" })` needs. */
export function renderLeadMagnetEmail(props: LeadMagnetEmailProps): RenderedEmail & { readonly headers: Readonly<Record<string, string>> } {
  return {
    subject: leadMagnetSubject(props),
    html: renderLeadMagnetHtml(props),
    text: leadMagnetPlainText(props),
    headers: leadMagnetUnsubscribeHeaders(props.unsubscribeUrl),
  };
}
