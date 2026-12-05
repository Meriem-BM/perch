import { MAX_TICK, MIN_TICK } from "./constants.ts";
import { ceilTick, floorTick, type Ratio } from "./price.ts";

export type RangePlan = { tickLower: number; tickUpper: number };

export class TargetReachedError extends Error {
  override name = "TargetReachedError";
  constructor() {
    super("target price is already reached; a regular swap fits better than a range order");
  }
}

// "+ 0" turns -0 into 0.
const floorToSpacing = (tick: number, spacing: number) => Math.floor(tick / spacing) * spacing + 0;
const ceilToSpacing = (tick: number, spacing: number) => Math.ceil(tick / spacing) * spacing + 0;

/**
 * A one-spacing-wide range order. Every tick in the range is at or past the target, so the fill
 * is never worse than requested.
 * sellToken0: the price (token1/token0) must rise to the target; the range sits above the current tick.
 * sellToken1: the price must fall to the target; the range sits at or below the current tick.
 */
export function planRange(args: {
  sellToken0: boolean;
  target: Ratio;
  currentTick: number;
  tickSpacing: number;
}): RangePlan {
  const { sellToken0, target, currentTick, tickSpacing } = args;
  if (!Number.isInteger(tickSpacing) || tickSpacing <= 0) throw new Error("bad tick spacing");
  let tickLower: number;
  let tickUpper: number;
  if (sellToken0) {
    tickLower = ceilToSpacing(ceilTick(target), tickSpacing);
    tickUpper = tickLower + tickSpacing;
    if (tickLower <= currentTick) throw new TargetReachedError();
  } else {
    tickUpper = floorToSpacing(floorTick(target), tickSpacing);
    tickLower = tickUpper - tickSpacing;
    if (tickUpper > currentTick) throw new TargetReachedError();
  }
  if (tickLower < MIN_TICK || tickUpper > MAX_TICK) throw new RangeError("range outside tick bounds");
  return { tickLower, tickUpper };
}

/**
 * A two-sided range covering every price from `low` to `high` (both token1/token0 ratios, low <
 * high), widened outward to the tick spacing.
 */
export function liquidityRange(args: { low: Ratio; high: Ratio; tickSpacing: number }): RangePlan {
  const { low, high, tickSpacing } = args;
  if (!Number.isInteger(tickSpacing) || tickSpacing <= 0) throw new Error("bad tick spacing");
  const tickLower = floorToSpacing(floorTick(low), tickSpacing);
  const tickUpper = ceilToSpacing(ceilTick(high), tickSpacing);
  if (tickLower >= tickUpper) throw new RangeError("empty range");
  if (tickLower < MIN_TICK || tickUpper > MAX_TICK) throw new RangeError("range outside tick bounds");
  return { tickLower, tickUpper };
}
