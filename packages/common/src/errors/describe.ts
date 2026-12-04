/** A readable message for any thrown value, first line only (viem errors are multi-line). */
export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0] ?? message;
}

export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
