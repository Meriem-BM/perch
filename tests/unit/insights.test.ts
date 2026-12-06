// What the agent reads: the market summary, results against the plan, and history.

import assert from "node:assert/strict";
import { test } from "node:test";

import { cardChannel, getMarketTool } from "@perch/agent";
import { marketSummary, priceChangeBps, summarizeHistory, vsPlanBps } from "@perch/services/insights";
import { usdcPerLink, usdcPerLinkToRatio } from "@perch/services/orders";
import { getSqrtRatioAtTick, type PoolSwap, sqrtPriceX96OfRatio } from "@perch/uniswap";

import { createWorld, EVAL_POOL, EVAL_USER } from "../../evals/harness/world.ts";

const at = (price: string) => sqrtPriceX96OfRatio(usdcPerLinkToRatio(price));
const swap = (block: bigint, price: string, usdc: bigint, link: bigint): PoolSwap => ({
  blockNumber: block,
  amount0: usdc,
  amount1: link,
  sqrtPriceX96: at(price),
});
/** USDC per LINK as a float, from a sqrt price: an independent view of the same number. */
const floatPrice = (sqrt: bigint) => 1e12 / (Number(sqrt) / 2 ** 96) ** 2;

test("market summary: low, high, change since the first trade (opening unknown), and volume", () => {
  const swaps = [swap(10n, "14.8", 3_000_000n, -200_000_000_000_000_000n), swap(20n, "15.6", -1_500_000n, 10n ** 17n)];
  const now = { sqrtPriceX96: at("15") };
  const summary = marketSummary(now, swaps);
  assert.equal(summary.low, usdcPerLink(at("14.8")));
  assert.equal(summary.high, usdcPerLink(at("15.6")));
  assert.equal(summary.price, usdcPerLink(now.sqrtPriceX96));
  assert.equal(summary.swaps, 2);
  assert.equal(summary.volumeUsdcRaw, 4_500_000n);
  assert.equal(summary.volumeLinkRaw, 3n * 10n ** 17n);
  const expected = (floatPrice(now.sqrtPriceX96) / floatPrice(at("14.8")) - 1) * 10_000;
  const change = priceChangeBps(at("14.8"), now.sqrtPriceX96);
  assert.ok(Math.abs(change - expected) <= 1, `${change} vs ${expected}`);
  assert.equal(summary.change, "+1.35");
});

test("vs plan: positive is better for the seller, on both sides", () => {
  const planTick = EVAL_POOL.tick; // about 15 USDC per LINK
  const planSqrt = getSqrtRatioAtTick(planTick);
  const plan = floatPrice(planSqrt);
  // Sold 1 LINK for 16 USDC: better than plan.
  const sellLink = vsPlanBps("LINK", 16_000_000n, 10n ** 18n, planSqrt);
  assert.ok(Math.abs(sellLink - (16 / plan - 1) * 10_000) <= 1, String(sellLink));
  assert.ok(sellLink > 0);
  // Spent 16 USDC for 1 LINK: worse than plan for a buyer.
  const buyLink = vsPlanBps("USDC", 16_000_000n, 10n ** 18n, planSqrt);
  assert.ok(Math.abs(buyLink - (plan / 16 - 1) * 10_000) <= 1, String(buyLink));
  assert.ok(buyLink < 0);
});

test("history: settled orders with outcomes, the rest apart, fee totals over settled orders", () => {
  const world = createWorld();
  const closed = world.addOrder({
    status: "closed",
    sellToken: "LINK",
    tickLower: EVAL_POOL.tick,
    tickUpper: EVAL_POOL.tick + 10,
    amountInRaw: 10n ** 18n,
    received0Raw: 16_000_000n,
    received1Raw: 0n,
    fees0Raw: 4_000n,
    fees1Raw: 10n ** 14n,
  });
  const open = world.addOrder({ status: "open", sellToken: "LINK", tickLower: 0, tickUpper: 10 });
  const history = summarizeHistory([...world.orders.values()].reverse(), []);
  assert.deepEqual(
    history.orders.map((o) => o.order.id),
    [closed.id],
  );
  assert.deepEqual(
    history.unsettled.map((o) => o.id),
    [open.id],
  );
  const [outcome] = history.orders;
  assert.equal(outcome?.averagePrice, "16");
  assert.match(outcome.vsPlan ?? "", /^\+6\.\d\d$/);
  assert.equal(history.feesUsdcRaw, 4_000n);
  assert.equal(history.feesLinkRaw, 10n ** 14n);
});

const ctx = (world: ReturnType<typeof createWorld>) => ({
  services: world.services,
  userId: EVAL_USER,
  userNumbers: new Set<string>(),
  card: cardChannel(() => Promise.reject(new Error("no cards"))),
});

test("get_market tool: reads only the window it was asked for, and reports depth from the quoter", async () => {
  const world = createWorld({
    pool: { ...EVAL_POOL, blockNumber: 1_000n }, // a one-hour window is blocks 700 to 1000
    poolSwaps: [swap(1n, "20", 1n, -1n), swap(900n, "14.8", 3_000_000n, -2n * 10n ** 17n)],
  });
  const result = await getMarketTool.invoke(JSON.stringify({ hours: 1 }), ctx(world), new AbortController().signal);
  assert.equal(result.status, "success");
  const body = JSON.parse(result.content) as Record<string, unknown>;
  assert.equal(body.trades, 1, "the block-1 trade is outside a one-hour window");
  assert.equal(body.low, usdcPerLink(at("14.8")));
  assert.equal(body.price_when_window_opened, null, "the world can't read old blocks by default");
  assert.equal(body.change_measured_from, "after_first_trade");
  const known = createWorld({
    pool: { ...EVAL_POOL, blockNumber: 1_000n },
    poolSwaps: [swap(900n, "14.8", 3_000_000n, -2n * 10n ** 17n)],
    openingSqrtPrice: at("15"),
  });
  const opened = await getMarketTool.invoke("{}", ctx(known), new AbortController().signal);
  const openedBody = JSON.parse(opened.status === "success" ? opened.content : "{}") as Record<string, unknown>;
  assert.equal(openedBody.price_when_window_opened, usdcPerLink(at("15")));
  assert.equal(openedBody.change_measured_from, "window_opened");
  assert.equal(openedBody.high, usdcPerLink(at("15")));
  assert.deepEqual(Object.keys(body.price_impact_percent as object), ["sell_1_link", "sell_15_usdc"]);
});
