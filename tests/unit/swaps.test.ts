// Swaps and stop-losses: minimums, refusals, the trigger boundary and plan-bound buttons.

import assert from "node:assert/strict";
import { test } from "node:test";

import { PlanError } from "@perch/common";
import { decodeOrderAction, usdcPerLinkToRatio } from "@perch/services/orders";
import {
  decodeSwapAction,
  encodeSwapAction,
  isTriggered,
  largestWithinImpact,
  minOut,
  planMarketSwap,
  planStopLoss,
  priceImpactBps,
  swapPlanHash,
} from "@perch/services/swaps";
import { compareTickToRatio, getSqrtRatioAtTick, type PoolState, type Quote } from "@perch/uniswap";

const pool: PoolState = {
  address: "0x237F043f3623B5a9F9Ea887eF04b4defdB15203f",
  blockNumber: 100n,
  sqrtPriceX96: 20456623597890701708580185464517660n,
  tick: 249242,
};
const LINK = 10n ** 18n;
const USDC = 10n ** 6n;
const quote = (amountIn: bigint, amountOut: bigint): Quote => ({
  amountIn,
  amountOut,
  sqrtPriceX96After: pool.sqrtPriceX96,
  blockNumber: pool.blockNumber,
});
const isPlanError = (re: RegExp) => (e: unknown) => e instanceof PlanError && re.test(e.message);

test("market swap: minimum from the quote, impact against spot, fee included", () => {
  const out = (15n * USDC * 9_995n) / 10_000n; // spot minus the 0.05% fee
  const plan = planMarketSwap({ tokenIn: "LINK", amount: "1", slippageBps: 100 }, pool, quote(LINK, out));
  assert.equal(plan.kind, "market");
  assert.equal(plan.tokenOut, "USDC");
  assert.equal(plan.quotedOutRaw, out);
  assert.equal(plan.minOutRaw, minOut(out, 100));
  assert.equal(plan.priceImpactBps, 5); // exactly the 0.05% pool fee
  assert.equal(priceImpactBps("LINK", LINK, out, pool), 5);
  assert.equal(priceImpactBps("LINK", LINK, 20n * USDC, pool), 0, "a better-than-spot quote is not negative");
});

test("market swap refusals: too much impact, bad slippage, nothing out, wrong quote", () => {
  const plan = (slippageBps: number, amountOut: bigint, amountIn = LINK) =>
    planMarketSwap({ tokenIn: "LINK", amount: "1", slippageBps }, pool, quote(amountIn, amountOut));
  assert.throws(() => plan(100, 13n * USDC), isPlanError(/move the price too much/));
  assert.throws(() => plan(0, 15n * USDC), isPlanError(/Slippage/));
  assert.throws(() => plan(501, 15n * USDC), isPlanError(/Slippage/));
  assert.throws(() => plan(100, 0n), isPlanError(/return nothing/));
  assert.throws(() => plan(100, 15n * USDC, 2n * LINK), /does not match/);
});

test("stop-loss selling LINK below 15: minimum fixed from the trigger price", () => {
  const plan = planStopLoss({ tokenIn: "LINK", amount: "0.5", triggerPrice: "14", slippageBps: 100, hours: 24 }, pool);
  assert.equal(plan.kind, "stop");
  assert.equal(plan.quotedOutRaw, 7n * USDC);
  assert.equal(plan.minOutRaw, 6_930_000n);
  assert.equal(plan.triggerPrice, "14");
  assert.equal(plan.priceImpactBps, null);
});

test("stop-loss refusals: trigger already reached on either side, bad hours", () => {
  const stop = (tokenIn: "LINK" | "USDC", triggerPrice: string, hours = 24) =>
    planStopLoss({ tokenIn, amount: "1", triggerPrice, slippageBps: 100, hours }, pool);
  assert.throws(() => stop("LINK", "16"), isPlanError(/already at or below 16/));
  assert.throws(() => stop("USDC", "14"), isPlanError(/already at or above 14/));
  assert.throws(() => stop("LINK", "14", 0), isPlanError(/1 to 168 hours/));
  assert.throws(() => stop("LINK", "x"), isPlanError(/not a price/));
  assert.doesNotThrow(() => stop("USDC", "16"));
});

test("trigger check is exact at the boundary", () => {
  const at = (tick: number) => ({ sqrtPriceX96: getSqrtRatioAtTick(tick) });
  const trigger = usdcPerLinkToRatio("14");
  // Selling LINK: fires once LINK is at most 14, that is once the pool ratio is at least 1/14.
  let lo = pool.tick;
  let hi = pool.tick + 2_000;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (isTriggered("LINK", at(mid), trigger)) hi = mid;
    else lo = mid;
  }
  // hi is the first tick at or past 14: one tick lower is not, and the exact square-root price is.
  assert.equal(isTriggered("LINK", at(lo), trigger), false);
  assert.equal(isTriggered("LINK", at(hi), trigger), true);
  // Independent exact check: hi is the first tick whose ratio reaches the trigger's.
  assert.ok(compareTickToRatio(hi, trigger) >= 0 && compareTickToRatio(lo, trigger) < 0);
  assert.equal(isTriggered("USDC", at(lo), trigger), true, "buying LINK above 14 fires on the other side");
});

test("plan hash binds every field, and swap buttons never decode as order buttons", () => {
  const plan = planStopLoss({ tokenIn: "LINK", amount: "0.5", triggerPrice: "14", slippageBps: 100, hours: 24 }, pool);
  assert.notEqual(swapPlanHash(plan, 1n), swapPlanHash({ ...plan, minOutRaw: plan.minOutRaw - 1n }, 1n));
  assert.notEqual(swapPlanHash(plan, 1n), swapPlanHash(plan, 2n));
  const data = encodeSwapAction("revoke", { id: 42n, planHash: "ab".repeat(32) });
  assert.ok(data.length <= 64);
  assert.deepEqual(decodeSwapAction(data), { action: "revoke", id: 42n, hashPrefix: "ab".repeat(8) });
  assert.equal(decodeOrderAction(data), null);
  assert.equal(decodeSwapAction("ap:42:abababababababab"), null);
});

test("sizing: the largest amount within the impact limit, by binary search over quotes", async () => {
  // Impact grows with size: 1 bp per 0.01 LINK; null (can't fill) above 5 LINK.
  const impactOf = (raw: bigint) => Promise.resolve(raw > 5n * 10n ** 18n ? null : Number(raw / 10n ** 16n));
  const largest = await largestWithinImpact(impactOf, 10n * 10n ** 18n, 100, 40);
  assert.ok(largest >= 10n ** 18n && largest < 10n ** 18n + 10n ** 16n, String(largest));
  assert.equal(await largestWithinImpact(impactOf, 5n * 10n ** 17n, 100), 5n * 10n ** 17n, "the whole amount fits");
  assert.equal(await largestWithinImpact(() => Promise.resolve(null), 10n ** 18n, 100), 0n, "nothing fits");
});
