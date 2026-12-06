// What the agent reads: the market summary, a target's history, Chainlink's price, results against
// the plan, and history.

import assert from "node:assert/strict";
import { test } from "node:test";

import { cardChannel, checkTargetTool, getMarketTool, setPriceAlertTool, sizeTradeTool } from "@perch/agent";
import { marketSummary, priceChangeBps, summarizeHistory, targetHistory, vsPlanBps } from "@perch/services/insights";
import { usdcPerLink, usdcPerLinkToRatio } from "@perch/services/orders";
import { referenceText, vsReferenceBps } from "@perch/services/reference-price";
import { getSqrtRatioAtTick, type PoolSwap, sqrtPriceX96OfRatio } from "@perch/uniswap";

import { createWorld, EVAL_POOL, EVAL_REFERENCE, EVAL_USER } from "../../evals/harness/world.ts";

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

test("Chainlink reference: exact gap to the pool price, either side", () => {
  const at15 = { ...EVAL_REFERENCE, answer: 1_500_000_000n };
  assert.equal(referenceText(EVAL_REFERENCE), "7.4626");
  assert.ok(Math.abs(vsReferenceBps(at("15"), at15)) <= 1, "the same price: no gap");
  assert.ok(Math.abs(vsReferenceBps(at("16.5"), at15) - 1000) <= 1, "16.5 is 10% above 15");
  assert.ok(Math.abs(vsReferenceBps(at("12"), at15) + 2000) <= 1, "12 is 20% below 15");
  const expected = (floatPrice(at("15")) / 7.4626875 - 1) * 10_000;
  assert.ok(Math.abs(vsReferenceBps(at("15"), EVAL_REFERENCE) - expected) <= 1);
});

test("target history: reached when inside the window's range; each change of side is one crossing", () => {
  const now = { sqrtPriceX96: at("15.2") };
  const swaps = [swap(1n, "15.8", 1n, -1n), swap(2n, "16.3", 1n, -1n), swap(3n, "15.9", 1n, -1n)];
  assert.deepEqual(targetHistory(now, swaps, at("15"), at("16")), { reached: true, crossings: 2 });
  assert.deepEqual(targetHistory(now, swaps, at("15"), at("17")), { reached: false, crossings: 0 });
  assert.deepEqual(targetHistory(now, [], null, at("15.2")), { reached: true, crossings: 0 }, "it is the price now");
});

test("check_target tool: distance, the last 24h against the target, and the target against Chainlink", async () => {
  const world = createWorld({
    pool: { ...EVAL_POOL, blockNumber: 10_000n },
    poolSwaps: [swap(9_000n, "16.3", 1n, -1n), swap(9_500n, "15.4", 1n, -1n)],
  });
  const result = await checkTargetTool.invoke('{"target_price":"16"}', ctx(world), new AbortController().signal);
  assert.equal(result.status, "success");
  const body = JSON.parse(result.content) as Record<string, unknown>;
  assert.equal(body.needs, "a rise");
  assert.equal(body.reached_in_window, true);
  assert.equal(body.times_crossed, 1, "16.3, then 15.4, then about 15 now");
  const reference = body.reference as Record<string, unknown>;
  assert.equal(reference.usd_per_link, "7.4626");
  assert.match(String(reference.target_vs_reference_percent), /^\+114\.\d\d$/);

  const blind = createWorld({ referencePrice: null });
  const unread = await checkTargetTool.invoke('{"target_price":"16"}', ctx(blind), new AbortController().signal);
  assert.equal(
    (JSON.parse(unread.status === "success" ? unread.content : "{}") as Record<string, unknown>).reference,
    "unavailable",
  );
  const bad = await checkTargetTool.invoke('{"target_price":"soon"}', ctx(world), new AbortController().signal);
  assert.equal(bad.status, "refused");
});

test("price alert tool: the user's price, the side it fires on, and refusals", async () => {
  const world = createWorld();
  const said = { ...ctx(world), userNumbers: new Set(["17", "14"]) };
  const signal = new AbortController().signal;
  const up = await setPriceAlertTool.invoke('{"price":"17"}', said, signal);
  assert.equal(up.status, "success");
  assert.equal((JSON.parse(up.content) as Record<string, unknown>).fires_when_link, "rises to it");
  const down = await setPriceAlertTool.invoke('{"price":"14"}', said, signal);
  assert.equal(
    (JSON.parse(down.status === "success" ? down.content : "{}") as Record<string, unknown>).fires_when_link,
    "falls to it",
  );
  assert.equal(
    (await setPriceAlertTool.invoke('{"price":"19"}', said, signal)).status,
    "refused",
    "never said by the user",
  );
  assert.equal(world.alerts.size, 2);
});

test("size_trade tool: the whole balance fits a 1% limit in the eval pool, nothing fits 0.01%", async () => {
  const world = createWorld();
  const signal = new AbortController().signal;
  const loose = await sizeTradeTool.invoke('{"sell_token":"LINK"}', ctx(world), signal);
  assert.equal(loose.status, "success");
  const body = JSON.parse(loose.content) as Record<string, unknown>;
  assert.equal(body.largest_amount_within, "2 LINK");
  assert.equal(body.whole_balance_impact_percent, "0.05", "the eval pool charges only the fee");
  const said = { ...ctx(world), userNumbers: new Set(["0.01"]) };
  const tight = await sizeTradeTool.invoke('{"sell_token":"LINK","max_impact_percent":"0.01"}', said, signal);
  assert.equal(
    (JSON.parse(tight.status === "success" ? tight.content : "{}") as Record<string, unknown>).largest_amount_within,
    "0 LINK",
  );
});
