// Orders: range planning, LP positions, fill and receipts, expiry, and plan-bound buttons.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toPlainText } from "@perch/channels";
import { formatBps, PlanError } from "@perch/common";
import {
  averagePrice,
  decodeOrderAction,
  encodeOrderAction,
  type Fill,
  fillOf,
  formatToken,
  isInRange,
  liquidity,
  nextNotice,
  type Order,
  type Plan,
  planHash,
  planLiquidity,
  planOrder,
  rangeLimit,
  rangePrices,
  receiptText,
  usdcPerLinkToRatio,
} from "@perch/services/orders";
import { claimRefusal } from "@perch/services/plans";
import {
  compareTickToRatio,
  getSqrtRatioAtTick,
  humanPriceToRatio,
  liquidityForAmount0,
  liquidityForAmount1,
  parseDecimal,
  type PoolState,
  sqrtPriceX96OfRatio,
  TEST_POOL,
} from "@perch/uniswap";

import { createWorld, EVAL_POOL } from "../../evals/harness/world.ts";

describe("limit order planner", () => {
  const pool: PoolState = {
    address: "0x237F043f3623B5a9F9Ea887eF04b4defdB15203f",
    blockNumber: 100n,
    sqrtPriceX96: 20456623597890701708580185464517660n,
    tick: 249242,
  };
  const ratio = (p: string) => humanPriceToRatio(parseDecimal(p), false, 6, 18);

  test("sell LINK at 16: matches the fork rehearsal and is never below 16", () => {
    const p = planOrder({ sellToken: "LINK", amount: "0.25", targetPrice: "16", hours: 24 }, pool);
    assert.equal(p.tickLower, 248580);
    assert.equal(p.tickUpper, 248590);
    assert.equal(p.buyToken, "USDC");
    assert.deepEqual(rangePrices(p), ["16.0108", "16.0268"]);
    // Fork run actually received 4.004703 USDC before fees; the plan must agree to the unit (both round down).
    assert.equal(formatToken("USDC", p.expectedOutRaw), "4.004703");
    assert.ok(compareTickToRatio(p.tickUpper, ratio("16")) <= 0);
  });

  test("sell USDC at 14 (buy LINK when it drops): range above, never above 14", () => {
    const p = planOrder({ sellToken: "USDC", amount: "10", targetPrice: "14", hours: 24 }, pool);
    assert.ok(p.tickLower > pool.tick);
    assert.ok(compareTickToRatio(p.tickLower, ratio("14")) >= 0);
    const [low, high] = rangePrices(p);
    assert.ok(Number(high) <= 14 && Number(low) < Number(high));
    assert.equal(p.buyToken, "LINK");
    // Average fill is inside the range: between 10/high and 10/low LINK.
    assert.equal(formatToken("LINK", p.expectedOutRaw), "0.715205");
    assert.ok(10 / Number(high) < 0.715205 && 0.715205 < 10 / Number(low));
  });

  test("refusals are plain user-facing messages", () => {
    const bad = (input: Partial<Parameters<typeof planOrder>[0]>, re: RegExp) =>
      assert.throws(
        () => planOrder({ sellToken: "LINK", amount: "1", targetPrice: "16", hours: 24, ...input }, pool),
        (e: unknown) => e instanceof PlanError && re.test(e.message),
      );
    bad({ targetPrice: "14" }, /already at 15 USDC/);
    bad({ sellToken: "USDC", targetPrice: "16" }, /already at 15 USDC/);
    bad({ amount: "0" }, /more than zero/);
    bad({ amount: "-1" }, /not an amount/);
    bad({ amount: "1e3" }, /not an amount/);
    bad({ amount: "101" }, /test limit is 100 LINK/);
    bad({ sellToken: "USDC", amount: "1.0000001", targetPrice: "14" }, /only 6 decimals/);
    bad({ targetPrice: "abc" }, /not a price/);
    bad({ hours: 0 }, /1 to 168/);
    bad({ hours: 1.5 }, /1 to 168/);
  });

  test("plan hash changes with any field and with the user", () => {
    const p = planOrder({ sellToken: "LINK", amount: "0.25", targetPrice: "16", hours: 24 }, pool);
    const h = planHash(p, 1n);
    assert.match(h, /^[0-9a-f]{64}$/);
    assert.notEqual(planHash(p, 2n), h);
    for (const change of [
      { tickLower: p.tickLower - 10 },
      { amountInRaw: p.amountInRaw + 1n },
      { hours: 25 },
    ] as Partial<Plan>[]) {
      assert.notEqual(planHash({ ...p, ...change }, 1n), h);
    }
  });
});

