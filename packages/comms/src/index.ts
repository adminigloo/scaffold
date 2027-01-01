import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { z } from "zod";
import { plainTextToEmailHtml } from "./html.js";
import { missingVariables, renderTemplate, type TemplateVars } from "./render.js";
import { commsMessages, commsScheduled, commsTemplates } from "./schema.js";
import { enforceCompliance, normalizePhone, smsComplianceSchema, type SmsCompliance } from "./sms.js";
import type { CommsFailure } from "./alerts.js";

export * from "./render.js";
export * from "./sms.js";
export * from "./html.js";
export * from "./layout.js";
export { commsMessages, commsScheduled, commsTemplates } from "./schema.js";
export { commsPermissions } from "./permissions.js";
export type { CommsPermission, CommsPermissionDefinition } from "./permissions.js";
export { createCommsAdminHandlers } from "./handlers.js";
export type {
  CommsAdminHandlers,
  CommsAuthorizeResult,
  CommsDelivery,
  CreateCommsAdminHandlersOptions,
} from "./handlers.js";
export { COMMS_ADMIN_ROUTES } from "./routes.js";
export type { CommsAdminRouteKind, CommsRoute } from "./routes.js";
export type * from "./wire.js";
export { COMMS_MESSAGE_FAILED_KIND, commsAlertKinds, commsFailureAlert, templateLabel } from "./alerts.js";
export type {
  CommsAlertChannel,
  CommsAlertDraft,
  CommsAlertKind,
  CommsAlertKinds,
  CommsAlertRouting,
  CommsFailure,
} from "./alerts.js";

export type CommsDb = PgDatabase<any, any, any>;

export type TemplateRow = typeof commsTemplates.$inferSelect;
export type MessageRow = typeof commsMessages.$inferSelect;
export type ScheduledRow = typeof commsScheduled.$inferSelect;

export type CommsChannel = "email" | "sms";
const channelSchema = z.enum(["email", "sms"]);

export interface OutboundEmail {
  /**
   * The business this message is for (Tenancy 2a). A sender serving many
   * companies on one provider account tags or routes by it; most ignore it.
   */
  readonly tenantId: string;
  /**
   * The From display name to use for THIS message (D8): the company's name,
   * from `identity(tenantId)`. null = the sender's own default. Pass it as
   * @adminigloo/email's `fromName`; the address stays your verified one.
   */
  readonly fromName: string | null;
  /**
   * Where replies to THIS message go: the company's contact address. null =
   * the sender's default (EMAIL_REPLY_TO). Pass it as @adminigloo/email's
   * `replyTo`.
   */
  readonly replyTo: string | null;
  to: string;
  subject: string;
  /** The rendered plain text — send it as the `text` part. */
  body: string;
  /**
   * The HTML part — send it as the `html` part: the sender's design when the
   * send had one (`SendInput.html`, 0.7), else `body` as escaped HTML (see
   * plainTextToEmailHtml). Either way escaped by construction.
   */
  html: string;
  /**
   * Stable for one message across every retry and reclaim: the queue row's id
   * for a queued message, the caller's own key for a sendNow that passed one,
   * absent otherwise. Hand it to a provider that deduplicates. Resend takes it
   * as the `Idempotency-Key` header — `resend.emails.send(payload, {
   * idempotencyKey })` — and answers a repeat within 24 hours with the
   * original response instead of sending again. The queue already refuses to
   * re-send a row it has logged as sent; the key covers the last gap, a send
   * whose log write failed as well.
   */
  idempotencyKey?: string;
}
export interface OutboundSms {
  /** The business this text is for (Tenancy 2a). */
  readonly tenantId: string;
  to: string;
  /** Already compliant: starts with the sender name and carries the opt-out line. */
  body: string;
  /**
   * As on OutboundEmail. Twilio's Messages API takes no idempotency key, so for
   * SMS the queue's own already-sent check is the protection; use it for your
   * own dedupe if your provider has one.
   */
  idempotencyKey?: string;
}

/**
 * What a sender may resolve with. Throwing is one way to report a failure but
 * NOT the only one: Resend's SDK resolves `{ data: null, error }` instead of
 * throwing, and @adminigloo/email resolves `{ status: "failed", error }`. A
 * sender that passed either straight through used to be logged `sent` for mail
 * that never left. So a result carrying a truthy `error`, `ok: false` or
 * `status: "failed"` is a failure; `status: "skipped"` is a skip; anything else
 * is a send, with the provider id read from `id`, `messageId`, `sid` or
 * `data.id`.
 */
export type SenderResult =
  | void
  | null
  | undefined
  | {
      id?: string | null;
      messageId?: string | null;
      sid?: string | null;
      data?: { id?: string | null } | null;
      ok?: boolean;
      status?: string;
      error?: unknown;
    };

export type EmailSender = (message: OutboundEmail) => Promise<SenderResult>;
export type SmsSender = (message: OutboundSms) => Promise<SenderResult>;

/**
 * Who a tenant's messages come from (Tenancy 2a, D8). On a platform where
 * many companies send through one verified address, the company's NAME goes
 * on that address and replies go to the company, never to the platform owner.
 */
export interface SenderIdentity {
  /** The From display name for email; the sender name every text starts with. */
  readonly name: string | null;
  /** Where replies go. */
  readonly replyTo: string | null;
}

interface CommsDeliveryConfig {
  email?: EmailSender;
  /**
   * Subject for an email whose template subject renders empty (every
   * placeholder in it was missing). Defaults to DEFAULT_EMAIL_SUBJECT — an
   * email with no subject is the first thing a spam filter drops.
   */
  defaultEmailSubject?: string;
  /**
   * Who this tenant's messages come from. Asked once per message (once per
   * tenant per drain) before sending. null → the sender's own defaults.
   *
   * A THROW fails the message ("couldn't read who this business sends as"),
   * and the queue retries it: sending a company's email under the platform's
   * name and reply-to is the one outcome worse than a delay, because the
   * customer's answer then reaches the wrong business.
   *
   * Without it, 0.2's behaviour: every message under the sender's defaults.
   */
  identity?: (tenantId: string) => SenderIdentity | null | Promise<SenderIdentity | null>;
  /**
   * A business's SENDING ALLOWANCE (Tenancy 2a review SEC-2A-03), asked right
   * before a message is handed to the sender — after every other check, so a
   * message that was never going out (switched off, a bad address, no sender)
   * spends nothing. `true` sends.
   *
   * WHY. On a platform where anyone can sign up a company, every company's
   * email leaves from the platform's ONE verified domain. Without a ceiling a
   * single company could send thousands of messages in an hour under any name
   * it chose, and the provider's answer — throttling or suspending the shared
   * account — stops every other company's reminders, quotes and invoices with
   * it. The host counts on its own limiter (create-app: per company, per hour
   * and per day, like Tenancy 1's invitation caps).
   *
   * `false` is NOT SENT: the log row is `failed` with "held: …" so the owner
   * sees it in Messages, and a QUEUED message is retried later with the usual
   * backoff (the allowance refills), never dropped on the first refusal. A
   * throw is treated as `true`: a broken limiter must not stop every
   * company's mail.
   *
   * Without it, 0.2's behaviour: no ceiling.
   */
  allowance?: (message: {
    readonly tenantId: string;
    readonly channel: CommsChannel;
    readonly to: string;
    readonly templateKey: string;
  }) => boolean | Promise<boolean>;
  /**
   * Told once a message has FAILED FOR GOOD (Tenancy 2b-1, 12.1): every failed
   * `sendNow` / `deliverNow`, and a queued message the drain gives up on
   * (permanent, or out of attempts, or abandoned out of attempts). Not told
   * about a failure the queue will retry, nor about a skip (no provider set
   * up is not a failure). Awaited; a throw is swallowed (the host's own
   * reporter's job), so it can never fail a send or a drain.
   *
   * WHY. Before 0.4 a failed customer email was only a log row: the owner
   * learned the reminder never went when the customer didn't show up. The
   * host turns this into an alert for the people who manage messages
   * (`commsFailureAlert`), so somebody hears while there's time to call.
   *
   * Told AFTER the outcome is recorded (the log row, the queue row's final
   * status), so whatever the host reads back is already the truth. A 0.1.x
   * `sending` row the drain fails as "state unknown" is NOT told: it may well
   * have gone, and "didn't go" would be a guess.
   */
  onFailed?: (failure: CommsFailure) => void | Promise<void>;
  /**
   * Told once a message has GONE (0.5): every `sendNow` / `deliverNow` and
   * every queued message the drain sends, after its log row is written.
   * Never told about a skip or a failure. Awaited; a throw is swallowed, so
   * it can never fail a send or a drain.
   *
   * WHY. The customer list (@adminigloo/customers) puts each message on the
   * timeline of the customer it went to: one seam here, instead of every
   * feature that sends wrapping its own calls.
   */
  onSent?: (sent: CommsSent) => void | Promise<void>;
}

