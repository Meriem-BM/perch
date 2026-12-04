export type ModelErrorKind = "rate_limited" | "server" | "network" | "auth" | "bad_request" | "bad_response";

const RETRYABLE: ReadonlySet<ModelErrorKind> = new Set(["rate_limited", "server", "network"]);

/** A model call failed. Never includes API keys or request bodies. */
export class ModelError extends Error {
  override name = "ModelError";
  readonly kind: ModelErrorKind;
  readonly status: number | null;
  /** From a Retry-After header, when the provider sent one. */
  readonly retryAfterMs: number | null;

  constructor(kind: ModelErrorKind, message: string, details: { status?: number; retryAfterMs?: number } = {}) {
    super(message);
    this.kind = kind;
    this.status = details.status ?? null;
    this.retryAfterMs = details.retryAfterMs ?? null;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

/** Maps an HTTP status to an error kind. */
export function errorKindForStatus(status: number): ModelErrorKind {
  if (status === 429) return "rate_limited";
  if (status === 401 || status === 403) return "auth";
  if (status >= 500) return "server";
  return "bad_request";
}