describe("liquidity positions", () => {
  const pool: PoolState = EVAL_POOL; // 15 USDC per LINK
  const at = (price: string) => ({ ...pool, sqrtPriceX96: sqrtPriceX96OfRatio(usdcPerLinkToRatio(price)) });

  test("the range covers the request, sits on the tick spacing, and contains the price", () => {
    const plan = planLiquidity({ token: "LINK", amount: "1", lowPrice: "14", highPrice: "16", hours: 24 }, pool);
    assert.equal(plan.strategy, "liquidity");
    assert.equal(plan.tickLower % TEST_POOL.tickSpacing, 0);
    assert.equal(plan.tickUpper % TEST_POOL.tickSpacing, 0);
    const [low, high] = rangePrices(plan);
    assert.ok(Number(low) <= 14 && Number(high) >= 16, `${low} to ${high}`);
    assert.ok(Number(low) > 13.9 && Number(high) < 16.1, "widened by at most a spacing");
    assert.ok(plan.tickLower < pool.tick && pool.tick < plan.tickUpper);
    assert.equal(plan.targetPrice, null);
  });

  test("the paired amount is what the same liquidity needs on the other side (exact, rounded down)", () => {
    for (const token of ["LINK", "USDC"] as const) {
      const plan = planLiquidity(
        { token, amount: token === "LINK" ? "1" : "15", lowPrice: "14", highPrice: "16", hours: 24 },
        pool,
      );
      const lower = getSqrtRatioAtTick(plan.tickLower);
      const upper = getSqrtRatioAtTick(plan.tickUpper);
      const paired = plan.pairedAmountRaw ?? 0n;
      const [usdc, link] = token === "USDC" ? [plan.amountInRaw, paired] : [paired, plan.amountInRaw];
      // The mint takes the smaller liquidity of the two sides; they agree to within rounding.
      const fromUsdc = liquidityForAmount0(pool.sqrtPriceX96, upper, usdc);
      const fromLink = liquidityForAmount1(lower, pool.sqrtPriceX96, link);
      const gap = fromUsdc > fromLink ? fromUsdc - fromLink : fromLink - fromUsdc;
      assert.ok(
        gap * 1_000_000n <= (fromUsdc > fromLink ? fromUsdc : fromLink),
        `${token}: ${fromUsdc} vs ${fromLink}`,
      );
      assert.ok(paired > 0n);
    }
    // A symmetric range at 15: 1 LINK pairs with roughly 15 USDC (not exactly: the range is in price, not value).
    const plan = planLiquidity({ token: "LINK", amount: "1", lowPrice: "14", highPrice: "16", hours: 24 }, pool);
    const usdc = Number(plan.pairedAmountRaw) / 1e6;
    assert.ok(usdc > 12 && usdc < 18, String(usdc));
  });

  test("refusals: a range that misses the price, an inverted range, amounts past the test limit", () => {
    const refuses = (input: Parameters<typeof planLiquidity>[0], pattern: RegExp) =>
      assert.throws(
        () => planLiquidity(input, pool),
        (error: unknown) => error instanceof PlanError && pattern.test(error.message),
      );
    refuses(
      { token: "LINK", amount: "1", lowPrice: "16", highPrice: "18", hours: 24 },
      /outside 16 to 18.*limit order/,
    );
    refuses({ token: "LINK", amount: "1", lowPrice: "16", highPrice: "14", hours: 24 }, /low price must be below/);
    refuses({ token: "LINK", amount: "1", lowPrice: "15", highPrice: "15", hours: 24 }, /low price must be below/);
    refuses({ token: "LINK", amount: "99", lowPrice: "1", highPrice: "15.1", hours: 24 }, /test limit/);
  });

  function openLp(notified: Order["notified"]): Order {
    const world = createWorld();
    const plan = planLiquidity({ token: "LINK", amount: "1", lowPrice: "14", highPrice: "16", hours: 24 }, pool);
    return world.addOrder({ ...plan, status: "open", notified });
  }

  test("strategy: notices on leaving and re-entering the range, each once; never closes by itself", () => {
    const order = openLp("none");
    const inside = at("15.5");
    const above = at("16.5");
    const fill = liquidity.fill(order, inside, 10n ** 15n);
    assert.equal(liquidity.notice(order, inside, fill), null);
    assert.equal(liquidity.notice(order, above, fill)?.state, "out_of_range");
    const out = { ...order, notified: "out_of_range" as const };
    assert.equal(liquidity.notice(out, above, fill), null, "sent once");
    assert.equal(liquidity.notice(out, inside, fill)?.state, "none");
    assert.match(liquidity.notice(out, inside, fill)?.text(out, 0, "15.5") ?? "", /back in range/);
    assert.equal(liquidity.isComplete(fill), false);
    assert.equal(liquidity.atExpiry(fill), "ask");
    assert.ok(isInRange(order, inside) && !isInRange(order, above));
  });
});