/** A message that went (`onSent`). No body: the log row has it. */
export interface CommsSent {
  readonly tenantId: string;
  /** The delivery-log row. */
  readonly messageId: string;
  readonly scheduledId: string | null;
  readonly channel: CommsChannel;
  readonly to: string;
  readonly templateKey: string;
  readonly subject: string | null;
  readonly at: Date;
}

/** The log's words for a message the business's sending allowance held back. */
export const ALLOWANCE_HELD_MESSAGE =
  "held: this business has sent as many messages as this site allows for now — it can send again later";

/**
 * The senders, injected by the host. Provider-agnostic on purpose: pass a
 * Resend-backed email sender and a Twilio-backed SMS sender, or pass neither.
 * A channel with no sender logs the message as `skipped` rather than throwing —
 * so every feature that sends mail keeps working before the credential exists,
 * the same configuration-not-flags rule @adminigloo/email follows.
 *
 * An `sms` sender REQUIRES `smsCompliance` — a type error without it. Every
 * text then starts with the business name and carries opt-out language (A2P
 * 10DLC / TCPA). Code that gets past the type (plain JS, a cast) is refused at
 * runtime: each SMS is logged `failed` with "sms compliance not configured"
 * and nothing is sent.
 */
export type CommsSenders = CommsDeliveryConfig &
  (
    | { sms?: undefined; smsCompliance?: SmsCompliance }
    | { sms: SmsSender; smsCompliance: SmsCompliance }
  );

export const DEFAULT_EMAIL_SUBJECT = "A message for you";

// --- Templates -------------------------------------------------------------

export const upsertTemplateSchema = z.object({
  tenantId: z.string().min(1).max(200),
  key: z.string().min(1).max(80).regex(/^[a-z0-9_]+$/, "lowercase, digits, underscores"),
  channel: channelSchema.default("email"),
  subject: z.string().max(300).nullish(),
  body: z.string().min(1).max(20000),
});
export type UpsertTemplateInput = z.input<typeof upsertTemplateSchema>;

/**
 * An email template needs a subject. A refinement rather than a field rule
 * because it depends on the channel — and exported (the base schema stays a
 * plain object) so a host deriving its own input with
 * `upsertTemplateSchema.omit({ tenantId: true })` applies the same rule via
 * `.superRefine(requireEmailSubject)`.
 */
export function requireEmailSubject(
  value: { channel?: string | undefined; subject?: string | null | undefined },
  ctx: z.RefinementCtx,
): void {
  if ((value.channel ?? "email") === "email" && !value.subject?.trim()) {
    ctx.addIssue({ code: "custom", path: ["subject"], message: "An email template needs a subject" });
  }
}

const upsertTemplateInputSchema = upsertTemplateSchema.superRefine(requireEmailSubject);

export async function upsertTemplate(db: CommsDb, input: UpsertTemplateInput): Promise<TemplateRow> {
  const values = upsertTemplateInputSchema.parse(input);
  const [row] = await db
    .insert(commsTemplates)
    .values({ ...values, subject: values.subject ?? null })
    .onConflictDoUpdate({
      target: [commsTemplates.tenantId, commsTemplates.key],
      // isActive is deliberately NOT here. It used to be forced back to true,
      // so fixing a typo in a template someone had switched off silently
      // switched it back on — and its queued messages started sending again.
      // The switch moves only through setTemplateActive.
      set: {
        channel: values.channel,
        subject: values.subject ?? null,
        body: values.body,
        updatedAt: new Date(),
      },
    })
    .returning();
  return row as TemplateRow;
}

const setTemplateActiveSchema = z.object({
  tenantId: z.string().min(1).max(200),
  key: z.string().min(1).max(80),
  active: z.boolean(),
});

/**
 * The kill switch: an inactive template sends nothing — its queued messages
 * end `skipped` and a sendNow logs a skip. Returns false when the tenant has
 * no such template.
 */
export async function setTemplateActive(
  db: CommsDb,
  tenantId: string,
  key: string,
  active: boolean,
): Promise<boolean> {
  const parsed = setTemplateActiveSchema.parse({ tenantId, key, active });
  const rows = (await db
    .update(commsTemplates)
    .set({ isActive: parsed.active, updatedAt: new Date() })
    .where(and(eq(commsTemplates.tenantId, parsed.tenantId), eq(commsTemplates.key, parsed.key)))
    .returning({ id: commsTemplates.id })) as { id: string }[];
  return rows.length > 0;
}

export async function listTemplates(db: CommsDb, tenantId: string): Promise<TemplateRow[]> {
  return (await db
    .select()
    .from(commsTemplates)
    .where(eq(commsTemplates.tenantId, tenantId))
    .orderBy(asc(commsTemplates.key))) as TemplateRow[];
}

export async function getTemplate(db: CommsDb, tenantId: string, key: string): Promise<TemplateRow | null> {
  const [row] = await db
    .select()
    .from(commsTemplates)
    .where(and(eq(commsTemplates.tenantId, tenantId), eq(commsTemplates.key, key)))
    .limit(1);
  return (row as TemplateRow) ?? null;
}

/** Sensible starting templates a business edits, seeded once per tenant. */
export const DEFAULT_TEMPLATES: ReadonlyArray<{ key: string; channel: "email" | "sms"; subject?: string; body: string }> = [
  {
    key: "booking_confirmation",
    channel: "email",
    subject: "Your visit is booked — {{date}}",
    body: "Hi {{name}},\n\nYou're on the calendar for {{date}} at {{time}}. We'll see you at {{address}}.\n\nReply to this email if anything changes.",
  },
  {
    key: "booking_reminder",
    channel: "email",
    subject: "Reminder: your visit is {{date}}",
    body: "Hi {{name}},\n\nJust a reminder that we're scheduled for {{date}} at {{time}}. See you soon!",
  },
  {
    key: "review_request",
    channel: "email",
    subject: "How did we do?",
    body: "Hi {{name}},\n\nThanks for choosing us. If you have a moment, we'd love a quick review: {{reviewUrl}}",
  },
];

export async function seedDefaultTemplates(db: CommsDb, tenantId: string): Promise<number> {
  // Insert-if-absent per (tenant, key) rather than a batch gated on "is the
  // table empty". Two concurrent first-requests on a cold start both saw an
  // empty table and the loser's batch insert threw on the unique key — which,
  // because requestBooking awaits this AFTER creating the booking, rejected the
  // mutation and dropped the customer's confirmation. onConflictDoNothing makes
  // the race a no-op and also backfills a single missing template.
  const inserted = await db
    .insert(commsTemplates)
    .values(
      DEFAULT_TEMPLATES.map((t) => ({
        tenantId,
        key: t.key,
        channel: t.channel,
        subject: t.subject ?? null,
        body: t.body,
      })),
    )
    .onConflictDoNothing({ target: [commsTemplates.tenantId, commsTemplates.key] })
    .returning({ id: commsTemplates.id });
  return (inserted as { id: string }[]).length;
}

// --- Recipients ------------------------------------------------------------

/**
 * The recipient rule per channel. SMS normalises to E.164 (what Twilio
 * requires) and refuses what cannot be a phone number; email must be an
 * address. Applied at enqueue time, so a typo'd number is refused while the
 * customer is still on the form — not discovered by the cron the night before
 * the visit.
 */
export function recipientSchema(channel: CommsChannel) {
  if (channel === "sms") {
    return z.string().transform((to, ctx) => {
      const phone = normalizePhone(to);
      if (!phone) {
        ctx.addIssue({
          code: "custom",
          message: "not a phone number — use E.164 (+18015551234) or a 10-digit US number",
        });
        return z.NEVER;
      }
      return phone;
    });
  }
  return z.string().trim().max(320).email("not an email address");
}

/** A validation failure raised by hand, shaped like the ones zod raises. */
function refuse(path: string, message: string): never {
  throw new z.ZodError([{ code: "custom", path: [path], message, input: undefined }]);
}

