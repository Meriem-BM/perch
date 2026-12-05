import { z } from "zod";

import { PlanError, untilAborted } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";
import { tokenAmount, usdcPerLink } from "@perch/services/orders";
import {
  DEFAULT_STOP_HOURS,
  DEFAULT_STOP_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
  MAX_STOP_HOURS,
  planStopLoss,
} from "@perch/services/swaps";

import type { ToolContext } from "../context.ts";
import { requirePool, requireUserNumber, requireWallet, slippageBps } from "./guards.ts";

export const planStopLossTool = defineTool({
  name: "plan_stop_loss",
  description:
    "Plan a stop-loss: once approved, Perch swaps automatically when the price reaches the trigger, without asking again. " +
    "sell_token LINK = sell LINK if its price FALLS to trigger_price; sell_token USDC = buy LINK if its price RISES to trigger_price. " +
    "The minimum received is fixed from the trigger price minus slippage. Pass only values the user stated, exactly as written.",
  input: z
    .object({
      sell_token: z.enum(["LINK", "USDC"]),
      amount: z.string().describe("Amount of sell_token, as the user wrote it"),
      trigger_price: z.string().describe("Trigger in USDC per LINK, as the user wrote it, e.g. '14'"),
      slippage_percent: z
        .string()
        .optional()
        .describe(
          `Only if the user said so, e.g. '2'. Default ${DEFAULT_STOP_SLIPPAGE_BPS / 100}, at most ${MAX_SLIPPAGE_BPS / 100}.`,
        ),
      hours: z
        .number()
        .int()
        .min(1)
        .max(MAX_STOP_HOURS)
        .optional()
        .describe(`How long it stays armed, only if the user said so. Default ${DEFAULT_STOP_HOURS}.`),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    requireUserNumber(ctx, args.amount, "amount");
    requireUserNumber(ctx, args.trigger_price, "trigger price");
    if (args.hours !== undefined) requireUserNumber(ctx, String(args.hours), "duration");
    const slippage = slippageBps(ctx, args.slippage_percent, DEFAULT_STOP_SLIPPAGE_BPS);
    await requireWallet(ctx, signal);
    if (await untilAborted(signal, () => ctx.services.activeStop(ctx.userId))) {
      throw new ToolUserError("The user already has a stop-loss armed. Only one at a time: they can revoke it first.");
    }
    const pool = await requirePool(ctx, signal, "The test pool has not been created yet.");
    let plan;
    try {
      plan = planStopLoss(
        {
          tokenIn: args.sell_token,
          amount: args.amount,
          triggerPrice: args.trigger_price,
          slippageBps: slippage,
          hours: args.hours ?? DEFAULT_STOP_HOURS,
        },
        pool,
      );
    } catch (error) {
      if (error instanceof PlanError) throw new ToolUserError(error.message);
      throw error;
    }
    signal.throwIfAborted();
    const swap = await ctx.services.saveSwapProposal(ctx.userId, plan);
    ctx.card.offer({ kind: "swap", swap });
    return {
      swap_id: swap.id,
      sell: tokenAmount(plan.tokenIn, plan.amountInRaw),
      trigger_usdc_per_link: plan.triggerPrice,
      at_least: tokenAmount(plan.tokenOut, plan.minOutRaw),
      slippage_percent: plan.slippageBps / 100,
      armed_hours: plan.hours,
      price_now_usdc_per_link: usdcPerLink(pool.sqrtPriceX96),
      block: plan.planBlock,
      next_step: "Call request_swap_approval with this swap_id to show the user the stop-loss card.",
    };
  },
});
