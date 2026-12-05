import type { OrderStatus, SellToken } from "./types.ts";

/** Test limits per order. */
export const MAX_AMOUNT: Record<SellToken, string> = { USDC: "10000", LINK: "100" };

export const ACTIVE_STATUSES: readonly OrderStatus[] = ["approved", "open", "closing"];

/** Approve (about 56k) plus mint (about 510k) gas from fork runs, plus the sender's 20% headroom. */
export const PLACE_GAS = 700_000n;
/** An LP position approves both tokens: one more approval (about 56k, with headroom). */
export const LP_PLACE_GAS = 770_000n;
/** An LP mint takes both tokens in the ratio of the price at mint time, so each side may fall a little short of the plan. */
export const LP_MINT_MIN_PERCENT = 97n;
/** Minimum share of the deposit the mint must take, in per-mille. */
export const MINT_MIN_PER_MILLE = 999n;
/** Minimum share of the expected amounts when removing liquidity, in percent. */
export const DECREASE_MIN_PERCENT = 99n;
export const MAX_CLOSE_ATTEMPTS = 3;

export const FULL_FILL_BPS = 10_000;
/** Progress notices: "half" at 50%, "reversed" when a half-filled order drops below 25%. */
export const HALF_FILL_BPS = 5_000;
export const REVERSAL_BPS = 2_500;

/** Idempotency keys for every transaction an order sends. */
export const orderActionId = {
  approve: (orderId: bigint) => `order:${orderId}:approve`,
  /** The second token's approval of an LP position. */
  approvePaired: (orderId: bigint) => `order:${orderId}:approve:paired`,
  mint: (orderId: bigint) => `order:${orderId}:mint`,
  operator: (orderId: bigint, worker: string, epoch?: bigint) =>
    `order:${orderId}:operator:${worker}${epoch === undefined ? "" : `:${epoch}`}`,
  decrease: (orderId: bigint, attempt: number) => `order:${orderId}:decrease:${attempt}`,
  decreasePrefix: (orderId: bigint) => `order:${orderId}:decrease:`,
  collect: (orderId: bigint) => `order:${orderId}:collect`,
};
