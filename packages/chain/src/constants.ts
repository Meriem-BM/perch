/** Gas headroom applied to every node estimate (estimates can land exactly on the edge). */
export const GAS_HEADROOM = { numerator: 6n, denominator: 5n } as const;
export const RECEIPT_TIMEOUT_MS = 180_000;
