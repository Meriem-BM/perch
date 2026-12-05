import { z } from "zod";

import { formatUtcMinute, untilAborted } from "@perch/common";
import { defineTool } from "@perch/core";
import { counterToken, formatToken, type Order } from "@perch/services/orders";

import type { ToolContext } from "../context.ts";

const MAX_ITEMS = 10;

/** What went into an order: the sold token, or both deposits of an LP position. */
function putIn(order: Order): string {
  const named = `${formatToken(order.sellToken, order.amountInRaw)} ${order.sellToken}`;
  if (order.pairedAmountRaw === null) return named;
  const paired = counterToken(order.sellToken);
  return `${named} + up to ${formatToken(paired, order.pairedAmountRaw)} ${paired}`;
}

export const getHistoryTool = defineTool({
  name: "get_history",
  description:
    "The user's past limit orders, LP positions and swaps: what was put in, what came back, fees earned, the average price, and " +
    "for each settled limit order how it did against the price when it was planned (positive is better). Fee totals " +
    "cover the orders listed. Use it for questions about past results, fees or P&L.",
  input: z
    .object({
      limit: z.number().int().min(1).max(MAX_ITEMS).optional().describe("How many of each, newest first. Default 5."),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    const history = await untilAborted(signal, () => ctx.services.history(ctx.userId, args.limit ?? 5));
    return {
      settled_orders: history.orders.map(({ order, averagePrice, planPrice, vsPlan }) => ({
        id: String(order.id),
        kind: order.strategy === "liquidity" ? "LP position" : "limit order",
        status: order.status,
        put_in: putIn(order),
        target_usdc_per_link: order.targetPrice,
        returned_usdc: formatToken("USDC", order.received0Raw ?? 0n),
        returned_link: formatToken("LINK", order.received1Raw ?? 0n),
        fees_usdc: formatToken("USDC", order.fees0Raw ?? 0n),
        fees_link: formatToken("LINK", order.fees1Raw ?? 0n),
        average_price: averagePrice,
        price_when_planned: planPrice,
        vs_planned_price_percent: vsPlan,
        closed: order.closedAt ? formatUtcMinute(order.closedAt) : null,
      })),
      other_orders: history.unsettled.map((order) => ({
        id: String(order.id),
        kind: order.strategy === "liquidity" ? "LP position" : "limit order",
        status: order.status,
        put_in: putIn(order),
        target_usdc_per_link: order.targetPrice,
      })),
      swaps: history.swaps.map(({ swap, averagePrice }) => ({
        id: String(swap.id),
        kind: swap.kind === "stop" ? "stop-loss" : "market",
        status: swap.status,
        sold: `${formatToken(swap.tokenIn, swap.amountInRaw)} ${swap.tokenIn}`,
        received:
          swap.amountOutRaw === null
            ? null
            : `${formatToken(swap.tokenOut, swap.amountOutRaw)} ${counterToken(swap.tokenIn)}`,
        average_price: averagePrice,
        trigger_usdc_per_link: swap.triggerPrice,
      })),
      fees_earned_total: {
        usdc: formatToken("USDC", history.feesUsdcRaw),
        link: formatToken("LINK", history.feesLinkRaw),
      },
    };
  },
});
