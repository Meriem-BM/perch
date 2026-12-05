import { z } from "zod";

import { untilAborted } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";

import type { ToolContext } from "../context.ts";

export const requestSwapApprovalTool = defineTool({
  name: "request_swap_approval",
  endsRun: true,
  description:
    "Show the user the swap or stop-loss card with Approve and Cancel buttons. Nothing is swapped or armed until the user taps Approve.",
  input: z
    .object({
      swap_id: z
        .union([z.string().regex(/^[1-9]\d{0,17}$/), z.number().int().positive()])
        .describe("Copy the swap_id returned by plan_swap or plan_stop_loss."),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    const swap = await untilAborted(signal, () => ctx.services.getSwap(BigInt(args.swap_id)));
    if (swap?.userId !== ctx.userId) throw new ToolUserError("No such swap for this user.");
    if (swap.status !== "proposed" || swap.approvalExpiresAt <= new Date()) {
      throw new ToolUserError("That swap is no longer open for approval. Make a new one.");
    }
    await ctx.card.send({ kind: "swap", swap }, signal);
    return { sent: true, swap_id: swap.id };
  },
});
