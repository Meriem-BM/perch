import type { Limits } from "./types.ts";

/** Per run: model round trips, tool calls, and wall-clock time. */
export const DEFAULT_LIMITS: Limits = { turns: 6, toolCalls: 8, ms: 45_000 };
