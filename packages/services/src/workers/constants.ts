/** The lease that decides which worker manages orders. */
export const ORDERS_LEASE = "orders";

/** A standby takes over once the current worker has missed heartbeats for this long (about 5 ticks). */
export const FAILOVER_SILENT_SECONDS = 60;

/** Signed requests older or newer than this are rejected. */
export const MAX_CLOCK_SKEW_MS = 60_000;
