// Turns a user's order request into an exact range-order plan. Pure: no I/O.

import { createHash } from "node:crypto";

import { parseUnits } from "viem";

import { MAX_ORDER_HOURS, MIN_ORDER_HOURS, PlanError } from "@perch/common";
import {
  amount0ForLiquidity,
  amount1ForLiquidity,
  getSqrtRatioAtTick,
  liquidityForAmount0,
  liquidityForAmount1,
  liquidityRange,
  planRange,
  type PoolState,
  type Ratio,
  TargetReachedError,
  TEST_POOL,
} from "@perch/uniswap";

import { MAX_AMOUNT } from "./constants.ts";
import { usdcPerLink, usdcPerLinkToRatio } from "./pricing.ts";
import { counterToken, tokenDecimals } from "./tokens.ts";
import type { LiquidityInput, Plan, PlanInput, SellToken } from "./types.ts";

/** Parses an amount of `token` as the user wrote it, within the test limits. */
export function parseAmount(token: SellToken, text: string): bigint {
  const value = text.trim().replaceAll(",", "");
  if (!/^\d+(\.\d+)?$/.test(value)) throw new PlanError(`"${text}" is not an amount I can use.`);
  const decimals = tokenDecimals(token);
  if ((value.split(".")[1] ?? "").length > decimals) throw new PlanError(`${token} has only ${decimals} decimals.`);
  const raw = parseUnits(value, decimals);
  if (raw === 0n) throw new PlanError("The amount must be more than zero.");
  if (raw > parseUnits(MAX_AMOUNT[token], decimals))
    throw new PlanError(`The test limit is ${MAX_AMOUNT[token]} ${token} per order.`);
  return raw;
}

function checkHours(hours: number): void {
  if (!Number.isInteger(hours) || hours < MIN_ORDER_HOURS || hours > MAX_ORDER_HOURS) {
    throw new PlanError(`Orders can stay open from ${MIN_ORDER_HOURS} to ${MAX_ORDER_HOURS} hours.`);
  }
}

function parseTarget(text: string): Ratio {
  try {
    return usdcPerLinkToRatio(text);
  } catch {
    throw new PlanError(`"${text}" is not a price I can use.`);
  }
}

export function planOrder(input: PlanInput, pool: PoolState): Plan {
  checkHours(input.hours);
  const amountInRaw = parseAmount(input.sellToken, input.amount);
  const target = parseTarget(input.targetPrice);
  // Selling USDC (token0) waits for LINK to get cheaper, that is for token1/token0 to rise.
  const sellToken0 = input.sellToken === "USDC";
  let range;
  try {
    range = planRange({ sellToken0, target, currentTick: pool.tick, tickSpacing: TEST_POOL.tickSpacing });
  } catch (error) {
    if (error instanceof TargetReachedError) {
      throw new PlanError(
        `LINK is already at ${usdcPerLink(pool.sqrtPriceX96)} USDC, past your ${input.targetPrice}. ` +
          "A limit order can't be placed there; a regular swap would fill now.",
      );
    }
    throw error;
  }
  const lower = getSqrtRatioAtTick(range.tickLower);
  const upper = getSqrtRatioAtTick(range.tickUpper);
  const expectedOutRaw = sellToken0
    ? amount1ForLiquidity(lower, upper, liquidityForAmount0(lower, upper, amountInRaw))
    : amount0ForLiquidity(lower, upper, liquidityForAmount1(lower, upper, amountInRaw));
  if (expectedOutRaw === 0n) throw new PlanError("That amount is too small to place as an order.");
  return {
    strategy: "range_limit",
    sellToken: input.sellToken,
    buyToken: counterToken(input.sellToken),
    amountInRaw,
    targetPrice: input.targetPrice.replaceAll(",", ""),
    pairedAmountRaw: null,
    ...range,
    expectedOutRaw,
    planBlock: pool.blockNumber,
    planTick: pool.tick,
    hours: input.hours,
  };
}

/**
 * An LP position from `lowPrice` to `highPrice` USDC per LINK (widened outward to the tick
 * spacing) holding `amount` of `token`, and the other token in the ratio the current price needs.
 * The price must be strictly inside the range: otherwise the position would hold one token only,
 * which is a limit order.
 */
export function planLiquidity(input: LiquidityInput, pool: PoolState): Plan {
  checkHours(input.hours);
  const amountInRaw = parseAmount(input.token, input.amount);
  const low = parseTarget(input.lowPrice);
  const high = parseTarget(input.highPrice);
  // Ratios are LINK per USDC: the higher USDC price is the lower ratio, so the lower tick.
  if (low.num * high.den <= high.num * low.den) throw new PlanError("The low price must be below the high price.");
  const { tickLower, tickUpper } = liquidityRange({ low: high, high: low, tickSpacing: TEST_POOL.tickSpacing });
  const lower = getSqrtRatioAtTick(tickLower);
  const upper = getSqrtRatioAtTick(tickUpper);
  const price = pool.sqrtPriceX96;
  if (price <= lower || price >= upper) {
    throw new PlanError(
      `LINK is at ${usdcPerLink(price)} USDC, outside ${input.lowPrice} to ${input.highPrice}. ` +
        "A range that does not include the price holds one token only: that is a limit order.",
    );
  }
  // USDC is token0, held from the price up to the upper tick; LINK is token1, from the lower tick.
  const pairedAmountRaw =
    input.token === "USDC"
      ? amount1ForLiquidity(lower, price, liquidityForAmount0(price, upper, amountInRaw))
      : amount0ForLiquidity(price, upper, liquidityForAmount1(lower, price, amountInRaw));
  if (pairedAmountRaw === 0n) throw new PlanError("That amount is too small for this range.");
  const paired = counterToken(input.token);
  if (pairedAmountRaw > parseUnits(MAX_AMOUNT[paired], tokenDecimals(paired))) {
    throw new PlanError(`That needs more than the test limit of ${MAX_AMOUNT[paired]} ${paired}.`);
  }
  return {
    strategy: "liquidity",
    sellToken: input.token,
    buyToken: paired,
    amountInRaw,
    targetPrice: null,
    pairedAmountRaw,
    tickLower,
    tickUpper,
    expectedOutRaw: pairedAmountRaw,
    planBlock: pool.blockNumber,
    planTick: pool.tick,
    hours: input.hours,
  };
}

/** Binds an approval to the exact plan and user. Any change to a field changes the hash. */
export function planHash(plan: Plan, userId: bigint): string {
  const canonical = [
    userId,
    plan.strategy,
    plan.sellToken,
    plan.amountInRaw,
    plan.targetPrice ?? "",
    plan.pairedAmountRaw ?? "",
    plan.tickLower,
    plan.tickUpper,
    plan.expectedOutRaw,
    plan.planBlock,
    plan.hours,
  ].join("|");
  return createHash("sha256").update(canonical).digest("hex");
}
