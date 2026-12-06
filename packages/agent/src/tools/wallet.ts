import { formatEther } from "viem";
import { z } from "zod";

import { untilAborted } from "@perch/common";
import { defineTool } from "@perch/core";
import { formatToken } from "@perch/services/orders";
import { linkValueAtPool, linkValueAtReference } from "@perch/services/reference-price";

import type { ToolContext } from "../context.ts";
import { requireWallet } from "./guards.ts";
import { readReference } from "./market.ts";

export const getWalletTool = defineTool({
  name: "get_wallet",
  description:
    "The user's Perch wallet address and balances (Sepolia ETH, LINK, USDC), read at one block, and what their " +
    "LINK is worth at the pool's price and at Chainlink's LINK/USD price.",
  input: z.object({}).strict(),
  async run(_args, ctx: ToolContext, signal) {
    const address = await requireWallet(ctx, signal);
    const [balances, pool, reference] = await Promise.all([
      untilAborted(signal, () => ctx.services.balances(address)),
      untilAborted(signal, () => ctx.services.pool()),
      readReference(ctx, signal),
    ]);
    return {
      address,
      block: balances.blockNumber,
      eth: formatEther(balances.eth),
      link: formatToken("LINK", balances.link),
      usdc: formatToken("USDC", balances.usdc),
      link_worth: {
        usdc_at_pool_price: pool
          ? formatToken("USDC", linkValueAtPool(balances.link, pool.sqrtPriceX96), 2)
          : "unavailable",
        usd_at_chainlink: reference
          ? formatToken("USDC", linkValueAtReference(balances.link, reference), 2)
          : "unavailable",
        note: "At the pool price before price impact; a real swap gets a little less (plan_swap quotes it).",
      },
    };
  },
});
