import {
  formatSenderAddress,
  InvalidSenderAddressError,
  parseSenderAddress,
  sanitizeDisplayName,
  type SenderAddress,
} from "./sender.js";
// Type-only, and it has to stay that way. `./schema.ts` is a separate tsup
// entry; a value import from here would pull drizzle-orm/pg-core into the
// barrel bundle, and since tsup does not code-split CJS a require() consumer
// would end up holding two distinct objects for one physical table.
import type { EmailMetadata, EmailStatus } from "./schema.js";

/** What a caller asks to send. */
export interface EmailMessage {
  /**
   * A single recipient, bare or with a display name.
   *
   * One address, not a list, because the delivery log stores one row per
   * message and a bounce webhook names exactly one recipient. A row covering
   * five addresses cannot record that the third one bounced, which is the only
   * fact anybody needs from it.
   */
  readonly to: string;
  readonly subject: string;
  readonly html?: string | undefined;
  readonly text?: string | undefined;
  /** Recorded, not rendered. Rendering belongs to the app. */
  readonly template?: string | undefined;
  readonly tenantId?: string | undefined;
  readonly metadata?: EmailMetadata | undefined;
  /**
   * The display name on THIS message's From. The address stays EMAIL_FROM's:
   * the verified sending domain is the only one the provider sends from, so a
   * company on a shared platform gets its NAME on the platform's address,
   * never an address of its own (Tenancy 2a, D8).
   *
   * Cleaned by `sanitizeDisplayName` (control characters out, whitespace
   * collapsed, cut to 64). Empty after cleaning → the sender's own name, so a
   * blank company name degrades to the platform's From instead of to a bare
   * address with no name at all.
   */
  readonly fromName?: string | null | undefined;
  /**
   * Reply-To for THIS message, in place of EMAIL_REPLY_TO. Bare or named.
   *
   * Unparseable → `EmailMessageInvalidError("replyTo")`. Refusing beats
   * falling back to the default: a customer's "I need to reschedule" sent to
   * the platform owner instead of the business is a reply that reaches the
   * wrong person, and a refused send is one the caller logs and can see.
   */
  readonly replyTo?: string | null | undefined;
  /**
   * Extra message headers (0.5), e.g. RFC 8058's one-click unsubscribe pair:
   *
   *   headers: {
   *     "List-Unsubscribe": "<https://yoursite.com/api/email/v1/unsubscribe?t=…>",
   *     "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
   *   }
   *
   * Names are letters, digits and hyphens; values are one line (no CR, LF or
   * other control character, at most 2,000 characters); at most 20 of them.
   * The headers this package writes itself (From, To, Cc, Bcc, Subject,
   * Reply-To, Sender, Date, Message-ID, the MIME headers) are refused: use
   * the message's own fields. Anything else is `EmailMessageInvalidError`
   * (`field: "headers"`), never silently dropped — a dropped unsubscribe
   * header is a sender Gmail and Yahoo start filtering.
   */
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /**
   * The same key on a repeat of this message makes the provider drop the
   * repeat instead of sending it twice (0.5; Resend's `Idempotency-Key`,
   * honoured for 24 hours). For a retry after a send that may have gone — a
   * timeout, a crash between the send and the write that records it. 1 to
   * 256 visible ASCII characters, no spaces (`field: "idempotencyKey"`
   * otherwise). A custom transport receives it and decides for itself.
   */
  readonly idempotencyKey?: string | null | undefined;
  /**
   * Files sent with the message (0.6), e.g. a booking's `invite.ics`:
   *
   *   attachments: [{ filename: "invite.ics", content: icsBase64, contentType: "text/calendar; method=REQUEST" }]
   *
   * `content` is base64 text or the raw bytes (a `Uint8Array`, `Buffer`
   * included); the transport always receives base64. At most 10 files, none
   * empty, each at most 10 MB and all of them together at most 25 MB
   * (decoded): Resend refuses an email over 40 MB once base64 has grown it by
   * a third. A filename is cleaned, never refused (`cleanFilename`): the
   * folder part, control characters and the characters a file system or a
   * MIME header trips on go, and it is cut to 120 characters keeping its
   * extension ("attachment" when nothing is left). `contentType` is a MIME
   * type with optional parameters (default "application/octet-stream").
   * Anything else is `EmailMessageInvalidError` (`field: "attachments"`).
   *
   * The log row never holds a file: its `metadata.attachments` lists each
   * one's filename, content type and size in bytes, nothing more.
   */
  readonly attachments?: readonly EmailAttachment[] | null | undefined;
  /**
   * Blind copies (0.7), e.g. the business's own inbox on every booking
   * confirmation, so the owner sees exactly what the customer got:
   *
   *   bcc: ["hello@yourbusiness.com"]
   *
   * One address or a list, bare or named, at most 5. An address equal to
   * `to` is dropped (the customer never gets two), and so is a repeat. An
   * unparseable one is `EmailMessageInvalidError` (`field: "bcc"`). The log
   * row lists them in `metadata.bcc`; the customer's copy never shows them.
   */
  readonly bcc?: readonly string[] | string | null | undefined;
  /**
   * `"transactional"` (default) or `"bulk"` (0.8). Only `"bulk"` is ever
   * checked against the sender's `isSuppressed` hook — a receipt, a booking
   * confirmation, a password reset stays `"transactional"` (the default) and
   * is never silenced by someone unsubscribing from a mailing list.
   */
  readonly category?: "transactional" | "bulk" | undefined;
}