// --- Sending ---------------------------------------------------------------

async function logMessage(
  db: CommsDb,
  row: {
    tenantId: string;
    channel: string;
    toAddress: string;
    templateKey: string | null;
    subject: string | null;
    body: string;
    status: string;
    error: string | null;
    providerId: string | null;
    missingVars?: string[] | null;
    /** The queue row this entry is about — how a reclaimed row learns it was already sent. */
    scheduledId?: string | null;
    /** The identity an email went out under (D8); null for the sender's default. */
    fromName?: string | null;
    replyTo?: string | null;
  },
): Promise<MessageRow> {
  const [inserted] = await db
    .insert(commsMessages)
    .values({
      ...row,
      toAddress: row.toAddress.slice(0, 320),
      error: row.error === null ? null : row.error.slice(0, 1000),
      missingVars: row.missingVars && row.missingVars.length > 0 ? row.missingVars : null,
    })
    .returning();
  return inserted as MessageRow;
}

export interface SendInput {
  tenantId: string;
  to: string;
  templateKey: string;
  vars?: TemplateVars;
  /**
   * The channel the caller expects. The queue passes the channel a message was
   * enqueued under: if the template has since been switched (email → SMS), the
   * recipient on the row is the wrong KIND of address, so the send fails as
   * "channel changed" instead of texting an email address.
   */
  channel?: CommsChannel;
  /** Skip (logged) if this template reached this recipient within the window. */
  minIntervalMs?: number;
  /**
   * Handed to the sender as `idempotencyKey` (see OutboundEmail) — e.g.
   * `booking:${id}:confirmation`, so a retried request is not a second email.
   * At most 256 characters, Resend's limit.
   */
  idempotencyKey?: string;
  /**
   * Where a reply to THIS message goes, over the business's own reply-to
   * (Tenancy 2a review T2A-BO-12). For a notice to the business's OWN office —
   * "New lead: Pat Rivera" — the useful reply is to Pat, not back to the
   * office's own address. Ignored unless it is a valid address; the log row
   * records what was used.
   */
  replyTo?: string | null;
  /**
   * Builds THIS email's HTML part (0.7), from what a plain-text template
   * can't carry: a quote's line items, a button where the text has a raw
   * link, the business's logo and color (`renderEmailDocument`). Called once,
   * after the template is rendered, with the template as stored (an owner may
   * have edited it) and the subject and plain text exactly as they go.
   * Without it, or when it returns null or "" or throws, the HTML part is the
   * text as escaped paragraphs (`plainTextToEmailHtml`), as before 0.7: a
   * broken layout never stops the email. The plain text stays the template's,
   * and only the text and subject are logged; the HTML is never stored.
   * Email only (a text message ignores it). A queued message can't carry a
   * function: its `beforeSend` hands one back instead.
   */
  html?: EmailHtmlRenderer;
}

/** What an `EmailHtmlRenderer` is told about the email it builds the HTML part for. */
export interface EmailHtmlContext {
  readonly tenantId: string;
  readonly templateKey: string;
  /** The template as stored now: compare it with your default to tell whether the owner edited it. */
  readonly template: { readonly subject: string | null; readonly body: string };
  /** The rendered subject, as sent. */
  readonly subject: string;
  /** The rendered plain text, as sent (the `text` part). */
  readonly text: string;
  /**
   * The variables the subject and text were rendered with, as they finally
   * went: a send's own `vars`, or for a queued message the queued ones with
   * `beforeSend`'s merged over them, after any wrapper a host put around
   * `beforeSend`. Build the HTML from these (not from a copy taken earlier),
   * so the HTML part never says something the text part doesn't.
   */
  readonly vars: Readonly<TemplateVars>;
}

/** See `SendInput.html`. Synchronous: load what it needs before the send. */
export type EmailHtmlRenderer = (context: EmailHtmlContext) => string | null | undefined;

/** The HTML part: the caller's, when it built one, else the text as escaped paragraphs. */
function emailHtmlPart(renderer: EmailHtmlRenderer | undefined, context: EmailHtmlContext): string {
  if (typeof renderer === "function") {
    try {
      const built = renderer(context);
      if (typeof built === "string" && built.trim() !== "") return built;
    } catch {
      // The caller's own reporter is the place to hear about it; the email still goes.
    }
  }
  return plainTextToEmailHtml(context.text);
}

/** 400 days — a longer "don't repeat" window than any business message needs. */
const MAX_INTERVAL_MS = 400 * 24 * 60 * 60 * 1000;

const sendInputSchema = z.object({
  tenantId: z.string().min(1).max(200),
  // The recipient's FORMAT is judged per channel once the template is known,
  // and a bad one is logged as a failure, not thrown — see deliver().
  to: z.string(),
  templateKey: z.string().min(1).max(80),
  channel: channelSchema.optional(),
  minIntervalMs: z.number().int().min(0).max(MAX_INTERVAL_MS).optional(),
  idempotencyKey: z.string().trim().min(1).max(256).optional(),
  // Checked again below with the email rule; anything that fails it is
  // ignored (the business's own reply-to stays), never a refusal to send.
  replyTo: z.string().max(320).nullish(),
});

/**
 * The provider accepted the message but writing the delivery log then failed.
 * Kept distinct so the queue records the row `sent` instead of retrying it —
 * a retry here would text the customer twice.
 */
class SentButUnloggedError extends Error {
  constructor(cause: unknown) {
    super(`sent, but writing the delivery log failed: ${describeError(cause)}`, { cause });
    this.name = "SentButUnloggedError";
  }
}

function describeError(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === "string") return cause;
  if (typeof cause === "object" && cause !== null && "message" in cause) {
    return String((cause as { message: unknown }).message);
  }
  try {
    return JSON.stringify(cause) ?? String(cause);
  } catch {
    return String(cause);
  }
}

type SenderVerdict =
  | { outcome: "sent"; providerId: string | null }
  | { outcome: "skipped"; reason: string }
  | { outcome: "failed"; error: string };

function interpretSenderResult(result: SenderResult): SenderVerdict {
  const value = result as unknown;
  if (typeof value !== "object" || value === null) return { outcome: "sent", providerId: null };
  const r = value as Exclude<SenderResult, void | null | undefined>;
  if (r.error !== undefined && r.error !== null && r.error !== false) {
    return { outcome: "failed", error: describeError(r.error) };
  }
  if (r.ok === false) return { outcome: "failed", error: "the sender reported the message was not sent" };
  if (r.status === "failed") return { outcome: "failed", error: "the sender reported status failed" };
  if (r.status === "skipped") {
    return { outcome: "skipped", reason: "the sender skipped it (its provider is not configured)" };
  }
  return { outcome: "sent", providerId: r.id ?? r.messageId ?? r.sid ?? r.data?.id ?? null };
}

/**
 * One send decision. `permanent` says whether trying again could ever change
 * the outcome — the queue retries only the failures where it could.
 */
interface Delivery {
  message: MessageRow;
  permanent: boolean;
}

/**
 * Identities resolved during one drain, by tenant: a run of 200 rows for 3
 * companies asks 3 times. The PROMISE is cached, a rejection included, so a
 * tenant whose identity throws fails each of its rows (retried next tick)
 * without asking again per row.
 */
type IdentityCache = Map<string, Promise<SenderIdentity | null>>;

function identityFor(senders: CommsSenders, tenantId: string, cache: IdentityCache | null): Promise<SenderIdentity | null> {
  const resolve = senders.identity;
  if (!resolve) return Promise.resolve(null);
  const cached = cache?.get(tenantId);
  if (cached) return cached;
  // Wrapped so a SYNC throw becomes a rejection like an async one.
  const pending = Promise.resolve().then(() => resolve(tenantId));
  // A rejection nobody else awaits yet must not surface as unhandled.
  pending.catch(() => undefined);
  cache?.set(tenantId, pending);
  return pending;
}

/** Control characters out, whitespace collapsed, trimmed, capped; null when nothing is left. */
function cleanSenderName(value: string | null | undefined, max: number): string | null {
  if (typeof value !== "string") return null;
  let cleaned = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    cleaned += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? " " : char;
  }
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  const chars = Array.from(cleaned);
  if (chars.length > max) cleaned = chars.slice(0, max).join("").trim();
  return cleaned.length > 0 ? cleaned : null;
}