describe("fill and receipt", () => {
  const linkSell = { sellToken: "LINK" as const, tickLower: 248580, tickUpper: 248590 };
  const L = liquidityForAmount1(getSqrtRatioAtTick(248580), getSqrtRatioAtTick(248590), 250_000_000_000_000_000n);
  const at = (tick: number) => ({ tick, sqrtPriceX96: getSqrtRatioAtTick(tick) });

  test("fill: 0 before the range, partial inside, 100 only once fully crossed (by tick)", () => {
    assert.equal(fillOf(linkSell, at(249242), L).fillBps, 0);
    const mid = fillOf(linkSell, at(248585), L);
    assert.ok(mid.fillBps > 4000 && mid.fillBps < 6000, String(mid.fillBps));
    assert.equal(mid.fullyCrossed, false);
    // At tickLower exactly the position is all USDC, but the tick is still in range: not crossed.
    assert.equal(fillOf(linkSell, at(248580), L).fullyCrossed, false);
    const done = fillOf(linkSell, at(248579), L);
    assert.equal(done.fullyCrossed, true);
    assert.equal(done.fillBps, 10000);
    assert.equal(done.sellLeft, 0n);
  });

  test("notices: started, half, reversal after half, half again; only the reversal is explained", () => {
    assert.equal(nextNotice({ notified: "none" }, 0), null);
    assert.equal(nextNotice({ notified: "none" }, 10)?.state, "started");
    assert.equal(nextNotice({ notified: "none" }, 6000)?.state, "half");
    assert.equal(nextNotice({ notified: "started" }, 4999), null);
    assert.equal(nextNotice({ notified: "started" }, 5000)?.state, "half");
    assert.equal(nextNotice({ notified: "half" }, 3000), null);
    assert.equal(nextNotice({ notified: "half" }, 2499)?.state, "reversed");
    assert.equal(nextNotice({ notified: "reversed" }, 4000), null);
    assert.equal(nextNotice({ notified: "reversed" }, 5000)?.state, "half");
    // Progress cards speak for themselves; a reversal gets the agent's explanation.
    assert.equal(nextNotice({ notified: "none" }, 10)?.explain, false);
    assert.equal(nextNotice({ notified: "half" }, 2499)?.explain, true);
  });

  test("receipt: exact average price, fees separate, links", () => {
    const o = {
      id: 3n,
      strategy: "range_limit" as const,
      sellToken: "LINK" as const,
      closeReason: "filled" as const,
      amountInRaw: 250_000_000_000_000_000n,
    };
    assert.equal(averagePrice(o, 4_004_703n, 0n), "16.0188");
    assert.equal(averagePrice(o, 0n, o.amountInRaw), null);
    assert.equal(averagePrice(o, 2_000_000n, 125_000_000_000_000_000n), "16");
    const text = toPlainText(
      receiptText(
        o,
        { principal0: 4_004_703n, principal1: 0n, fees0: 2_003n, fees1: 0n },
        { decrease: "0xd", collect: "0xc" },
      ),
    );
    assert.match(text, /^✅ Order #3 filled\n\nBack in your wallet: 4\.004703 USDC\n/);
    assert.match(text, /Average price: 16\.0188 USDC per LINK/);
    assert.match(text, /Fees earned: 0\.002003 USDC \+ 0 LINK/);
    assert.match(text, /Withdraw \(https:\/\/\S+\/tx\/0xd\) · Collect \(https:\/\/\S+\/tx\/0xc\)/);
    assert.equal(formatBps(10000), "100.00");
    assert.equal(formatBps(5), "0.05");
  });
});

describe("strategies", () => {
  const fill = (fillBps: number, fullyCrossed = false): Fill => ({ fillBps, fullyCrossed, sellLeft: 0n, bought: 0n });

  test("range_limit at expiry: close an untouched order, ask about a partial one", () => {
    assert.equal(rangeLimit.atExpiry(fill(0)), "close");
    assert.equal(rangeLimit.atExpiry(fill(1)), "ask");
  });
});

describe("order buttons", () => {
  const order = { id: 42n, planHash: "0123456789abcdef".repeat(4) };

  test("order buttons round-trip and carry the plan hash prefix", () => {
    for (const action of ["approve", "cancel", "close", "keep", "dismiss"] as const) {
      const data = encodeOrderAction(action, order);
      assert.ok(data.length <= 64, "fits Telegram callback_data");
      assert.deepEqual(decodeOrderAction(data), { action, id: 42n, hashPrefix: "0123456789abcdef" });
    }
    assert.equal(encodeOrderAction("approve", order), "ap:42:0123456789abcdef");
  });

  test("malformed or unknown button data is rejected", () => {
    for (const data of [
      "",
      "ap:42",
      "zz:42:0123456789abcdef",
      "ap:x:0123456789abcdef",
      "ap:42:0123",
      "ap:42:0123456789ABCDEF",
    ]) {
      assert.equal(decodeOrderAction(data), null, data);
    }
  });
});

describe("approval refusals", () => {
  const plan = { id: 7n, planHash: "0123456789abcdef".repeat(4) };
  const copy = { noun: "plan", expired: "Expired." };

  test("claim refusal: names why an Approve press claimed nothing", () => {
    const found = (status: string, userId = 1n) => ({ userId, planHash: plan.planHash, status });
    assert.equal(claimRefusal(null, 1n, "0123", copy), "This plan is not yours or no longer exists.");
    assert.equal(claimRefusal(found("proposed", 2n), 1n, "0123", copy), "This plan is not yours or no longer exists.");
    assert.equal(claimRefusal(found("proposed"), 1n, "ffff", copy), "This plan is not yours or no longer exists.");
    assert.equal(claimRefusal(found("proposed"), 1n, "0123", copy), "Expired.");
    assert.equal(claimRefusal(found("cancelled"), 1n, "0123", copy), "This plan was replaced or cancelled.");
    assert.equal(claimRefusal(found("open"), 1n, "0123", copy), "This plan is already open.");
  });
});
