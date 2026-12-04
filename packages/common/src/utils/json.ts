/** JSON.stringify that writes bigint as a decimal string instead of throwing. */
export function toJson(value: unknown): string {
  // JSON.stringify returns undefined for undefined or a function, despite its declared type.
  const text = JSON.stringify(value, (_key, item: unknown) => (typeof item === "bigint" ? item.toString() : item)) as
    string | undefined;
  return text ?? "null";
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