const replyToCheck = z.string().trim().max(320).email();

/**
 * The identity as it is handed to a sender. A reply-to that fails comms' own
 * email check is passed as null (the sender's default) rather than refused:
 * the company settings already validate the address, and this is belt and
 * braces against a host that hands over something else. The log row then
 * shows `reply_to` empty, which the owner can see in Messages.
 */
function usableIdentity(identity: SenderIdentity | null): { name: string | null; replyTo: string | null } {
  if (!identity) return { name: null, replyTo: null };
  const reply = typeof identity.replyTo === "string" ? replyToCheck.safeParse(identity.replyTo) : null;
  return { name: cleanSenderName(identity.name, 64), replyTo: reply?.success ? reply.data : null };
}

function formatInterval(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 120) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}

async function deliver(
  db: CommsDb,
  input: SendInput,
  senders: CommsSenders,
  now: Date,
  scheduledId: string | null = null,
  identities: IdentityCache | null = null,
): Promise<Delivery> {
  const parsed = sendInputSchema.parse(input);
  const vars = input.vars ?? {};
  const template = await getTemplate(db, parsed.tenantId, parsed.templateKey);

  type LogFields = {
    toAddress?: string;
    subject?: string | null;
    body?: string;
    providerId?: string | null;
    missingVars?: string[];
    fromName?: string | null;
    replyTo?: string | null;
  };
  const settle = async (status: string, error: string | null, permanent: boolean, fields: LogFields = {}): Promise<Delivery> => ({
    message: await logMessage(db, {
      tenantId: parsed.tenantId,
      channel: template?.channel ?? parsed.channel ?? "email",
      toAddress: parsed.to,
      templateKey: parsed.templateKey,
      subject: null,
      body: "",
      providerId: null,
      ...fields,
      status,
      error,
      scheduledId,
    }),
    permanent,
  });

  if (!template) {
    return settle("failed", `no template "${parsed.templateKey}"`, true);
  }
  if (!template.isActive) {
    return settle("skipped", `template "${parsed.templateKey}" is switched off`, true);
  }
  const channel = template.channel as CommsChannel;
  if (parsed.channel && parsed.channel !== channel) {
    return settle(
      "failed",
      `channel changed: queued as ${parsed.channel}, template "${parsed.templateKey}" is now ${channel}`,
      true,
    );
  }
  const recipient = recipientSchema(channel).safeParse(parsed.to);
  if (!recipient.success) {
    return settle(
      "failed",
      `invalid recipient for ${channel}: ${recipient.error.issues[0]?.message ?? "rejected"}`,
      true,
    );
  }
  const to = recipient.data;

  // Who this business sends as (D8), asked before anything is rendered or
  // sent. A throw is a TRANSIENT failure (permanent: false), so the queue
  // retries it instead of sending under the platform's identity.
  let identity: { name: string | null; replyTo: string | null };
  try {
    identity = usableIdentity(await identityFor(senders, parsed.tenantId, identities));
  } catch (cause) {
    return settle("failed", `couldn't read who this business sends as: ${describeError(cause)}`, false, { toAddress: to });
  }
  // This message's own reply-to (an office notice's customer), when it is a
  // real address; otherwise the business's.
  if (typeof parsed.replyTo === "string") {
    const own = replyToCheck.safeParse(parsed.replyTo);
    if (own.success) identity = { ...identity, replyTo: own.data };
  }

  const missingVars = missingVariables([template.subject, template.body], vars);
  let body = renderTemplate(template.body, vars);
  let subject: string | null = null;
  if (channel === "email") {
    const rendered = template.subject ? renderTemplate(template.subject, vars).trim() : "";
    subject = rendered || senders.defaultEmailSubject?.trim() || DEFAULT_EMAIL_SUBJECT;
  }

  if (channel === "sms") {
    const compliance = smsComplianceSchema.safeParse(senders.smsCompliance);
    if (compliance.success) {
      // Applied even when no sender is wired, so a skipped row shows exactly
      // what WOULD have gone out. The company's name, when the identity has
      // one, is the name every text starts with (D8); the compliance config
      // is still what allows texts at all.
      const senderName = cleanSenderName(identity.name?.replace(/:+$/, ""), 60) ?? compliance.data.senderName;
      body = enforceCompliance(body, senderName, compliance.data.optOutText);
    } else if (senders.sms) {
      return settle(
        "failed",
        `sms compliance not configured: ${compliance.error.issues[0]?.message ?? "smsCompliance.senderName is required"}`,
        true,
        { toAddress: to, body, missingVars },
      );
    }
  }

  // The log records the identity an EMAIL carried; a text has no From name
  // or reply-to (its sender name is already in the body).
  const rendered: LogFields =
    channel === "email"
      ? { toAddress: to, subject, body, missingVars, fromName: identity.name, replyTo: identity.replyTo }
      : { toAddress: to, subject, body, missingVars };

  if (parsed.minIntervalMs) {
    const since = new Date(now.getTime() - parsed.minIntervalMs);
    const [recent] = (await db
      .select({ id: commsMessages.id })
      .from(commsMessages)
      .where(
        and(
          eq(commsMessages.tenantId, parsed.tenantId),
          eq(commsMessages.toAddress, to),
          eq(commsMessages.templateKey, parsed.templateKey),
          eq(commsMessages.status, "sent"),
          gte(commsMessages.createdAt, since),
        ),
      )
      .limit(1)) as { id: string }[];
    if (recent) {
      return settle(
        "skipped",
        `"${parsed.templateKey}" already reached ${to} within the last ${formatInterval(parsed.minIntervalMs)}`,
        true,
        rendered,
      );
    }
  }

  const sender = channel === "sms" ? senders.sms : senders.email;
  if (!sender) {
    return settle("skipped", `no ${channel} provider configured`, true, rendered);
  }

  // The business's sending allowance (SEC-2A-03): asked last, so only a
  // message that would really leave counts against it. Held is a TRANSIENT
  // failure — a queued reminder is tried again once the allowance refills.
  if (senders.allowance) {
    let allowed = true;
    try {
      allowed = (await senders.allowance({ tenantId: parsed.tenantId, channel, to, templateKey: parsed.templateKey })) !== false;
    } catch {
      allowed = true;
    }
    if (!allowed) return settle("failed", ALLOWANCE_HELD_MESSAGE, false, rendered);
  }

  const key = parsed.idempotencyKey ? { idempotencyKey: parsed.idempotencyKey } : {};
  let verdict: SenderVerdict;
  try {
    verdict = interpretSenderResult(
      channel === "sms"
        ? await senders.sms!({ tenantId: parsed.tenantId, to, body, ...key })
        : await senders.email!({
            tenantId: parsed.tenantId,
            fromName: identity.name,
            replyTo: identity.replyTo,
            to,
            subject: subject ?? DEFAULT_EMAIL_SUBJECT,
            body,
            html: emailHtmlPart(input.html, {
              tenantId: parsed.tenantId,
              templateKey: parsed.templateKey,
              template: { subject: template.subject ?? null, body: template.body },
              subject: subject ?? DEFAULT_EMAIL_SUBJECT,
              text: body,
              vars,
            }),
            ...key,
          }),
    );
  } catch (cause) {
    verdict = { outcome: "failed", error: describeError(cause) };
  }

  if (verdict.outcome === "failed") return settle("failed", verdict.error, false, rendered);
  if (verdict.outcome === "skipped") return settle("skipped", verdict.reason, true, rendered);
  let sent: Delivery;
  try {
    sent = await settle("sent", null, true, { ...rendered, providerId: verdict.providerId });
  } catch (cause) {
    throw new SentButUnloggedError(cause);
  }
  await tellSent(senders, {
    tenantId: sent.message.tenantId,
    messageId: sent.message.id,
    scheduledId,
    channel,
    to: sent.message.toAddress,
    templateKey: parsed.templateKey,
    subject: sent.message.subject ?? null,
    at: now,
  });
  return sent;
}

/** Hand a sent message to `onSent`, awaited, never throwing (`tellFailed`'s rule). */
async function tellSent(senders: CommsSenders, sent: CommsSent): Promise<void> {
  const told = senders.onSent;
  if (!told) return;
  try {
    await told(sent);
  } catch {
    // Swallowed on purpose: see CommsDeliveryConfig.onSent.
  }
}

