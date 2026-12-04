// Shared startup plumbing for the entry points.

import { ConfigError, errorMessage, type Logger } from "./index.ts";

/** Reads config; on a config error prints the variable at fault and exits (values never printed). */
export function loadConfig<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`config: ${error.message} (see .env.example)`);
      process.exit(1);
    }
    throw error;
  }
}

/** Runs `stop` once on SIGINT or SIGTERM, then exits. */
export function onShutdown(logger: Logger, stop: () => Promise<void>): void {
  let stopping = false;
  const handler = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info("stopping", { signal });
    stop()
      .catch((error: unknown) => {
        logger.error("shutdown error", { error: errorMessage(error) });
      })
      .finally(() => process.exit(0));
  };
  process.on("SIGINT", () => {
    handler("SIGINT");
  });
  process.on("SIGTERM", () => {
    handler("SIGTERM");
  });
}