/** One file to send with a message (0.6). */
export interface EmailAttachment {
  readonly filename: string;
  /** Base64 text, or the raw bytes. */
  readonly content: string | Uint8Array;
  /** e.g. "text/calendar; method=REQUEST; charset=UTF-8". Default "application/octet-stream". */
  readonly contentType?: string | null | undefined;
}

/** An attachment as the transport receives it (0.6): checked, its name cleaned, its content base64. */
export interface OutboundAttachment {
  readonly filename: string;
  /** Base64, no line breaks. */
  readonly content: string;
  readonly contentType: string;
  /** Decoded size in bytes. */
  readonly bytes: number;
}

/** A validated message, formatted, as the transport receives it. */
export interface OutboundEmail {
  readonly from: string;
  readonly to: string;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly html: string | null;
  readonly text: string | null;
  /** The message's extra headers, validated (0.5). Absent or null: none. */
  readonly headers?: Readonly<Record<string, string>> | null;
  /** The message's idempotency key, validated (0.5). Absent or null: none. */
  readonly idempotencyKey?: string | null;
  /** The message's attachments, checked (0.6). Absent or null: none. */
  readonly attachments?: readonly OutboundAttachment[] | null;
  /** The message's blind copies, checked and formatted (0.7). Absent or null: none. */
  readonly bcc?: readonly string[] | null;
}

export interface TransportResult {
  /** The provider's id, or null if it did not return one. */
  readonly id: string | null;
}

export type EmailTransport = (message: OutboundEmail) => Promise<TransportResult>;

/**
 * The row to write to `email_events`. Shaped to be handed straight to
 * `db.insert(emailEvents).values(outcome.log)`.
 *
 * Returned rather than written, so `send` needs no database handle and the
 * entire decision path — validate, skip, dispatch, record — is unit-testable
 * with no Postgres and no network.
 */
export interface EmailLogEntry {
  readonly messageId: string | null;
  readonly toAddress: string;
  readonly fromAddress: string;
  readonly subject: string;
  readonly template: string | null;
  readonly tenantId: string | null;
  readonly status: EmailStatus;
  readonly provider: string;
  readonly error: string | null;
  readonly metadata: EmailMetadata | null;
}

export type SendOutcome =
  | { readonly status: "sent"; readonly messageId: string | null; readonly log: EmailLogEntry }
  | { readonly status: "skipped"; readonly reason: SkipReason; readonly log: EmailLogEntry }
  | { readonly status: "failed"; readonly error: Error; readonly log: EmailLogEntry };