/**
 * Render a template and send it on its channel, logging the outcome. No sender
 * for the channel → logged `skipped`; the sender throws or reports an error →
 * logged `failed`; it returns → logged `sent`. A missing template, an invalid
 * recipient or an SMS sender with no compliance config → logged `failed`; a
 * template that is switched off, or a recipient already reached within
 * `minIntervalMs` → logged `skipped`. Always returns the log row; never throws
 * on a send failure (the caller's flow must not break because a message didn't
 * go out).
 *
 * This is the call for IMMEDIATE messages (a booking confirmation): send it in
 * the request, not via enqueueMessage with sendAt = now — the queue only moves
 * when the cron runs.
 */
export async function sendNow(db: CommsDb, input: SendInput, senders: CommsSenders): Promise<MessageRow> {
  return (await deliverNow(db, input, senders)).message;
}

/**
 * `sendNow`, plus whether trying again could change the outcome (Tenancy
 * 2b-1, 12.2): deliver's own `permanent`, turned around. `retryable` is true
 * only for a FAILED message whose failure might pass (the business's sending
 * allowance held it, the provider threw or refused it, who the business sends
 * as couldn't be read), and false for a send, a skip, and a failure that
 * would fail the same way every time (no such template, an address that
 * isn't one, the channel changed, texts not set up properly).
 *
 * WHY a second function rather than a wider `sendNow`. A caller that keeps
 * its own retry (the alerts package's email copies, the office notices of
 * scheduling and the estimator) needs to know whether a retry is worth
 * making: a held message or a provider hiccup is tried again by its cron, a
 * refused address is not. `sendNow`'s answer stays the log row, so no 0.3
 * caller changes.
 *
 * A failure is told to `onFailed` before this answers.
 */
export async function deliverNow(
  db: CommsDb,
  input: SendInput,
  senders: CommsSenders,
): Promise<{ readonly message: MessageRow; readonly retryable: boolean }> {
  const now = new Date();
  const { message, permanent } = await deliver(db, input, senders, now);
  if (message.status === "failed") {
    await tellFailed(senders, {
      tenantId: message.tenantId,
      messageId: message.id,
      scheduledId: null,
      channel: message.channel as CommsChannel,
      to: message.toAddress,
      templateKey: message.templateKey ?? input.templateKey,
      error: message.error ?? "send failed",
      at: now,
    });
  }
  return { message, retryable: message.status === "failed" && !permanent };
}

/**
 * Hand a final failure to `onFailed`, awaited, never throwing (12.1): the
 * host's reporter failing must not turn a logged failure into a thrown send
 * or stop the drain's next row.
 */
async function tellFailed(senders: CommsSenders, failure: CommsFailure): Promise<void> {
  const told = senders.onFailed;
  if (!told) return;
  try {
    await told(failure);
  } catch {
    // Swallowed on purpose: see CommsDeliveryConfig.onFailed.
  }
}

export async function listMessages(db: CommsDb, tenantId: string, limit = 100): Promise<MessageRow[]> {
  return (await db
    .select()
    .from(commsMessages)
    .where(eq(commsMessages.tenantId, tenantId))
    .orderBy(desc(commsMessages.createdAt), desc(commsMessages.id))
    .limit(limit)) as MessageRow[];
}

// --- Scheduling a message for later ----------------------------------------

/**
 * How far in the past a sendAt may be and still be queued. Covers a caller
 * that computed "now" a moment before calling — not a reminder whose moment
 * has genuinely passed.
 */
export const ENQUEUE_PAST_GRACE_MS = 5 * 60 * 1000;

export const enqueueSchema = z.object({
  tenantId: z.string().min(1).max(200),
  to: z.string().trim().min(1).max(320),
  templateKey: z.string().min(1).max(80),
  vars: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).default({}),
  sendAt: z.coerce.date(),
  /** Expected channel: refused if the template's differs; used as-is while the template does not exist yet. */
  channel: channelSchema.optional(),
  /** What the message is about, for cancelScheduled — ("booking", booking.id). Both or neither. */
  refType: z.string().trim().min(1).max(80).optional(),
  refId: z.string().trim().min(1).max(200).optional(),
  /**
   * Idempotency key, unique per tenant. Enqueueing a key that already exists
   * returns the existing row's id and queues nothing. The key is permanent —
   * cancelling does not free it — so the key for something that can move
   * should carry its version: `booking:${id}:reminder:${startsAt}`.
   */
  dedupeKey: z.string().trim().min(1).max(200).optional(),
  /** At send time, skip if this template reached this recipient within the window. */
  minIntervalMs: z.number().int().min(1).max(MAX_INTERVAL_MS).optional(),
  /** Past this, expire instead of sending late. Must be after sendAt. */
  expiresAt: z.coerce.date().optional(),
  /**
   * Default true: a sendAt already in the past (beyond a small grace) queues
   * nothing and returns null — a "24h before" reminder for a visit booked 3h
   * out must not fire the moment the cron next runs.
   */
  skipIfPast: z.boolean().default(true),
});
export type EnqueueInput = z.input<typeof enqueueSchema>;

const enqueueInputSchema = enqueueSchema.superRefine((value, ctx) => {
  if ((value.refType === undefined) !== (value.refId === undefined)) {
    ctx.addIssue({
      code: "custom",
      path: [value.refType === undefined ? "refType" : "refId"],
      message: "refType and refId go together",
    });
  }
  if (value.expiresAt && value.expiresAt.getTime() <= value.sendAt.getTime()) {
    ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "expiresAt must be after sendAt" });
  }
});

export interface EnqueueOptions {
  /**
   * The caller's clock: what "already past" is measured against (a sendAt
   * with skipIfPast, an expiresAt). Default: now. A caller that runs on its
   * own clock — the scheduling and estimator listeners take `now` — passes it
   * here, so a reminder it judged on time is not then dropped by the
   * machine's clock disagreeing.
   */
  now?: Date;
}

/**
 * Queue a message. Returns the row id — the EXISTING row's id when `dedupeKey`
 * was already used — or null when nothing was queued because the message
 * could no longer be on time (sendAt past with skipIfPast, or expiresAt
 * already past, both on `options.now`). Throws a ZodError for invalid input,
 * including a recipient that is not a valid address for the template's channel.
 */
export async function enqueueMessage(db: CommsDb, input: EnqueueInput, options: EnqueueOptions = {}): Promise<string | null> {
  const parsed = enqueueInputSchema.parse(input);
  const given = options.now?.getTime();
  const now = given !== undefined && Number.isFinite(given) ? given : Date.now();
  if (parsed.skipIfPast && parsed.sendAt.getTime() < now - ENQUEUE_PAST_GRACE_MS) return null;
  if (parsed.expiresAt && parsed.expiresAt.getTime() <= now) return null;

  const template = await getTemplate(db, parsed.tenantId, parsed.templateKey);
  if (template && parsed.channel && template.channel !== parsed.channel) {
    refuse("channel", `template "${parsed.templateKey}" is ${template.channel}, not ${parsed.channel}`);
  }
  const channel = (template?.channel as CommsChannel | undefined) ?? parsed.channel ?? "email";
  const { to } = z.object({ to: recipientSchema(channel) }).parse({ to: parsed.to });

  const values = {
    tenantId: parsed.tenantId,
    channel,
    toAddress: to,
    templateKey: parsed.templateKey,
    vars: parsed.vars,
    sendAt: parsed.sendAt,
    refType: parsed.refType ?? null,
    refId: parsed.refId ?? null,
    dedupeKey: parsed.dedupeKey ?? null,
    minIntervalMs: parsed.minIntervalMs ?? null,
    expiresAt: parsed.expiresAt ?? null,
  };

  if (!parsed.dedupeKey) {
    const [row] = await db.insert(commsScheduled).values(values).returning({ id: commsScheduled.id });
    return (row as { id: string }).id;
  }

  // The conflict target is the PARTIAL unique index, so its predicate is
  // repeated for Postgres to infer it — unqualified, as an index predicate
  // names bare columns. A conflict inserts nothing and returns nothing; the
  // existing row's id is then read back, which is what makes a retried
  // request idempotent rather than an error.
  const [row] = (await db
    .insert(commsScheduled)
    .values(values)
    .onConflictDoNothing({
      target: [commsScheduled.tenantId, commsScheduled.dedupeKey],
      where: sql`${sql.identifier(commsScheduled.dedupeKey.name)} is not null`,
    })
    .returning({ id: commsScheduled.id })) as { id: string }[];
  if (row) return row.id;
  const [existing] = (await db
    .select({ id: commsScheduled.id })
    .from(commsScheduled)
    .where(and(eq(commsScheduled.tenantId, parsed.tenantId), eq(commsScheduled.dedupeKey, parsed.dedupeKey)))
    .limit(1)) as { id: string }[];
  return existing?.id ?? null;
}

