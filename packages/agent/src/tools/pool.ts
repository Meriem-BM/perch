import { z } from "zod";

import { defineTool } from "@perch/core";
import { usdcPerLink } from "@perch/services/orders";

import type { ToolContext } from "../context.ts";
import { requirePool } from "./guards.ts";

export const getPoolTool = defineTool({
  name: "get_pool",
  description:
    "The Perch test pool (USDC/LINK, 0.05% fee, Sepolia): current price in USDC per LINK and the block it was read at.",
  input: z.object({}).strict(),
  async run(_args, ctx: ToolContext, signal) {
    const pool = await requirePool(
      ctx,
      signal,
      "The test pool has not been created yet. Orders are not possible until it exists.",
    );
    return {
      pair: "USDC/LINK",
      fee_percent: "0.05",
      price_usdc_per_link: usdcPerLink(pool.sqrtPriceX96),
      block: pool.blockNumber,
      pool: pool.address,
    };
  },
});
