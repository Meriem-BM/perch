import { getSqrtRatioAtTick, type PoolState, positionAmounts } from "@perch/uniswap";

import { FULL_FILL_BPS } from "./constants.ts";
import type { Fill, Order } from "./types.ts";

/**
 * Fill progress from the position's token amounts at the current price.
 * "Fully crossed" is decided by the tick alone, exactly: that is the automatic close trigger.
 */
export function fillOf(
  order: Pick<Order, "sellToken" | "tickLower" | "tickUpper">,
  pool: Pick<PoolState, "sqrtPriceX96" | "tick">,
  liquidity: bigint,
): Fill {
  const sellsLink = order.sellToken === "LINK";
  const fullyCrossed = sellsLink ? pool.tick < order.tickLower : pool.tick >= order.tickUpper;
  const now = positionAmounts(pool.sqrtPriceX96, order.tickLower, order.tickUpper, liquidity);
  // Everything still unsold, at the range edge where the order starts.
  const startEdge = getSqrtRatioAtTick(sellsLink ? order.tickUpper : order.tickLower);
  const start = positionAmounts(startEdge, order.tickLower, order.tickUpper, liquidity);
  const full = sellsLink ? start.amount1 : start.amount0;
  const sellLeft = sellsLink ? now.amount1 : now.amount0;
  const bought = sellsLink ? now.amount0 : now.amount1;
  const unsold = sellLeft > full ? full : sellLeft;
  const fillBps = fullyCrossed
    ? FULL_FILL_BPS
    : full === 0n
      ? 0
      : Number(((full - unsold) * BigInt(FULL_FILL_BPS)) / full);
  return { fillBps, fullyCrossed, sellLeft, bought };
}