export const cancelScheduledSchema = z.union([
  z.object({ tenantId: z.string().min(1).max(200), id: z.string().min(1).max(200) }).strict(),
  z
    .object({
      tenantId: z.string().min(1).max(200),
      refType: z.string().trim().min(1).max(80),
      refId: z.string().trim().min(1).max(200),
      /** Narrow to one template: cancel the review request, keep the invoice reminder. */
      templateKey: z.string().min(1).max(80).optional(),
    })
    .strict(),
]);
export type CancelScheduledInput = z.input<typeof cancelScheduledSchema>;

/**
 * Cancel queued messages — one by id, or every one about a thing:
 * `{ tenantId, refType: "booking", refId }` when a booking is cancelled or
 * moved. `pending` AND `sending` rows change; a message already sent, failed
 * or expired is history, not a plan. Tenant-scoped, so a guessed id from
 * another tenant cancels nothing. Returns how many were cancelled; the rows
 * stay, marked `cancelled`.
 *
 * Why `sending` too: a claimed row is not necessarily on its way out. A
 * transient failure puts it back to pending and a dead worker's claim is
 * reclaimed — so cancelling only `pending` rows missed exactly those, and the
 * reminder for a cancelled booking went out on the next tick. The worker's
 * outcome write and the reclaim both match only `sending`, so the cancel
 * sticks. A send already in the provider's hands still completes; the delivery
 * log then says so.
 */
export async function cancelScheduled(db: CommsDb, input: CancelScheduledInput): Promise<number> {
  const parsed = cancelScheduledSchema.parse(input);
  const target =
    "id" in parsed
      ? eq(commsScheduled.id, parsed.id)
      : and(
          eq(commsScheduled.refType, parsed.refType),
          eq(commsScheduled.refId, parsed.refId),
          parsed.templateKey ? eq(commsScheduled.templateKey, parsed.templateKey) : undefined,
        );
  const rows = (await db
    .update(commsScheduled)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(commsScheduled.tenantId, parsed.tenantId),
        target,
        inArray(commsScheduled.status, ["pending", "sending"]),
      ),
    )
    .returning({ id: commsScheduled.id })) as { id: string }[];
  return rows.length;
}

/**
 * What a beforeSend hook decides for a claimed row, at send time:
 * - "send": send it as queued.
 * - "skip" / { skip: true, reason }: don't — the row ends `cancelled` and the
 *   log says why ("invoice already paid").
 * - { to?, vars?, html? }: send with fresh values — `to` replaces the
 *   recipient and `vars` are merged over the queued ones (the visit moved, the
 *   customer changed their number since it was queued); `html` (0.7) builds
 *   the email's HTML part, as `SendInput.html` does for a send now.
 */
export type BeforeSendResult =
  | "send"
  | "skip"
  | { skip: true; reason?: string }
  | { to?: string; vars?: TemplateVars; html?: EmailHtmlRenderer };

export interface RunDueOptions {
  /** The run's clock. Default: now. */
  now?: Date;
  /** Most rows one run claims. Default 200. */
  limit?: number;
  /** Claims before a transiently-failing row is given up as `failed`. Default 5. */
  maxAttempts?: number;
  /** First retry delay; doubles per attempt (5, 10, 20, 40 min). Default 5 minutes. */
  retryBaseMs?: number;
  /** A `sending` claim older than this belongs to a dead worker and is reclaimed. Default 10 minutes. */
  staleClaimMs?: number;
  /**
   * Stop claiming new rows after this many ms of wall time and leave the rest
   * for the next tick. Set it under the platform's function timeout (Vercel:
   * `maxDuration`) so a big backlog ends the run cleanly instead of the run
   * being killed mid-send.
   */
  timeBudgetMs?: number;
  /**
   * How late a row without an `expiresAt` may still go out, measured from its
   * sendAt. Later than this it ends `expired`, with the reason on the row and
   * in the log. Default 48 hours (DEFAULT_MAX_LATENESS_MS): long enough for a
   * once-a-day cron (Vercel Hobby) to miss a run, short enough that a queue
   * nobody drained for months — a cron never registered, an upgrade from 0.1.x
   * — does not flush every stale "see you tomorrow" at once. A row's own
   * `expiresAt` overrides it.
   */
  maxLatenessMs?: number;
  /**
   * Re-check each claimed row against live data just before it sends. A hook
   * that returns nothing (null/undefined) means "send".
   */
  beforeSend?: (row: ScheduledRow) => BeforeSendResult | Promise<BeforeSendResult>;
  /**
   * Claim only these tenants' rows (Tenancy 2a, D10: the active companies).
   * Undefined: every tenant (0.2). An empty array claims nothing.
   *
   * EVERYTHING the run writes stays inside these tenants — the claim AND the
   * housekeeping before it (the 0.1.x-row cleanup and the stale-claim
   * reclaim), and every count in the result is theirs (review TB-3). One
   * company's "Send what's due now" used to fail or revive ANOTHER company's
   * stuck rows and report that company's counts back; a suspended company's
   * rows were moved by the cron that is meant to leave them waiting.
   *
   * COMPANIES TAKE TURNS (review SEC-2A-01). With a tenant list the due rows
   * are claimed round-robin — every company's oldest due row, then every
   * company's second, … — so when the limit or the time budget ends a run,
   * what is left over is spread across the companies with the most due, never
   * one quiet company's only reminder behind another's backlog of hundreds.
   * Within a company it is still oldest first.
   *
   * A suspended company's queued reminders therefore wait; after
   * `maxLatenessMs` they expire instead of going out late.
   */
  tenantIds?: readonly string[];
}

export interface RunDueResult {
  /** Rows claimed and handled this run. */
  processed: number;
  sent: number;
  skipped: number;
  /**
   * Terminal failures: permanent errors, out of attempts, or a `sending` row
   * left by 0.1.x (state unknown, so failed rather than risk a duplicate).
   */
  failed: number;
  /** Transient failures put back with a later sendAt. */
  retrying: number;
  cancelled: number;
  expired: number;
  /** Stale `sending` rows put back to `pending` before this run claimed anything. */
  reclaimed: number;
  /** True when the limit or the time budget ended the run — due rows may remain. */
  stoppedEarly: boolean;
}

/** See RunDueOptions.maxLatenessMs. */
export const DEFAULT_MAX_LATENESS_MS = 48 * 60 * 60 * 1000;

const runDueOptionsSchema = z.object({
  now: z.date().optional(),
  limit: z.number().int().min(1).max(10_000).default(200),
  maxAttempts: z.number().int().min(1).max(50).default(5),
  retryBaseMs: z.number().int().min(0).max(24 * 60 * 60 * 1000).default(5 * 60 * 1000),
  staleClaimMs: z.number().int().min(60 * 1000).default(10 * 60 * 1000),
  timeBudgetMs: z.number().int().min(0).optional(),
  maxLatenessMs: z.number().int().min(60 * 1000).max(MAX_INTERVAL_MS).default(DEFAULT_MAX_LATENESS_MS),
  tenantIds: z.array(z.string().min(1).max(200)).max(50_000).optional(),
});

/**
 * Tries for a row's outcome write before it is left in `sending` for the
 * stale-claim reclaim. The reclaim no longer re-sends a row whose send was
 * logged, but a write that lands in-run spares the ten-minute wait and the
 * extra claim.
 */
const OUTCOME_WRITE_TRIES = 3;

/**
 * What handling one claimed row came to. `messageId` is the LAST delivery-log
 * row written for it (null when none was: a throw before the log), so a drain
 * that gives the row up can say which log row recorded the failure (12.1).
 * `to` and `channel` are what that log row recorded, when there is one (a
 * beforeSend hook may have changed `to`).
 */
type RowOutcome = (
  | { status: "sent" | "skipped" | "failed" | "cancelled" | "expired"; lastError: string | null }
  | { status: "retry"; lastError: string }
) & { messageId: string | null; to?: string; channel?: string };

