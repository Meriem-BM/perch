// LiquidityAmounts.sol (rounded down, as the periphery library does).

import { Q96 } from "./constants.ts";
import { getSqrtRatioAtTick } from "./tick-math.ts";

const ordered = (a: bigint, b: bigint): [bigint, bigint] => (a > b ? [b, a] : [a, b]);

export function amount0ForLiquidity(sqrtA: bigint, sqrtB: bigint, liquidity: bigint): bigint {
  const [low, high] = ordered(sqrtA, sqrtB);
  return ((liquidity << 96n) * (high - low)) / high / low;
}

export function amount1ForLiquidity(sqrtA: bigint, sqrtB: bigint, liquidity: bigint): bigint {
  const [low, high] = ordered(sqrtA, sqrtB);
  return (liquidity * (high - low)) / Q96;
}

export function liquidityForAmount0(sqrtA: bigint, sqrtB: bigint, amount0: bigint): bigint {
  const [low, high] = ordered(sqrtA, sqrtB);
  return (amount0 * ((low * high) / Q96)) / (high - low);
}

export function liquidityForAmount1(sqrtA: bigint, sqrtB: bigint, amount1: bigint): bigint {
  const [low, high] = ordered(sqrtA, sqrtB);
  return (amount1 * Q96) / (high - low);
}

export type PositionAmounts = { amount0: bigint; amount1: bigint };

/** Token amounts a position holds at the current price. Basis for fill progress. */
export function positionAmounts(
  sqrtPriceX96: bigint,
  tickLower: number,
  tickUpper: number,
  liquidity: bigint,
): PositionAmounts {
  const lower = getSqrtRatioAtTick(tickLower);
  const upper = getSqrtRatioAtTick(tickUpper);
  if (sqrtPriceX96 <= lower) return { amount0: amount0ForLiquidity(lower, upper, liquidity), amount1: 0n };
  if (sqrtPriceX96 >= upper) return { amount0: 0n, amount1: amount1ForLiquidity(lower, upper, liquidity) };
  return {
    amount0: amount0ForLiquidity(sqrtPriceX96, upper, liquidity),
    amount1: amount1ForLiquidity(lower, sqrtPriceX96, liquidity),
  };
}
