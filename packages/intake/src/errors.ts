/**
 * THE STRUCTURED ERROR CONTRACT. Every refusal the engine makes is an
 * `IntakeError` with a `type` a screen can switch on and a plain-words
 * `message` a person can act on, plus the details that type carries (the
 * blocking issue groups, the status found, the budget). The handlers send it
 * as `{ error: { code, type, message, ...details } }`; `parseIntakeError`
 * reads it back from wherever it ended up — the thrown error, its JSON, a
 * response body — so the screen shows the same thing either way.
 */

/** What went wrong, as words for a log line or a refusal's details: an Error's message, or anything else as text. Internal. */
export function describeThrown(thrown: unknown): string {
  if (thrown instanceof Error) return thrown.message;
  return typeof thrown === "string" ? thrown : String(thrown);
}

export const INTAKE_ERROR_TYPES = [
  "BATCH_BLOCKED",
  "STATUS_CONFLICT",
  "AI_BUDGET_EXCEEDED",
  "TARGET_UNKNOWN",
  "NOT_FOUND",
  "PARSE_FAILED",
  "FILE_TOO_LARGE",
  "INVALID_PROPOSAL",
  "COMMIT_FAILED",
  "INVALID_INPUT",
] as const;
export type IntakeErrorType = (typeof INTAKE_ERROR_TYPES)[number];

/** The HTTP status each type answers with. */
export const INTAKE_ERROR_STATUS: Readonly<Record<IntakeErrorType, number>> = {
  BATCH_BLOCKED: 409,
  STATUS_CONFLICT: 409,
  AI_BUDGET_EXCEEDED: 429,
  TARGET_UNKNOWN: 400,
  NOT_FOUND: 404,
  PARSE_FAILED: 422,
  FILE_TOO_LARGE: 413,
  INVALID_PROPOSAL: 422,
  COMMIT_FAILED: 502,
  INVALID_INPUT: 400,
};

/** One blocking issue group, as BATCH_BLOCKED lists it. */
export interface BlockingIssueSummary {
  readonly issueId: string;
  readonly kind: string;
  readonly severity: string;
  readonly count: number;
  readonly message: string;
}

export interface IntakeErrorPayload {
  readonly type: IntakeErrorType;
  readonly message: string;
  readonly uploadId?: string;
  /** STATUS_CONFLICT: what the upload's status was, and what the move needed. */
  readonly status?: string | null;
  readonly expected?: readonly string[];
  /** BATCH_BLOCKED: the groups keeping the commit out. */
  readonly blocking?: readonly BlockingIssueSummary[];
  /** AI_BUDGET_EXCEEDED: calls spent and allowed. */
  readonly used?: number;
  readonly limit?: number;
  /** INVALID_PROPOSAL: the validator's reason. */
  readonly reason?: string;
  readonly [key: string]: unknown;
}

export class IntakeError extends Error {
  readonly name = "IntakeError";
  readonly type: IntakeErrorType;
  readonly details: Readonly<Record<string, unknown>>;
  constructor(type: IntakeErrorType, message: string, details: Readonly<Record<string, unknown>> = {}) {
    super(message);
    this.type = type;
    this.details = details;
  }

  /** `{ type, message, ...details }` — what JSON.stringify writes for it. */
  toJSON(): IntakeErrorPayload {
    return { ...this.details, type: this.type, message: this.message } as IntakeErrorPayload;
  }

  get status(): number {
    return INTAKE_ERROR_STATUS[this.type];
  }
}

function isType(value: unknown): value is IntakeErrorType {
  return typeof value === "string" && (INTAKE_ERROR_TYPES as readonly string[]).includes(value);
}

function fromObject(value: unknown): IntakeErrorPayload | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (isType(record["type"]) && typeof record["message"] === "string") return { ...record } as IntakeErrorPayload;
  // The handlers' wire shape: { error: { code, type, message, … } }.
  if (record["error"] && typeof record["error"] === "object") return fromObject(record["error"]);
  return null;
}

/**
 * The structured payload from anything an intake failure can turn into: an
 * IntakeError, an Error whose message is the JSON, the JSON text itself, the
 * parsed object, or the handlers' `{ error: … }` body. Null for anything
 * else, so a caller falls through to its generic message.
 */
export function parseIntakeError(input: unknown): IntakeErrorPayload | null {
  if (input instanceof IntakeError) return input.toJSON();
  if (typeof input === "string") {
    try {
      return fromObject(JSON.parse(input));
    } catch {
      return null;
    }
  }
  if (input instanceof Error) {
    const direct = fromObject(input);
    return direct ?? parseIntakeError(input.message);
  }
  return fromObject(input);
}
