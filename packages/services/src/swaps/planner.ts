// Turns a swap or stop-loss request into an exact plan. Pure: no I/O.

import { createHash } from "node:crypto";

import { PlanError } from "@perch/common";
import { type PoolState, Q192, type Quote, type Ratio } from "@perch/uniswap";

import { counterToken, parseAmount, type SellToken, usdcPerLink, usdcPerLinkToRatio } from "../orders/index.ts";
import { MAX_PRICE_IMPACT_BPS, MAX_SLIPPAGE_BPS, MAX_STOP_HOURS } from "./constants.ts";
import type { SwapPlan } from "./types.ts";

const BPS = 10_000n;

export type MarketSwapInput = { tokenIn: SellToken; amount: string; slippageBps: number };
export type StopLossInput = MarketSwapInput & { triggerPrice: string; hours: number };

/** The raw amount a quote must at least return, after `slippageBps`. Rounds down. */
export const minOut = (amount: bigint, slippageBps: number) => (amount * (BPS - BigInt(slippageBps))) / BPS;

/** What `amountIn` of `tokenIn` is worth at a pool ratio (token1 per token0, raw units). Rounds down. */
export function valueAt(tokenIn: SellToken, amountIn: bigint, ratio: Ratio): bigint {
  // USDC is token0: LINK out = USDC in * ratio. LINK in: USDC out = LINK in / ratio.
  return tokenIn === "USDC" ? (amountIn * ratio.num) / ratio.den : (amountIn * ratio.den) / ratio.num;
}

/** The pool's spot ratio from its square-root price, exactly (num / den = sqrtPriceX96^2 / 2^192). */
export const spotRatio = (pool: Pick<PoolState, "sqrtPriceX96">): Ratio => ({
  num: pool.sqrtPriceX96 * pool.sqrtPriceX96,
  den: Q192,
});

/** How far `amountOut` is below the spot value of `amountIn` (fee included), in bps; never negative. */
export function priceImpactBps(
  tokenIn: SellToken,
  amountIn: bigint,
  amountOut: bigint,
  pool: Pick<PoolState, "sqrtPriceX96">,
): number {
  const spot = valueAt(tokenIn, amountIn, spotRatio(pool));
  return spot > amountOut ? Number(((spot - amountOut) * BPS) / spot) : 0;
}

function checkSlippage(slippageBps: number): void {
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new PlanError(`Slippage can be from 0.01% to ${MAX_SLIPPAGE_BPS / 100}%.`);
  }
}

/** A swap now, priced by the quoter at the pool's current block. */
export function planMarketSwap(input: MarketSwapInput, pool: PoolState, quote: Quote): SwapPlan {
  checkSlippage(input.slippageBps);
  const amountInRaw = parseAmount(input.tokenIn, input.amount);
  if (quote.amountIn !== amountInRaw || quote.blockNumber !== pool.blockNumber) {
    throw new Error("quote does not match the plan's amount and block");
  }
  if (quote.amountOut === 0n) throw new PlanError("The pool would return nothing for that amount.");
  const impact = priceImpactBps(input.tokenIn, amountInRaw, quote.amountOut, pool);
  if (impact > MAX_PRICE_IMPACT_BPS) {
    throw new PlanError(
      `That swap would move the price too much (about ${impact / 100}% worse than ` +
        `${usdcPerLink(pool.sqrtPriceX96)} USDC per LINK). The test pool is thin: try a smaller amount.`,
    );
  }
  return {
    kind: "market",
    tokenIn: input.tokenIn,
    tokenOut: counterToken(input.tokenIn),
    amountInRaw,
    quotedOutRaw: quote.amountOut,
    minOutRaw: minOut(quote.amountOut, input.slippageBps),
    slippageBps: input.slippageBps,
    triggerPrice: null,
    priceImpactBps: impact,
    planBlock: pool.blockNumber,
    hours: 0,
  };
}

/**
 * A stop: sell LINK if its price falls to the trigger, or buy LINK with USDC if it rises to it.
 * The minimum out is fixed now, from the trigger price, so the mandate cannot be filled worse.
 */
export function planStopLoss(input: StopLossInput, pool: PoolState): SwapPlan {
  checkSlippage(input.slippageBps);
  if (!Number.isInteger(input.hours) || input.hours < 1 || input.hours > MAX_STOP_HOURS) {
    throw new PlanError(`A stop-loss can stay armed from 1 to ${MAX_STOP_HOURS} hours.`);
  }
  const amountInRaw = parseAmount(input.tokenIn, input.amount);
  let trigger: Ratio;
  try {
    trigger = usdcPerLinkToRatio(input.triggerPrice);
  } catch {
    throw new PlanError(`"${input.triggerPrice}" is not a price I can use.`);
  }
  const now = usdcPerLink(pool.sqrtPriceX96);
  if (isTriggered(input.tokenIn, pool, trigger)) {
    const side = input.tokenIn === "LINK" ? "at or below" : "at or above";
    throw new PlanError(`LINK is already ${side} ${input.triggerPrice} (now ${now} USDC). A swap would run now.`);
  }
  const quotedOutRaw = valueAt(input.tokenIn, amountInRaw, trigger);
  if (quotedOutRaw === 0n) throw new PlanError("That amount is too small.");
  return {
    kind: "stop",
    tokenIn: input.tokenIn,
    tokenOut: counterToken(input.tokenIn),
    amountInRaw,
    quotedOutRaw,
    minOutRaw: minOut(quotedOutRaw, input.slippageBps),
    slippageBps: input.slippageBps,
    triggerPrice: input.triggerPrice.replaceAll(",", ""),
    priceImpactBps: null,
    planBlock: pool.blockNumber,
    hours: input.hours,
  };
}

/**
 * Whether a stop has fired, exactly: selling LINK fires once LINK costs at most the trigger (the
 * pool ratio token1/token0 at or above it); buying LINK fires once it costs at least the trigger.
 */
export function isTriggered(tokenIn: SellToken, pool: Pick<PoolState, "sqrtPriceX96">, trigger: Ratio): boolean {
  const spot = pool.sqrtPriceX96 * pool.sqrtPriceX96 * trigger.den;
  const target = trigger.num * Q192;
  return tokenIn === "LINK" ? spot >= target : spot <= target;
}

/** Binds an approval to the exact plan and user. Any change to a field changes the hash. */
export function swapPlanHash(plan: SwapPlan, userId: bigint): string {
  const canonical = [
    "swap",
    userId,
    plan.kind,
    plan.tokenIn,
    plan.amountInRaw,
    plan.quotedOutRaw,
    plan.minOutRaw,
    plan.slippageBps,
    plan.triggerPrice ?? "",
    plan.planBlock,
    plan.hours,
  ].join("|");
  return createHash("sha256").update(canonical).digest("hex");
}