/**
 * Spelled out rather than implied by the status so a log line can say WHY
 * nothing was sent.
 *
 * `"suppressed"` (0.8): the recipient is on a `category: "bulk"` message and
 * the sender's `isSuppressed` hook said so — an unsubscribe, a bounce, a
 * complaint. Never applies to a message with no `category` or
 * `category: "transactional"`: a password reset, a receipt or a booking
 * confirmation is not "spam" in the CAN-SPAM sense, and a suppression list
 * built for a mailing list must never silence those (the same split
 * one live app's own `optOutBlocks(category)` makes, independently).
 */
export type SkipReason = "no-transport" | "suppressed";

export class EmailMessageInvalidError extends Error {
  readonly name = "EmailMessageInvalidError";
  constructor(
    readonly field: "to" | "subject" | "body" | "replyTo" | "headers" | "idempotencyKey" | "attachments" | "bcc",
    reason: string,
  ) {
    super(`Refusing to send: ${field} ${reason}.`);
  }
}

export class EmailTransportError extends Error {
  readonly name = "EmailTransportError";
  constructor(
    /** The provider's HTTP status, or null if the request never completed. */
    readonly status: number | null,
    detail: string,
    cause?: unknown,
  ) {
    super(
      status === null
        ? `The email provider could not be reached: ${detail}`
        : `The email provider rejected the message with HTTP ${status}: ${detail}`,
      { cause },
    );
  }
}

export interface CreateEmailSenderOptions {
  /**
   * `re_…`. Undefined is a supported state, not a misconfiguration — see the
   * `skipped` note on `EmailStatus`.
   */
  readonly apiKey?: string | undefined;
  /** `EMAIL_FROM`. Bare or `Display Name <address>`; both parse. */
  readonly from: string;
  readonly replyTo?: string | undefined;
  /**
   * Replaces the built-in Resend transport.
   *
   * This is how the dispatch path gets tested without a Resend account, and
   * it is also the seam for a deployment that sends through something else.
   * An injected transport counts as being configured, because a caller who
   * hands us a way to send has said so explicitly — but the two-line rule
   * still holds: with neither an API key nor an injection, nothing is
   * dispatched and nothing touches the network.
   */
  readonly send?: EmailTransport | undefined;
  /** Recorded in `email_events.provider`. */
  readonly provider?: string;
  /**
   * Checked for every `category: "bulk"` message's `to` address (0.8), e.g.
   * `@adminigloo/signups`' `isSuppressed`. Absent: bulk mail sends exactly as
   * any other message always has — this package ships no suppression list
   * of its own and keeps none of its existing behaviour when this is unset,
   * so adding it changes nothing for a caller who doesn't ask for it. Never
   * consulted for a `"transactional"` message (the default when `category`
   * is omitted) — see `SkipReason`'s `"suppressed"` note for why.
   */
  readonly isSuppressed?: (email: string) => boolean | Promise<boolean>;
}

export interface EmailSender {
  /** False means every send will be skipped. Gate UI on it, not on the key. */
  readonly configured: boolean;
  readonly from: SenderAddress;
  readonly replyTo: SenderAddress | null;
  send(message: EmailMessage): Promise<SendOutcome>;
}

/**
 * Build the sender for this process.
 *
 * Throws only for a `from`/`replyTo` that cannot be parsed — a value that
 * cannot become a `From:` header is a configuration error with no correct
 * behaviour available, and failing at construction points at the variable
 * instead of at the first customer who did not get a receipt. Note the
 * asymmetry with a missing API key, which is NOT an error: one is a broken
 * value, the other is an integration nobody has set up yet.
 */