/**
 * Drain the queue: send every pending message whose time has come.
 *
 * Built so no row can block the rows behind it:
 * - each row is claimed atomically (pending → sending) so overlapping ticks
 *   never send it twice, and its attempt is counted AT the claim;
 * - each row is handled inside its own try/catch, so one that throws cannot
 *   abort the batch or be stranded in `sending`;
 * - a transient failure goes back to `pending` with exponential backoff and,
 *   after `maxAttempts`, ends `failed` — it no longer sits at the head of the
 *   queue being retried every tick while the rows behind it starve;
 * - a permanent failure (no template, bad recipient, SMS compliance not
 *   configured, channel changed) ends `failed` at once;
 * - a `sending` row whose claim is older than `staleClaimMs` (its worker was
 *   killed) is reclaimed at the start of the next run — and before a claimed
 *   row is sent, the delivery log is checked for a `sent` entry from an
 *   earlier claim, so a row whose send landed but whose outcome write did not
 *   is recorded sent, never sent twice;
 * - a row more than `maxLatenessMs` past its sendAt (and no expiresAt of its
 *   own) ends `expired` instead of going out days late.
 *
 * The original positional form `runDueMessages(db, senders, now?, limit?)`
 * still works.
 */
export async function runDueMessages(
  db: CommsDb,
  senders: CommsSenders,
  nowOrOptions: Date | RunDueOptions = {},
  legacyLimit?: number,
): Promise<RunDueResult> {
  const raw: RunDueOptions = nowOrOptions instanceof Date ? { now: nowOrOptions } : nowOrOptions;
  const options = runDueOptionsSchema.parse({
    ...raw,
    // A readonly array is still an array; zod gets a copy it may not mutate.
    ...(raw.tenantIds !== undefined ? { tenantIds: [...raw.tenantIds] } : {}),
    ...(legacyLimit !== undefined ? { limit: legacyLimit } : {}),
  });
  const beforeSend = raw.beforeSend;
  const identities: IdentityCache = new Map();
  // The tenant filter on the due-row select (D10). `inArray` over an empty
  // list is never sent: an empty list claims nothing, by skipping the loop.
  const tenantIds = options.tenantIds ? [...new Set(options.tenantIds)] : null;
  const forTenants = tenantIds && tenantIds.length > 0 ? inArray(commsScheduled.tenantId, tenantIds) : undefined;
  const now = options.now ?? new Date();
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  // The run's clock advanced by real elapsed time: claim stamps and retry
  // times stay honest across a long run, and a test pinning `now` stays exact.
  const clock = () => new Date(now.getTime() + elapsed());

  const result: RunDueResult = {
    processed: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    retrying: 0,
    cancelled: 0,
    expired: 0,
    reclaimed: 0,
    stoppedEarly: false,
  };

  // An empty tenant list is a run with nothing to touch: no claim, and no
  // housekeeping either (every write below is scoped to the list).
  const anyTenant = tenantIds === null || tenantIds.length > 0;

  // 1. Rows 0.1.x left in `sending` (claimedAt is NULL: the column did not
  // exist). 0.1.x stranded a row there whenever anything after the claim
  // threw — including the log write AFTER the provider had accepted the
  // message — and its log has no link back to the row to check. Reviving them
  // would re-send reminders, months old, that the customer may already have.
  // Their state is unknown, so they end `failed` saying so, and a person
  // decides.
  if (anyTenant) {
    const legacy = (await db
      .update(commsScheduled)
      .set({
        status: "failed",
        lastError:
          "state unknown from 0.1.x: left in `sending` before claim times were recorded, possibly already delivered — not re-sent",
      })
      .where(and(eq(commsScheduled.status, "sending"), isNull(commsScheduled.claimedAt), forTenants))
      .returning({ id: commsScheduled.id })) as { id: string }[];
    result.failed += legacy.length;
    // CONTRACT: 12.1 tells `onFailed` about a permanent failure, one out of
    // attempts and one abandoned out of attempts. These 0.1.x rows are none
    // of those: their state is unknown and they may well have been delivered,
    // so they are failed (a person decides) but NOT told as "didn't go".

    // 2. Reclaim claims abandoned by a worker that died mid-send (a platform
    // timeout, a crash). Without this a row left in `sending` stays there
    // forever and the message is silently never sent. A reclaimed row that had
    // in fact been sent is caught by the already-sent check in handleClaimed.
    // Scoped to the run's tenants like the claim (TB-3): a company's own
    // "Send what's due now" never moves another company's rows.
    const abandoned = and(
      eq(commsScheduled.status, "sending"),
      lt(commsScheduled.claimedAt, new Date(now.getTime() - options.staleClaimMs)),
      forTenants,
    );
    const abandonedError = `abandoned mid-send, out of attempts (${options.maxAttempts})`;
    const exhausted = (await db
      .update(commsScheduled)
      .set({ status: "failed", lastError: abandonedError })
      .where(and(abandoned, gte(commsScheduled.attempts, options.maxAttempts)))
      .returning({
        id: commsScheduled.id,
        tenantId: commsScheduled.tenantId,
        channel: commsScheduled.channel,
        toAddress: commsScheduled.toAddress,
        templateKey: commsScheduled.templateKey,
      })) as { id: string; tenantId: string; channel: string; toAddress: string; templateKey: string }[];
    result.failed += exhausted.length;
    // Given up for good (12.1), told with no log row of its own (messageId
    // null): its worker died before it could write one.
    for (const row of exhausted) {
      await tellFailed(senders, {
        tenantId: row.tenantId,
        messageId: null,
        scheduledId: row.id,
        channel: row.channel as CommsChannel,
        to: row.toAddress,
        templateKey: row.templateKey,
        error: abandonedError,
        at: clock(),
      });
    }
    const revived = (await db
      .update(commsScheduled)
      .set({
        status: "pending",
        claimedAt: null,
        lastError: "reclaimed: the worker that claimed it stopped before recording an outcome",
      })
      .where(abandoned)
      .returning({ id: commsScheduled.id })) as { id: string }[];
    result.reclaimed = revived.length;
  }

  // 3. Claim and handle due rows until none are left, the limit is reached or
  // the time budget is spent. Handled rows leave the due set (terminal, or
  // rescheduled into the future), so each select sees new rows; `seen` is the
  // belt-and-braces guard against re-reading one within a run.
  const seen = new Set<string>();
  drain: while (result.processed < options.limit && anyTenant) {
    const due = tenantIds
      ? await dueInTurns(db, now, forTenants, options.limit - result.processed)
      : ((await db
          .select()
          .from(commsScheduled)
          .where(and(eq(commsScheduled.status, "pending"), lte(commsScheduled.sendAt, now)))
          .orderBy(asc(commsScheduled.sendAt))
          .limit(options.limit - result.processed)) as ScheduledRow[]);
    const fresh = due.filter((row) => !seen.has(row.id));
    if (fresh.length === 0) break;

    for (const row of fresh) {
      seen.add(row.id);
      if (options.timeBudgetMs !== undefined && elapsed() >= options.timeBudgetMs) {
        result.stoppedEarly = true;
        break drain;
      }
      // Claim the row atomically: only the worker that flips pending→sending owns
      // it, so an overlapping cron tick or the admin "Send due now" button can't
      // both grab the same reminder and send it twice. Guarded on `attempts` too,
      // so a row another worker touched since our select is left for next tick
      // rather than claimed with a stale attempt count.
      const attempts = row.attempts + 1;
      const claimed = (await db
        .update(commsScheduled)
        .set({ status: "sending", claimedAt: clock(), attempts })
        .where(
          and(
            eq(commsScheduled.id, row.id),
            eq(commsScheduled.status, "pending"),
            eq(commsScheduled.attempts, row.attempts),
          ),
        )
        .returning({ id: commsScheduled.id })) as { id: string }[];
      if (claimed.length === 0) continue;
      result.processed += 1;

      const outcome = await handleClaimed(
        db,
        { ...row, status: "sending", attempts },
        senders,
        { beforeSend, maxLatenessMs: options.maxLatenessMs, identities },
        clock,
      );
      let patch: Partial<ScheduledRow>;
      // Whether the drain is giving this row up for good (12.1): a permanent
      // failure, or a transient one out of attempts. A retry is not told.
      let givenUp = false;
      if (outcome.status === "retry") {
        if (attempts >= options.maxAttempts) {
          patch = { status: "failed", lastError: `${outcome.lastError} (gave up after ${attempts} attempts)` };
          result.failed += 1;
          givenUp = true;
        } else {
          patch = {
            status: "pending",
            claimedAt: null,
            lastError: outcome.lastError,
            sendAt: new Date(clock().getTime() + options.retryBaseMs * 2 ** (attempts - 1)),
          };
          result.retrying += 1;
        }
      } else {
        patch = { status: outcome.status, lastError: outcome.lastError };
        result[outcome.status] += 1;
        givenUp = outcome.status === "failed";
      }
      // Guarded on `sending` AND on the attempt count this run claimed with.
      // `sending` alone was not ownership: a run that stalled past
      // staleClaimMs came back to a row another worker had reclaimed, claimed
      // again (attempts + 1) and was mid-send on — and overwrote it, putting
      // it back to pending to be sent yet again. A cancel is left standing too.
      const recorded = await writeOutcome(
        db,
        patch,
        and(eq(commsScheduled.id, row.id), eq(commsScheduled.status, "sending"), eq(commsScheduled.attempts, attempts)),
      );
      // Told after the outcome is written, and only when THIS run's write
      // landed: a row cancelled mid-send, or reclaimed by another worker, was
      // not given up by this run, so nobody hears it failed.
      if (givenUp && recorded) {
        await tellFailed(senders, {
          tenantId: row.tenantId,
          messageId: outcome.messageId,
          scheduledId: row.id,
          channel: (outcome.channel ?? row.channel) as CommsChannel,
          to: outcome.to ?? row.toAddress,
          templateKey: row.templateKey,
          error: patch.lastError ?? "send failed",
          at: clock(),
        });
      }
    }
  }
  if (result.processed >= options.limit) result.stoppedEarly = true;
  return result;
}

