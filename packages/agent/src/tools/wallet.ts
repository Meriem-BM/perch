import { formatEther } from "viem";
import { z } from "zod";

import { untilAborted } from "@perch/common";
import { defineTool } from "@perch/core";
import { formatToken } from "@perch/services/orders";

import type { ToolContext } from "../context.ts";
import { requireWallet } from "./guards.ts";

export const getWalletTool = defineTool({
  name: "get_wallet",
  description: "The user's Perch wallet address and balances (Sepolia ETH, LINK, USDC), read at one block.",
  input: z.object({}).strict(),
  async run(_args, ctx: ToolContext, signal) {
    const address = await requireWallet(ctx, signal);
    const balances = await untilAborted(signal, () => ctx.services.balances(address));
    return {
      address,
      block: balances.blockNumber,
      eth: formatEther(balances.eth),
      link: formatToken("LINK", balances.link),
      usdc: formatToken("USDC", balances.usdc),
    };
  },
});
