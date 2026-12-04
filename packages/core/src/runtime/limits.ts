import type { Limits } from "./types.ts";

/** Per run: model round trips, tool calls, and wall-clock time. */
export const DEFAULT_LIMITS: Limits = { turns: 4, toolCalls: 6, ms: 25_000 };
