import type { Tool } from "@perch/core";

import type { ToolContext } from "../context.ts";
import { cancelPriceAlertTool, listPriceAlertsTool, setPriceAlertTool } from "./alerts.ts";
import { checkTargetTool } from "./check-target.ts";
import { getHistoryTool } from "./history.ts";
import { getMarketTool } from "./market.ts";
import { requestOrderActionTool } from "./order-action.ts";
import { getOrderStatusTool } from "./order-status.ts";
import { planLiquidityTool } from "./plan-liquidity.ts";
import { planRangeOrderTool } from "./plan-order.ts";
import { planStopLossTool } from "./plan-stop-loss.ts";
import { planSwapTool } from "./plan-swap.ts";
import { getPoolTool } from "./pool.ts";
import { requestApprovalTool } from "./request-approval.ts";
import { requestSwapApprovalTool } from "./request-swap-approval.ts";
import { sizeTradeTool } from "./size-trade.ts";
import { getWalletTool } from "./wallet.ts";

/** Every tool the Perch agent can call. Reads first, then the order flow, then swaps and stop-losses. */
export const perchTools: readonly Tool<ToolContext>[] = [
  getWalletTool,
  getPoolTool,
  getMarketTool,
  checkTargetTool,
  sizeTradeTool,
  getHistoryTool,
  planRangeOrderTool,
  planLiquidityTool,
  requestApprovalTool,
  getOrderStatusTool,
  requestOrderActionTool,
  planSwapTool,
  planStopLossTool,
  requestSwapApprovalTool,
  setPriceAlertTool,
  listPriceAlertsTool,
  cancelPriceAlertTool,
];
