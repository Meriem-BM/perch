// The gateway-to-worker protocol: both sides must agree on these.

/** Where gateways POST signed, channel-neutral inbound events on the current worker. */
export const EVENTS_PATH = "/events";

/** Gateway-to-worker request signature headers. */
export const SIGNATURE_HEADERS = { timestamp: "x-perch-ts", signature: "x-perch-sig" } as const;
