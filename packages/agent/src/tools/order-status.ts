import { z } from "zod";

import { formatBps, untilAborted } from "@perch/common";
import { defineTool } from "@perch/core";
import {
  counterToken,
  fillOf,
  fillRule,
  formatToken,
  isInRange,
  type Order,
  rangePrices,
  strategyFor,
  tokenAmount,
  usdcPerLink,
} from "@perch/services/orders";

import type { ToolContext } from "../context.ts";
import { requirePool } from "./guards.ts";

function summary(order: Order) {
  const [low, high] = rangePrices(order);
  if (order.strategy === "liquidity") {
    return {
      id: order.id,
      kind: "LP position",
      status: order.status,
      deposit: `${tokenAmount(order.sellToken, order.amountInRaw)} + up to ${tokenAmount(counterToken(order.sellToken), order.pairedAmountRaw ?? 0n)}`,
      range_usdc_per_link: { low, high },
    };
  }
  return {
    kind: "limit order",
    id: order.id,
    status: order.status,
    sell: tokenAmount(order.sellToken, order.amountInRaw),
    target_price_usdc_per_link: order.targetPrice,
    range_usdc_per_link: { low, high },
    fill_rule: fillRule(order),
    expected_when_filled: `${tokenAmount(counterToken(order.sellToken), order.expectedOutRaw)} plus fees`,
  };
}

export const getOrderStatusTool = defineTool({
  name: "get_order_status",
  description:
    "The user's current or most recent order or LP position: status, range, and, if it is open, progress from the " +
    "position on chain (fill for a limit order; in range, holdings and fees earned so far for an LP position).",
  input: z.object({}).strict(),
  async run(_args, ctx: ToolContext, signal) {
    const order = await untilAborted(signal, () => ctx.services.currentOrder(ctx.userId));
    if (!order) return { order: null };
    const base = summary(order);
    if (order.status === "closed") {
      return {
        ...base,
        closed_because: order.closeReason,
        received: `${formatToken("USDC", order.received0Raw ?? 0n)} USDC + ${formatToken("LINK", order.received1Raw ?? 0n)} LINK`,
        fees: `${formatToken("USDC", order.fees0Raw ?? 0n)} USDC + ${formatToken("LINK", order.fees1Raw ?? 0n)} LINK`,
      };
    }
    if (order.status !== "open" || order.tokenId === null) return base;

    const tokenId = order.tokenId;
    const pool = await requirePool(ctx, signal, "The pool is unavailable, so current fill progress is unavailable.");
    const liquidity = await untilAborted(signal, () => ctx.services.positionLiquidity(tokenId, pool.blockNumber));
    if (order.strategy === "liquidity") {
      const held = strategyFor(order).fill(order, pool, liquidity);
      const fees = await untilAborted(signal, () => ctx.services.positionFees(tokenId));
      return {
        ...base,
        position: tokenId,
        price_now_usdc_per_link: usdcPerLink(pool.sqrtPriceX96),
        block: pool.blockNumber,
        in_range: isInRange(order, pool),
        holds_now: `${tokenAmount(order.sellToken, held.sellLeft)} + ${tokenAmount(counterToken(order.sellToken), held.bought)}`,
        fees_earned_so_far: `${formatToken("USDC", fees.usdcRaw)} USDC + ${formatToken("LINK", fees.linkRaw)} LINK`,
        expires_at: order.orderExpiresAt.toISOString(),
      };
    }
    const fill = fillOf(order, pool, liquidity);
    return {
      ...base,
      position: tokenId,
      price_now_usdc_per_link: usdcPerLink(pool.sqrtPriceX96),
      block: pool.blockNumber,
      holds_now: `${tokenAmount(order.sellToken, fill.sellLeft)} + ${tokenAmount(counterToken(order.sellToken), fill.bought)}`,
      filled_percent: formatBps(fill.fillBps),
      expires_at: order.orderExpiresAt.toISOString(),
    };
  },
});
