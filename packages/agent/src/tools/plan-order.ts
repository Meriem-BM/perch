import { z } from "zod";

import { DEFAULT_ORDER_HOURS, MAX_ORDER_HOURS, MIN_ORDER_HOURS, PlanError, untilAborted } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";
import {
  fillRule,
  type Plan,
  planOrder,
  rangePrices,
  tokenAmount,
  usdcPerLink,
  usdcPerLinkToRatio,
} from "@perch/services/orders";
import { referenceNote } from "@perch/services/reference-price";
import { sqrtPriceX96OfRatio } from "@perch/uniswap";

import type { ToolContext } from "../context.ts";
import { requirePool, requireUserNumber, requireWallet } from "./guards.ts";
import { readReference, referenceFacts } from "./market.ts";

export const planRangeOrderTool = defineTool({
  name: "plan_range_order",
  description:
    "Compute and store a limit-order plan. Pass only values the user stated, exactly as written. " +
    "target_price is always in USDC per LINK. sell_token LINK = sell LINK when it rises to the target; " +
    "sell_token USDC = buy LINK with USDC when it falls to the target. Returns the computed plan or a refusal to explain.",
  input: z
    .object({
      sell_token: z.enum(["LINK", "USDC"]),
      amount: z.string().describe("Amount of sell_token, as the user wrote it, e.g. '0.25'"),
      target_price: z.string().describe("Target price in USDC per LINK, as the user wrote it, e.g. '16'"),
      hours: z
        .number()
        .int()
        .min(MIN_ORDER_HOURS)
        .max(MAX_ORDER_HOURS)
        .optional()
        .describe(`How long to keep it open, only if the user said so. Default ${DEFAULT_ORDER_HOURS}.`),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    requireUserNumber(ctx, args.amount, "amount");
    requireUserNumber(ctx, args.target_price, "target price");
    if (args.hours !== undefined) requireUserNumber(ctx, String(args.hours), "duration");
    await requireWallet(ctx, signal);
    if (await untilAborted(signal, () => ctx.services.hasActiveOrder(ctx.userId))) {
      throw new ToolUserError("The user already has an active order. Only one at a time.");
    }
    const pool = await requirePool(ctx, signal, "The test pool has not been created yet.");

    let plan: Plan;
    try {
      plan = planOrder(
        {
          sellToken: args.sell_token,
          amount: args.amount,
          targetPrice: args.target_price,
          hours: args.hours ?? DEFAULT_ORDER_HOURS,
        },
        pool,
      );
    } catch (error) {
      if (error instanceof PlanError) throw new ToolUserError(error.message);
      throw error;
    }
    const reference = await readReference(ctx, signal);
    const targetSqrt = sqrtPriceX96OfRatio(usdcPerLinkToRatio(args.target_price));
    const order = await ctx.services.saveProposal(ctx.userId, plan);
    ctx.card.offer({ kind: "plan", order });
    if (reference) {
      ctx.card.advise(referenceNote(plan.sellToken === "LINK" ? "sell" : "buy", "target", targetSqrt, reference));
    }
    const [low, high] = rangePrices(plan);
    return {
      plan_id: order.id,
      sell: tokenAmount(plan.sellToken, plan.amountInRaw),
      target_price_usdc_per_link: plan.targetPrice,
      range_usdc_per_link: { low, high },
      fill_rule: fillRule(order),
      expected_when_filled: `${tokenAmount(plan.buyToken, plan.expectedOutRaw)} plus fees`,
      stays_open_hours: plan.hours,
      price_now_usdc_per_link: usdcPerLink(pool.sqrtPriceX96),
      reference: referenceFacts(reference, targetSqrt, "target_vs_reference_percent"),
      block: plan.planBlock,
      next_step:
        "Call request_approval with this plan_id to show the user the plan card with Approve / Cancel buttons.",
    };
  },
});
