import type { LogFields, Logger } from "@perch/common";

/** A logger that keeps lines in memory, for asserting on or printing when a test fails. */
export function memoryLogger(lines: string[] = [], bindings: LogFields = {}): Logger & { lines: string[] } {
  const write =
    (level: string) =>
    (message: string, fields: LogFields = {}) => {
      const extra = Object.entries({ ...bindings, ...fields })
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(" ");
      lines.push(`${level} ${message}${extra ? ` ${extra}` : ""}`);
    };
  return {
    lines,
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    child: (more) => memoryLogger(lines, { ...bindings, ...more }),
  };
}
