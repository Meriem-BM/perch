// Structured logging: one line per event, human-readable, with key=value fields.
// Never pass secrets as fields; config objects holding secrets are never logged.

import type { LogFields, Logger } from "../types/logger.ts";

type Level = "info" | "warn" | "error";

function render(fields: LogFields): string {
  return Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => {
      const text = String(value);
      return `${key}=${/[\s"=]/.test(text) ? JSON.stringify(text) : text}`;
    })
    .join(" ");
}

export function createLogger(component: string, bindings: LogFields = {}): Logger {
  const write = (level: Level, message: string, fields: LogFields = {}) => {
    const extra = render({ ...bindings, ...fields });
    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${component}] ${message}${extra ? ` ${extra}` : ""}`;
    if (level === "info") console.log(line);
    else console.error(line);
  };
  return {
    info: (message, fields) => {
      write("info", message, fields);
    },
    warn: (message, fields) => {
      write("warn", message, fields);
    },
    error: (message, fields) => {
      write("error", message, fields);
    },
    child: (more) => createLogger(component, { ...bindings, ...more }),
  };
}

/** Discards everything. For tests and scripts that print their own output. */
export const silentLogger: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => silentLogger,
};