export function createEmailSender(options: CreateEmailSenderOptions): EmailSender {
  const from = parseSenderAddress(options.from);
  if (from === null) throw new InvalidSenderAddressError(options.from, "EMAIL_FROM");

  let replyTo: SenderAddress | null = null;
  if (options.replyTo !== undefined && options.replyTo.trim().length > 0) {
    replyTo = parseSenderAddress(options.replyTo);
    if (replyTo === null) {
      throw new InvalidSenderAddressError(options.replyTo, "EMAIL_REPLY_TO");
    }
  }

  const apiKey = options.apiKey?.trim();
  const transport: EmailTransport | null =
    options.send ?? (apiKey ? createResendTransport(apiKey) : null);

  const provider = options.provider ?? "resend";
  const fromAddress = formatSenderAddress(from, "EMAIL_FROM");
  const replyToAddress =
    replyTo === null ? null : formatSenderAddress(replyTo, "EMAIL_REPLY_TO");

  return {
    configured: transport !== null,
    from,
    replyTo,
    async send(message: EmailMessage): Promise<SendOutcome> {
      const to = parseSenderAddress(message.to);
      if (to === null) {
        throw new EmailMessageInvalidError(
          "to",
          `is not an address we can send to: ${JSON.stringify(message.to)}`,
        );
      }

      // `typeof` rather than a bare `.trim()`: the types say this is a string,
      // and a JavaScript caller passing undefined would otherwise get a
      // TypeError from inside this package instead of the typed error that
      // names the field.
      const subject = typeof message.subject === "string" ? message.subject.trim() : "";
      if (subject.length === 0) {
        // An empty subject is not merely ugly. Most filters score it as spam,
        // so the mail is delivered to nowhere visible and the log says "sent".
        throw new EmailMessageInvalidError("subject", "is empty");
      }

      const html = nonEmpty(message.html);
      const text = nonEmpty(message.text);
      if (html === null && text === null) {
        throw new EmailMessageInvalidError(
          "body",
          "is empty — pass html, text, or both. A message with neither is " +
            "accepted by the provider and arrives blank",
        );
      }

      // Per-message identity (D8). Both are resolved BEFORE the transport is
      // consulted, so an unconfigured deployment's "skipped" row records the
      // From that would have gone, exactly as a sent one does.
      const messageFromName = sanitizeDisplayName(message.fromName);
      const messageFrom =
        messageFromName === null
          ? fromAddress
          : formatSenderAddress({ name: messageFromName, email: from.email }, "fromName");
      let messageReplyTo = replyToAddress;
      if (typeof message.replyTo === "string" && message.replyTo.trim().length > 0) {
        const parsed = parseSenderAddress(message.replyTo);
        if (parsed === null) {
          throw new EmailMessageInvalidError(
            "replyTo",
            `is not an address a reply can go to: ${JSON.stringify(message.replyTo)}`,
          );
        }
        messageReplyTo = formatSenderAddress(parsed, "replyTo");
      }

      // Checked before the transport is consulted, so a message an
      // unconfigured deployment would have sent wrong is refused there too.
      const headers = validHeaders(message.headers);
      const idempotencyKey = validIdempotencyKey(message.idempotencyKey);
      const attachments = validAttachments(message.attachments);
      const bcc = validBcc(message.bcc, to.email);

      // The log names each file and its size, never its content (0.6): a
      // calendar invite carries a manage link, and a log row is no place for it.
      const withFiles: EmailMetadata | null =
        attachments === null
          ? (message.metadata ?? null)
          : {
              ...(message.metadata ?? {}),
              attachments: attachments.map(({ filename, contentType, bytes }) => ({ filename, contentType, bytes })),
            };
      // The blind copies are named in the log (0.7), so the row says who else got it.
      const metadata: EmailMetadata | null = bcc === null ? withFiles : { ...(withFiles ?? {}), bcc: [...bcc] };

      const base = {
        toAddress: formatSenderAddress(to, "to"),
        // The From actually used, so the log row says what the customer saw.
        fromAddress: messageFrom,
        subject,
        template: message.template ?? null,
        tenantId: message.tenantId ?? null,
        provider,
        metadata,
      } as const;

      // A bulk send to a suppressed address (0.8): checked before the
      // transport, so an unsubscribe stops the network call too, not just
      // the inbox. Never checked for `"transactional"` (the default) — see
      // `SkipReason`'s `"suppressed"` note.
      if (message.category === "bulk" && options.isSuppressed && (await options.isSuppressed(to.email))) {
        return {
          status: "skipped",
          reason: "suppressed",
          log: { ...base, messageId: null, status: "skipped", error: null },
        };
      }

      if (transport === null) {
        // The whole point of the package. No credential, no network call, no
        // exception — a row saying precisely what would have been sent.
        return {
          status: "skipped",
          reason: "no-transport",
          log: { ...base, messageId: null, status: "skipped", error: null },
        };
      }

      let result: TransportResult;
      try {
        result = await transport({
          from: messageFrom,
          to: base.toAddress,
          replyTo: messageReplyTo,
          subject,
          html,
          text,
          // Only when the message has them, so a message without either reaches
          // a transport exactly as it did before 0.5.
          ...(headers !== null ? { headers } : {}),
          ...(idempotencyKey !== null ? { idempotencyKey } : {}),
          ...(attachments !== null ? { attachments } : {}),
          ...(bcc !== null ? { bcc } : {}),
        });
      } catch (cause) {
        // Returned, not rethrown. A provider being down is not a defect in the
        // call site, and the caller's real job here is to write the row: an
        // exception at this point loses the record of an attempt that already
        // may have been delivered.
        const error = asError(cause);
        return {
          status: "failed",
          error,
          log: { ...base, messageId: null, status: "failed", error: error.message },
        };
      }

      return {
        status: "sent",
        messageId: result.id,
        log: { ...base, messageId: result.id, status: "sent", error: null },
      };
    },
  };
}

