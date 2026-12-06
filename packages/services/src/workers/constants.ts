/** The lease that decides which worker manages orders. */
export const ORDERS_LEASE = "orders";

/** Signed requests older or newer than this are rejected. */
export const MAX_CLOCK_SKEW_MS = 60_000;
