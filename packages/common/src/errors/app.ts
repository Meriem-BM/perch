// Errors that cross layers: thrown in one, handled in another.

/** A missing or invalid setting. The message names the variable, never its value. */
export class ConfigError extends Error {
  override name = "ConfigError";
}

/** An order request refused with a reason meant to be shown to the user as is. */
export class PlanError extends Error {
  override name = "PlanError";
}

/**
 * A transaction was signed and recorded but its outcome is not known yet (no receipt, or a
 * rebroadcast failed). Never treat this as a failure: check chain state before doing anything.
 */
export class TxUncertainError extends Error {
  override name = "TxUncertainError";
}

const UNIQUE_VIOLATION = "23505";

/** A Postgres unique-constraint violation (for example a second active order for one user). */
export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === UNIQUE_VIOLATION;
}
