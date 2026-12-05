/** Default and highest slippage bound the user can choose, in basis points. */
export const DEFAULT_SLIPPAGE_BPS = 100;
/**
 * A stop runs after the price has crossed its trigger and then moves it further, so its default
 * bound is wider: with 1% it would rarely fill in a thin pool.
 */
export const DEFAULT_STOP_SLIPPAGE_BPS = 300;
export const MAX_SLIPPAGE_BPS = 500;
/** A market swap that would lose more than this to price impact (fee included) is refused. */
export const MAX_PRICE_IMPACT_BPS = 1_000;
/** How long a stop-loss stays armed unless the user says otherwise, and the longest allowed. */
export const DEFAULT_STOP_HOURS = 24;
export const MAX_STOP_HOURS = 168;
/** Router approval (about 46k) plus swap (about 130k) gas, with headroom. */
export const SWAP_GAS = 250_000n;

/** Idempotency keys for every transaction a swap sends. */
export const swapActionId = {
  approve: (swapId: bigint) => `swap:${swapId}:approve`,
  swap: (swapId: bigint) => `swap:${swapId}:swap`,
};