/**
 * The due rows of a tenant-listed run, COMPANIES TAKING TURNS (SEC-2A-01):
 * each tenant's due rows are numbered oldest first, and the claim order is
 * that number, then the time — every company's first due row, then every
 * company's second, and so on. `limit` then cuts the list fairly: a company
 * with 250 overdue reminders gets its share, and the company with one gets
 * its one, in the same run.
 */
async function dueInTurns(db: CommsDb, now: Date, forTenants: SQL | undefined, limit: number): Promise<ScheduledRow[]> {
  const ranked = db
    .select({
      id: commsScheduled.id,
      turn: sql<number>`row_number() over (partition by ${commsScheduled.tenantId} order by ${commsScheduled.sendAt}, ${commsScheduled.id})`.as(
        "turn",
      ),
    })
    .from(commsScheduled)
    .where(and(eq(commsScheduled.status, "pending"), lte(commsScheduled.sendAt, now), forTenants))
    .as("ranked");
  const rows = (await db
    .select({ row: commsScheduled, turn: ranked.turn })
    .from(commsScheduled)
    .innerJoin(ranked, eq(ranked.id, commsScheduled.id))
    .orderBy(asc(ranked.turn), asc(commsScheduled.sendAt), asc(commsScheduled.id))
    .limit(limit)) as { row: ScheduledRow; turn: number }[];
  return rows.map((r) => r.row);
}

/**
 * Write a row's outcome, retrying a failed write a couple of times in-run. A
 * write that never lands leaves the row `sending` for the stale-claim reclaim —
 * safe now (the already-sent check) but slow. Never throws: one failed write
 * must not abort the rows behind it.
 */
async function writeOutcome(db: CommsDb, patch: Partial<ScheduledRow>, owned: SQL | undefined): Promise<boolean> {
  for (let tries = 1; ; tries++) {
    try {
      // `returning`, so the caller knows whether THIS run still owned the row
      // (2b-1: a give-up is told only when its write landed).
      const rows = (await db.update(commsScheduled).set(patch).where(owned).returning({ id: commsScheduled.id })) as {
        id: string;
      }[];
      return rows.length > 0;
    } catch {
      if (tries >= OUTCOME_WRITE_TRIES) return false;
      await new Promise((resolve) => setTimeout(resolve, 50 * tries));
    }
  }
}

/** Everything that happens to one claimed row. Never throws. */
async function handleClaimed(
  db: CommsDb,
  row: ScheduledRow,
  senders: CommsSenders,
  options: { beforeSend: RunDueOptions["beforeSend"]; maxLatenessMs: number; identities: IdentityCache },
  clock: () => Date,
): Promise<RowOutcome> {
  const note = (status: string, error: string) =>
    logMessage(db, {
      tenantId: row.tenantId,
      channel: row.channel,
      toAddress: row.toAddress,
      templateKey: row.templateKey,
      subject: null,
      body: "",
      status,
      error,
      providerId: null,
      scheduledId: row.id,
    });
  try {
    // An earlier claim may have sent this row and then failed to record it —
    // the outcome write threw, the row sat in `sending`, the reclaim put it
    // back. The delivery log is the evidence; sending again is a duplicate.
    const [already] = (await db
      .select({ id: commsMessages.id })
      .from(commsMessages)
      .where(and(eq(commsMessages.scheduledId, row.id), eq(commsMessages.status, "sent")))
      .limit(1)) as { id: string }[];
    if (already) {
      return {
        status: "sent",
        lastError: `already sent (delivery log ${already.id}) on an earlier claim whose outcome was not recorded — not sent again`,
        messageId: already.id,
      };
    }

    const at = clock().getTime();
    if (row.expiresAt && row.expiresAt.getTime() <= at) {
      const reason = `expired at ${row.expiresAt.toISOString()} before it could send`;
      const logged = await note("expired", reason);
      return { status: "expired", lastError: reason, messageId: logged.id };
    }
    if (!row.expiresAt && row.sendAt.getTime() < at - options.maxLatenessMs) {
      const reason = `more than ${formatInterval(options.maxLatenessMs)} late (due ${row.sendAt.toISOString()}) — not sent`;
      const logged = await note("expired", reason);
      return { status: "expired", lastError: reason, messageId: logged.id };
    }

    let to = row.toAddress;
    let vars: TemplateVars = row.vars ?? {};
    let html: EmailHtmlRenderer | undefined;
    if (options.beforeSend) {
      // `?? "send"`: a hook returning null (plain JS, a cast, a forgotten
      // return) made `"skip" in decision` throw a TypeError — retried to
      // `failed` for a row the hook meant to send.
      const decision: BeforeSendResult = (await options.beforeSend(row)) ?? "send";
      if (decision === "skip" || (typeof decision === "object" && "skip" in decision && decision.skip)) {
        const reason =
          typeof decision === "object" && "skip" in decision && decision.reason
            ? `canceled at send time: ${decision.reason}`
            : "canceled at send time by beforeSend";
        const logged = await note("cancelled", reason);
        return { status: "cancelled", lastError: reason, messageId: logged.id };
      }
      if (typeof decision === "object" && !("skip" in decision)) {
        if (decision.to !== undefined) to = decision.to;
        if (decision.vars) vars = { ...vars, ...decision.vars };
        if (typeof decision.html === "function") html = decision.html;
      }
    }

    const { message, permanent } = await deliver(
      db,
      {
        tenantId: row.tenantId,
        to,
        templateKey: row.templateKey,
        vars,
        channel: row.channel as CommsChannel,
        ...(row.minIntervalMs ? { minIntervalMs: row.minIntervalMs } : {}),
        // The same key on every retry and reclaim of this row, so a provider
        // that deduplicates (Resend) drops a repeat the queue could not see.
        idempotencyKey: row.id,
        ...(html ? { html } : {}),
      },
      senders,
      clock(),
      row.id,
      options.identities,
    );
    const logged = { messageId: message.id, to: message.toAddress, channel: message.channel };
    if (message.status === "sent") return { status: "sent", lastError: null, ...logged };
    if (message.status === "skipped") return { status: "skipped", lastError: message.error, ...logged };
    const error = message.error ?? "send failed";
    return permanent ? { status: "failed", lastError: error, ...logged } : { status: "retry", lastError: error, ...logged };
  } catch (error) {
    if (error instanceof SentButUnloggedError) return { status: "sent", lastError: error.message, messageId: null };
    // A validation error fails the same way every time; anything else (a
    // database hiccup, a throwing hook) might not.
    const message = describeError(error).slice(0, 1000);
    return error instanceof z.ZodError
      ? { status: "failed", lastError: message, messageId: null }
      : { status: "retry", lastError: message, messageId: null };
  }
}

// Delete a company (create-app 0.37): every row of one company, children first.
export { forgetTenant } from "./forget.js";
