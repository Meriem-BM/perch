// Exact Uniswap v3 math: ticks, prices, ranges that never fill worse than asked, position amounts.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  compareTickToRatio,
  floorTick,
  getSqrtRatioAtTick,
  getTickAtSqrtRatio,
  humanPriceToRatio,
  liquidityForAmount1,
  MAX_SQRT_RATIO,
  MAX_TICK,
  MIN_SQRT_RATIO,
  MIN_TICK,
  parseDecimal,
  planRange,
  positionAmounts,
  Q96,
} from "@perch/uniswap";

test("getSqrtRatioAtTick matches TickMath.sol constants", () => {
  assert.equal(getSqrtRatioAtTick(0), Q96);
  assert.equal(MIN_SQRT_RATIO, 4295128739n);
  assert.equal(MAX_SQRT_RATIO, 1461446703485210103287273052203988822378723970342n);
  assert.throws(() => getSqrtRatioAtTick(MAX_TICK + 1));
  assert.throws(() => getSqrtRatioAtTick(MIN_TICK - 1));
});

test("getSqrtRatioAtTick is strictly increasing and inverts via getTickAtSqrtRatio", () => {
  for (const t of [MIN_TICK, -500000, -276325, -1, 0, 1, 10, 252000, 500000, MAX_TICK - 1]) {
    const s = getSqrtRatioAtTick(t);
    assert.ok(getSqrtRatioAtTick(t + 1) > s);
    assert.equal(getTickAtSqrtRatio(s), t);
    assert.equal(getTickAtSqrtRatio(s + 1n), t);
    assert.equal(getTickAtSqrtRatio(getSqrtRatioAtTick(t + 1) - 1n), t);
  }
});

test("parseDecimal is exact and rejects junk", () => {
  assert.deepEqual(parseDecimal("16.25"), { num: 1625n, den: 100n });
  assert.deepEqual(parseDecimal("16"), { num: 16n, den: 1n });
  for (const bad of ["", "-1", "1e3", "0", "0.00", "1,000", "abc"]) assert.throws(() => parseDecimal(bad));
});

test("floorTick is the greatest tick at or below the ratio, exactly", () => {
  const r = humanPriceToRatio(parseDecimal("16"), false, 6, 18);
  const t = floorTick(r);
  assert.ok(compareTickToRatio(t, r) <= 0);
  assert.ok(compareTickToRatio(t + 1, r) > 0);
  // exact tick boundaries round-trip
  const s = getSqrtRatioAtTick(1234);
  assert.equal(floorTick({ num: s * s, den: 1n << 192n }), 1234);
});

const USDC_DEC = 6;
const LINK_DEC = 18;

test("sell LINK (token1) at 16 USDC: range at or below current, never worse than 16", () => {
  const target = humanPriceToRatio(parseDecimal("16"), false, USDC_DEC, LINK_DEC);
  const current = humanPriceToRatio(parseDecimal("15"), false, USDC_DEC, LINK_DEC);
  const currentTick = floorTick(current);
  const { tickLower, tickUpper } = planRange({ sellToken0: false, target, currentTick, tickSpacing: 10 });
  assert.equal(tickUpper - tickLower, 10);
  assert.equal(tickUpper % 10, 0);
  assert.ok(tickUpper <= currentTick);
  // Lower tick = more USDC per LINK. Both edges must give at least 16 USDC per LINK,
  // i.e. token1/token0 ratio at the edges <= target ratio.
  assert.ok(compareTickToRatio(tickUpper, target) <= 0);
  assert.ok(compareTickToRatio(tickLower, target) <= 0);
});

test("sell USDC (token0) for LINK when LINK drops to 14: range above current", () => {
  // price of USDC in LINK rises when LINK falls: 1 USDC = 1/14 LINK
  const target = humanPriceToRatio(parseDecimal("14"), false, USDC_DEC, LINK_DEC);
  const currentTick = floorTick(humanPriceToRatio(parseDecimal("15"), false, USDC_DEC, LINK_DEC));
  const { tickLower } = planRange({ sellToken0: true, target, currentTick, tickSpacing: 10 });
  assert.ok(tickLower > currentTick);
  assert.ok(compareTickToRatio(tickLower, target) >= 0);
});

test("negative ticks round on the safe side", () => {
  // token0 18dp, token1 6dp: ratios far below 1, ticks negative
  const target = humanPriceToRatio(parseDecimal("2000"), true, 18, 6);
  const currentTick = floorTick(humanPriceToRatio(parseDecimal("1900"), true, 18, 6));
  assert.ok(currentTick < 0);
  const { tickLower } = planRange({ sellToken0: true, target, currentTick, tickSpacing: 60 });
  assert.ok(tickLower % 60 === 0);
  assert.ok(compareTickToRatio(tickLower, target) >= 0);
  assert.ok(compareTickToRatio(tickLower - 60, target) < 0);
});

test("positionAmounts: one-sided token1 below price converts to token0 as price falls through", () => {
  const tickLower = 248000;
  const tickUpper = 248010;
  const a = getSqrtRatioAtTick(tickLower);
  const b = getSqrtRatioAtTick(tickUpper);
  const L = liquidityForAmount1(a, b, 10n ** 18n);
  const above = positionAmounts(getSqrtRatioAtTick(tickUpper + 5), tickLower, tickUpper, L);
  assert.equal(above.amount0, 0n);
  assert.ok(above.amount1 <= 10n ** 18n && above.amount1 > 10n ** 18n - 10n ** 6n);
  const mid = positionAmounts(getSqrtRatioAtTick(tickLower + 5), tickLower, tickUpper, L);
  assert.ok(mid.amount0 > 0n && mid.amount1 > 0n);
  const below = positionAmounts(getSqrtRatioAtTick(tickLower - 1), tickLower, tickUpper, L);
  assert.equal(below.amount1, 0n);
  assert.ok(below.amount0 > 0n);
});