/** How long the provider gets before we give up on it. */
const TRANSPORT_TIMEOUT_MS = 10_000;

const RESEND_ENDPOINT = "https://api.resend.com/emails";

/**
 * The default transport: one POST, via `fetch`.
 *
 * Not the `resend` SDK. This package's entire premise is that it works with no
 * Resend account, and making every consumer install a provider SDK to reach
 * that state is the opposite. One documented endpoint against a built-in
 * `fetch` also runs unchanged on Node and on the edge, where the SDK's
 * transitive dependencies do not.
 *
 * The API key is captured here rather than passed to the transport, so an
 * injected test double is never handed the production credential.
 */
export function createResendTransport(apiKey: string): EmailTransport {
  return async (message: OutboundEmail): Promise<TransportResult> => {
    let response: Response;
    try {
      response = await fetch(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          // Resend drops a repeat of the same key for 24 hours (0.5).
          ...(message.idempotencyKey ? { "idempotency-key": message.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from: message.from,
          to: [message.to],
          subject: message.subject,
          ...(message.html !== null ? { html: message.html } : {}),
          ...(message.text !== null ? { text: message.text } : {}),
          ...(message.replyTo !== null ? { reply_to: message.replyTo } : {}),
          ...(message.bcc && message.bcc.length > 0 ? { bcc: [...message.bcc] } : {}),
          ...(message.headers && Object.keys(message.headers).length > 0 ? { headers: { ...message.headers } } : {}),
          // Resend's shape (0.6): base64 content and a snake_case content_type.
          ...(message.attachments && message.attachments.length > 0
            ? {
                attachments: message.attachments.map((file) => ({
                  filename: file.filename,
                  content: file.content,
                  content_type: file.contentType,
                })),
              }
            : {}),
        }),
        // Without a deadline a hung provider holds the request open until the
        // platform kills the whole function, so the caller never reaches the
        // line that would have logged the failure.
        signal: AbortSignal.timeout(TRANSPORT_TIMEOUT_MS),
      });
    } catch (cause) {
      throw new EmailTransportError(null, asError(cause).message, cause);
    }

    // Parsed before the status check: a 4xx from Resend carries the reason in
    // its body ("domain is not verified"), and reporting only "HTTP 403" sends
    // the reader to a dashboard to find out what we were already told.
    const body: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      throw new EmailTransportError(
        response.status,
        providerMessage(body) ?? response.statusText,
      );
    }

    return { id: readMessageId(body) };
  };
}

function providerMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const message = (body as { readonly message?: unknown }).message;
  if (typeof message === "string" && message.length > 0) return message;
  const error = (body as { readonly error?: unknown }).error;
  if (typeof error === "string" && error.length > 0) return error;
  return null;
}

