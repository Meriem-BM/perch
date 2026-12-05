// Exact prices as rationals of raw token units: ratio = token1Raw / token0Raw.

import { MAX_TICK, Q192 } from "./constants.ts";
import { sqrtBigInt } from "./sqrt.ts";
import { getSqrtRatioAtTick, getTickAtSqrtRatio } from "./tick-math.ts";

export type Ratio = { num: bigint; den: bigint };

/** Parses a positive decimal string ("16", "0.0625") into an exact ratio. */
export function parseDecimal(text: string): Ratio {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw new Error(`not a positive decimal: ${JSON.stringify(text)}`);
  const fraction = match[2] ?? "";
  const ratio = { num: BigInt((match[1] ?? "0") + fraction), den: 10n ** BigInt(fraction.length) };
  if (ratio.num === 0n) throw new Error("price must be greater than zero");
  return ratio;
}

/**
 * Raw pool ratio (token1Raw / token0Raw) for a human price "1 base = price quote".
 * `baseIsToken0` makes the orientation explicit so a caller can never flip it by accident.
 */
export function humanPriceToRatio(price: Ratio, baseIsToken0: boolean, decimals0: number, decimals1: number): Ratio {
  const scale0 = 10n ** BigInt(decimals0);
  const scale1 = 10n ** BigInt(decimals1);
  // base = token0: token1 per token0 = price. base = token1: token1 per token0 = 1 / price.
  return baseIsToken0
    ? { num: price.num * scale1, den: price.den * scale0 }
    : { num: price.den * scale1, den: price.num * scale0 };
}

/** The Q64.96 square-root price for a ratio, rounded down. */
export function sqrtPriceX96OfRatio(ratio: Ratio): bigint {
  return sqrtBigInt((ratio.num * Q192) / ratio.den);
}

/** Exact comparison of the on-chain price at `tick` against a ratio: -1, 0 or 1. */
export function compareTickToRatio(tick: number, ratio: Ratio): number {
  const sqrt = getSqrtRatioAtTick(tick);
  const lhs = sqrt * sqrt * ratio.den;
  const rhs = ratio.num * Q192;
  return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
}

/** Greatest tick whose on-chain price is <= ratio. */
export function floorTick(ratio: Ratio): number {
  let tick = getTickAtSqrtRatio(sqrtPriceX96OfRatio(ratio));
  while (tick < MAX_TICK && compareTickToRatio(tick + 1, ratio) <= 0) tick++;
  while (compareTickToRatio(tick, ratio) > 0) tick--;
  return tick;
}

/** Smallest tick whose on-chain price is >= ratio. */
export function ceilTick(ratio: Ratio): number {
  const tick = floorTick(ratio);
  return compareTickToRatio(tick, ratio) === 0 ? tick : tick + 1;
}
