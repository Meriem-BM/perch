// Order strategies: how an open order of each kind is judged.

import { getSqrtRatioAtTick, type PoolState, positionAmounts } from "@perch/uniswap";

import { fillOf } from "./fill.ts";
import { expiryPromptText, lpBackInRangeText, lpExpiryPromptText, lpOutOfRangeText } from "./messages.ts";
import { nextNotice, type Notice } from "./notices.ts";
import type { Fill, Order } from "./types.ts";

export const STRATEGY_IDS = ["range_limit", "liquidity"] as const;
export type StrategyId = (typeof STRATEGY_IDS)[number];

/** What to do with an open order that reached its time limit. */
export type ExpiryAction = "close" | "ask";

type Pool = Pick<PoolState, "sqrtPriceX96" | "tick">;

/**
 * How an open order of one kind is judged. Execution (approve, mint, close) and the watcher loop
 * are shared; a strategy answers only the questions that differ between kinds of order. Planning
 * belongs to the agent tool for that kind of order (plan_range_order, plan_liquidity).
 */
export interface OrderStrategy {
  readonly id: StrategyId;
  /** What the position holds now, from its liquidity at the current pool state. */
  fill(order: Order, pool: Pool, liquidity: bigint): Fill;
  /** True when the order is done and should be closed now. */
  isComplete(fill: Fill): boolean;
  /** The update to send now, if any (the watcher stores its state so each is sent once). */
  notice(order: Order, pool: Pool, fill: Fill): Notice | null;
  /** At the time limit: close it, or ask the user (once) what to do. */
  atExpiry(fill: Fill): ExpiryAction;
  /** The question asked at the time limit. */
  expiryText(order: Order, fill: Fill, price: string): string;
}

// The range limit order: a one-sided Uniswap v3 position just past the target price. It fills as
// the price crosses the range and is closed once fully crossed, so it acts like a limit order.
export const rangeLimit: OrderStrategy = {
  id: "range_limit",
  fill: fillOf,
  isComplete: (fill) => fill.fullyCrossed,
  notice: (order, _pool, fill) => nextNotice(order, fill.fillBps),
  // Nothing filled: nothing to ask about. Partly filled: the user decides.
  atExpiry: (fill) => (fill.fillBps === 0 ? "close" : "ask"),
  expiryText: (order, fill, price) => expiryPromptText(order, fill.fillBps, price),
};

const LEFT_RANGE: Notice = { event: "out_of_range", state: "out_of_range", text: lpOutOfRangeText, explain: true };
const BACK_IN_RANGE: Notice = { event: "back_in_range", state: "none", text: lpBackInRangeText, explain: false };

// The LP position: both tokens across a range around the price, earning the pool fee on trades
// inside it. It never closes by itself; the user hears when it leaves and re-enters its range.
export const liquidity: OrderStrategy = {
  id: "liquidity",
  fill(order, pool, liquidityNow) {
    const now = positionAmounts(pool.sqrtPriceX96, order.tickLower, order.tickUpper, liquidityNow);
    const [held, other] = order.sellToken === "USDC" ? [now.amount0, now.amount1] : [now.amount1, now.amount0];
    return { fillBps: 0, fullyCrossed: false, sellLeft: held, bought: other };
  },
  isComplete: () => false,
  notice(order, pool) {
    const inRange = isInRange(order, pool);
    if (order.notified === "none" && !inRange) return LEFT_RANGE;
    if (order.notified === "out_of_range" && inRange) return BACK_IN_RANGE;
    return null;
  },
  atExpiry: () => "ask",
  expiryText: (order, _fill, price) => lpExpiryPromptText(order, price),
};

/** True while the price is inside the position's range, so it holds both tokens and earns fees. */
export function isInRange(
  order: Pick<Order, "tickLower" | "tickUpper">,
  pool: Pick<PoolState, "sqrtPriceX96">,
): boolean {
  return (
    pool.sqrtPriceX96 > getSqrtRatioAtTick(order.tickLower) && pool.sqrtPriceX96 < getSqrtRatioAtTick(order.tickUpper)
  );
}

const STRATEGIES: Readonly<Record<StrategyId, OrderStrategy>> = { range_limit: rangeLimit, liquidity };

/** The strategy that manages `order`. */
export const strategyFor = (order: { strategy: StrategyId }): OrderStrategy => STRATEGIES[order.strategy];