function readMessageId(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const id = (body as { readonly id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/**
 * Headers the message's own fields write, refused as extras: a second
 * `Subject` or `To` is either ignored or duplicated depending on the
 * provider, and neither is what the caller meant.
 */
const RESERVED_HEADERS = new Set([
  "from",
  "to",
  "cc",
  "bcc",
  "subject",
  "reply-to",
  "sender",
  "date",
  "message-id",
  "mime-version",
  "content-type",
  "content-transfer-encoding",
  "return-path",
]);

const MAX_HEADERS = 20;
const MAX_HEADER_VALUE = 2_000;

/** The extras, checked (0.5): null when there are none. */
function validHeaders(input: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new EmailMessageInvalidError("headers", "must be an object of header names to values");
  }
  const entries = Object.entries(input);
  if (entries.length === 0) return null;
  if (entries.length > MAX_HEADERS) {
    throw new EmailMessageInvalidError("headers", `has ${entries.length} entries; at most ${MAX_HEADERS} are sent`);
  }
  const out: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [name, value] of entries) {
    if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,75}$/.test(name)) {
      throw new EmailMessageInvalidError("headers", `has a name that isn't a header name: ${JSON.stringify(name)}`);
    }
    const lower = name.toLowerCase();
    if (RESERVED_HEADERS.has(lower)) {
      throw new EmailMessageInvalidError("headers", `names ${name}, which the message's own fields write`);
    }
    if (seen.has(lower)) throw new EmailMessageInvalidError("headers", `names ${name} twice`);
    seen.add(lower);
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new EmailMessageInvalidError("headers", `gives ${name} no value`);
    }
    if (value.length > MAX_HEADER_VALUE || hasControl(value)) {
      // A CR or LF here ends the header and starts one the caller never
      // wrote: the header-injection rule `formatSenderAddress` holds for From.
      throw new EmailMessageInvalidError(
        "headers",
        `gives ${name} a value that isn't one line of at most ${MAX_HEADER_VALUE} characters`,
      );
    }
    out[name] = value;
  }
  return out;
}

/** The idempotency key, checked (0.5): null when there is none. */
function validIdempotencyKey(input: string | null | undefined): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== "string" || !/^[\x21-\x7e]{1,256}$/.test(input)) {
    throw new EmailMessageInvalidError("idempotencyKey", "must be 1 to 256 visible ASCII characters with no spaces");
  }
  return input;
}

const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS_TOTAL_BYTES = 25 * 1024 * 1024;
const MAX_FILENAME = 120;
const MIME_TOKEN = "[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*";
const MIME_TYPE = new RegExp(`^${MIME_TOKEN}/${MIME_TOKEN}(?:\\s*;\\s*${MIME_TOKEN}=(?:${MIME_TOKEN}|"[^"\\\\]*"))*$`);

const MAX_BCC = 5;

/** The blind copies, checked (0.7): null when there are none; `to` itself and repeats dropped. */
function validBcc(input: readonly string[] | string | null | undefined, toEmail: string): readonly string[] | null {
  if (input === undefined || input === null) return null;
  const list: unknown = typeof input === "string" ? [input] : input;
  if (!Array.isArray(list)) throw new EmailMessageInvalidError("bcc", "must be an address or a list of addresses");
  const seen = new Set<string>([toEmail.toLowerCase()]);
  const out: string[] = [];
  for (const raw of list as unknown[]) {
    if (typeof raw !== "string") throw new EmailMessageInvalidError("bcc", "must be an address or a list of addresses");
    if (raw.trim().length === 0) continue;
    const parsed = parseSenderAddress(raw);
    if (parsed === null) throw new EmailMessageInvalidError("bcc", `is not an address we can send to: ${JSON.stringify(raw)}`);
    const key = parsed.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(formatSenderAddress(parsed, "bcc"));
  }
  if (out.length > MAX_BCC) throw new EmailMessageInvalidError("bcc", `has ${out.length} addresses; at most ${MAX_BCC} are sent`);
  return out.length === 0 ? null : out;
}

