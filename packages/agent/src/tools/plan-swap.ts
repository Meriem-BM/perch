import { z } from "zod";

import { PlanError, untilAborted } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";
import { parseAmount, tokenAmount, usdcPerLink } from "@perch/services/orders";
import { referenceNote } from "@perch/services/reference-price";
import { MAX_SLIPPAGE_BPS, planMarketSwap } from "@perch/services/swaps";

import type { ToolContext } from "../context.ts";
import { requirePool, requireUserNumber, requireWallet, slippageBps } from "./guards.ts";
import { readReference, referenceFacts } from "./market.ts";

export const planSwapTool = defineTool({
  name: "plan_swap",
  description:
    "Quote and store a swap that runs now at the market price (Uniswap's quoter). Pass only values the user stated, exactly as written. " +
    "sell_token LINK = sell LINK for USDC; sell_token USDC = buy LINK with USDC. Returns the quote or a refusal to explain.",
  input: z
    .object({
      sell_token: z.enum(["LINK", "USDC"]),
      amount: z.string().describe("Amount of sell_token, as the user wrote it, e.g. '5'"),
      slippage_percent: z
        .string()
        .optional()
        .describe(`Only if the user said so, e.g. '0.5'. Default 1, at most ${MAX_SLIPPAGE_BPS / 100}.`),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    requireUserNumber(ctx, args.amount, "amount");
    const slippage = slippageBps(ctx, args.slippage_percent);
    await requireWallet(ctx, signal);
    const pool = await requirePool(ctx, signal, "The test pool has not been created yet.");
    let amountInRaw: bigint;
    try {
      amountInRaw = parseAmount(args.sell_token, args.amount);
    } catch (error) {
      if (error instanceof PlanError) throw new ToolUserError(error.message);
      throw error;
    }
    const quote = await untilAborted(signal, () =>
      ctx.services.quote(args.sell_token, amountInRaw, pool.blockNumber),
    ).catch((error: unknown) => {
      if (signal.aborted) throw error;
      throw new ToolUserError(
        "The pool can't fill that swap right now (no liquidity on the way). Try a smaller amount.",
      );
    });
    let plan;
    try {
      plan = planMarketSwap({ tokenIn: args.sell_token, amount: args.amount, slippageBps: slippage }, pool, quote);
    } catch (error) {
      if (error instanceof PlanError) throw new ToolUserError(error.message);
      throw error;
    }
    const reference = await readReference(ctx, signal);
    const swap = await ctx.services.saveSwapProposal(ctx.userId, plan);
    ctx.card.offer({ kind: "swap", swap });
    if (reference) {
      ctx.card.advise(referenceNote(args.sell_token === "LINK" ? "sell" : "buy", "now", pool.sqrtPriceX96, reference));
    }
    return {
      swap_id: swap.id,
      sell: tokenAmount(plan.tokenIn, plan.amountInRaw),
      quote: tokenAmount(plan.tokenOut, plan.quotedOutRaw),
      at_least: tokenAmount(plan.tokenOut, plan.minOutRaw),
      slippage_percent: plan.slippageBps / 100,
      price_impact_percent: (plan.priceImpactBps ?? 0) / 100,
      price_now_usdc_per_link: usdcPerLink(pool.sqrtPriceX96),
      reference: referenceFacts(reference, pool.sqrtPriceX96, "pool_vs_reference_percent"),
      block: plan.planBlock,
      next_step: "Call request_swap_approval with this swap_id to show the user the swap card.",
    };
  },
});
