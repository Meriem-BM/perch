import { z } from "zod";

import { DEFAULT_ORDER_HOURS, MAX_ORDER_HOURS, MIN_ORDER_HOURS, PlanError, untilAborted } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";
import { type Plan, planLiquidity, rangePrices, tokenAmount, usdcPerLink } from "@perch/services/orders";

import type { ToolContext } from "../context.ts";
import { requirePool, requireUserNumber, requireWallet } from "./guards.ts";

export const planLiquidityTool = defineTool({
  name: "plan_liquidity",
  description:
    "Compute and store a plan to provide liquidity (an LP position): both tokens across a price range that " +
    "includes the current price, earning the 0.05% pool fee on trades inside it. The user gives one token's " +
    "amount and the range; code computes the other token's amount. Pass only values the user stated, exactly as " +
    "written. Prices are USDC per LINK. Returns the plan or a refusal to explain.",
  input: z
    .object({
      token: z.enum(["LINK", "USDC"]).describe("The token whose amount the user gave"),
      amount: z.string().describe("Amount of token, as the user wrote it, e.g. '1'"),
      low_price: z.string().describe("Bottom of the range in USDC per LINK, as the user wrote it"),
      high_price: z.string().describe("Top of the range in USDC per LINK, as the user wrote it"),
      hours: z
        .number()
        .int()
        .min(MIN_ORDER_HOURS)
        .max(MAX_ORDER_HOURS)
        .optional()
        .describe(`How long to keep it before asking, only if the user said so. Default ${DEFAULT_ORDER_HOURS}.`),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    requireUserNumber(ctx, args.amount, "amount");
    requireUserNumber(ctx, args.low_price, "low price");
    requireUserNumber(ctx, args.high_price, "high price");
    if (args.hours !== undefined) requireUserNumber(ctx, String(args.hours), "duration");
    await requireWallet(ctx, signal);
    if (await untilAborted(signal, () => ctx.services.hasActiveOrder(ctx.userId))) {
      throw new ToolUserError("The user already has an active order or LP position. Only one at a time.");
    }
    const pool = await requirePool(ctx, signal, "The test pool has not been created yet.");

    let plan: Plan;
    try {
      plan = planLiquidity(
        {
          token: args.token,
          amount: args.amount,
          lowPrice: args.low_price,
          highPrice: args.high_price,
          hours: args.hours ?? DEFAULT_ORDER_HOURS,
        },
        pool,
      );
    } catch (error) {
      if (error instanceof PlanError) throw new ToolUserError(error.message);
      throw error;
    }
    signal.throwIfAborted();
    const order = await ctx.services.saveProposal(ctx.userId, plan);
    ctx.card.offer({ kind: "plan", order });
    const [low, high] = rangePrices(plan);
    return {
      plan_id: order.id,
      deposit: `${tokenAmount(plan.sellToken, plan.amountInRaw)} + up to ${tokenAmount(plan.buyToken, plan.pairedAmountRaw ?? 0n)}`,
      range_usdc_per_link: { low, high },
      range_note: "Widened outward to the pool's tick spacing, so the edges can differ slightly from the request.",
      stays_open_hours: plan.hours,
      price_now_usdc_per_link: usdcPerLink(pool.sqrtPriceX96),
      block: plan.planBlock,
      next_step: "Call request_approval with this plan_id to show the user the card with Approve / Cancel buttons.",
    };
  },
});