/** The attachments, checked (0.6): null when there are none. */
function validAttachments(input: readonly EmailAttachment[] | null | undefined): readonly OutboundAttachment[] | null {
  if (input === undefined || input === null) return null;
  if (!Array.isArray(input)) throw new EmailMessageInvalidError("attachments", "must be a list of files");
  if (input.length === 0) return null;
  if (input.length > MAX_ATTACHMENTS) {
    throw new EmailMessageInvalidError("attachments", `has ${input.length} files; at most ${MAX_ATTACHMENTS} are sent`);
  }
  let total = 0;
  const out = input.map((file: EmailAttachment, index: number): OutboundAttachment => {
    if (typeof file !== "object" || file === null) {
      throw new EmailMessageInvalidError("attachments", `has an entry (#${index + 1}) that isn't a file`);
    }
    const filename = cleanFilename(file.filename);
    const contentType =
      file.contentType === undefined || file.contentType === null ? "application/octet-stream" : String(file.contentType).trim();
    if (contentType.length > 255 || hasControl(contentType) || !MIME_TYPE.test(contentType)) {
      throw new EmailMessageInvalidError(
        "attachments",
        `gives ${filename} a content type that isn't a MIME type: ${JSON.stringify(file.contentType)}`,
      );
    }
    let content: string;
    let bytes: number;
    if (file.content instanceof Uint8Array) {
      bytes = file.content.byteLength;
      content = bytesToBase64(file.content);
    } else if (typeof file.content === "string") {
      content = file.content.replace(/\s+/g, "");
      if (content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) {
        throw new EmailMessageInvalidError("attachments", `gives ${filename} content that isn't base64 (pass a Uint8Array for raw bytes)`);
      }
      bytes = (content.length / 4) * 3 - (content.endsWith("==") ? 2 : content.endsWith("=") ? 1 : 0);
    } else {
      throw new EmailMessageInvalidError("attachments", `gives ${filename} no content`);
    }
    if (bytes === 0) throw new EmailMessageInvalidError("attachments", `gives ${filename} no content`);
    if (bytes > MAX_ATTACHMENT_BYTES) {
      throw new EmailMessageInvalidError("attachments", `has ${filename} at ${bytes} bytes; one file is at most ${MAX_ATTACHMENT_BYTES}`);
    }
    total += bytes;
    return { filename, content, contentType, bytes };
  });
  if (total > MAX_ATTACHMENTS_TOTAL_BYTES) {
    throw new EmailMessageInvalidError("attachments", `come to ${total} bytes; all files together are at most ${MAX_ATTACHMENTS_TOTAL_BYTES}`);
  }
  return out;
}

/**
 * A filename safe in a MIME header and on any file system (0.6): the folder
 * part dropped ("../../etc/passwd" -> "passwd"), control characters and
 * `\ / : * ? " < > |` removed, whitespace collapsed, leading and trailing
 * dots and spaces trimmed, cut to 120 characters with the extension kept.
 * "attachment" when nothing is left.
 */
export function cleanFilename(value: unknown): string {
  const raw = typeof value === "string" ? value : "";
  const base = raw.split(/[\\/]/).pop() ?? "";
  let cleaned = "";
  for (const char of base) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) continue;
    if (/[:*?"<>|]/.test(char)) continue;
    cleaned += char;
  }
  cleaned = cleaned.replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  const chars = Array.from(cleaned);
  if (chars.length > MAX_FILENAME) {
    const dot = cleaned.lastIndexOf(".");
    const ext = dot > 0 && cleaned.length - dot <= 16 ? Array.from(cleaned.slice(dot)) : [];
    cleaned = chars.slice(0, MAX_FILENAME - ext.length).join("").replace(/[\s.]+$/g, "") + ext.join("");
  }
  return cleaned.length > 0 ? cleaned : "attachment";
}

/** Bytes to base64 with only `btoa` (Node 16+ and every edge runtime), in chunks so a large file can't overflow the argument list. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Any C0 control character or DEL. A scan, so this file holds none itself. */
function hasControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Whitespace is not a body, and `""` is not a template name. */
function nonEmpty(value: string | undefined): string | null {
  if (value === undefined) return null;
  return value.trim().length > 0 ? value : null;
}

/** A transport may throw anything; the log column takes a string. */
function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}
