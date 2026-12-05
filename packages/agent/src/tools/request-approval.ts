import { z } from "zod";

import { untilAborted } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";

import type { ToolContext } from "../context.ts";

export const requestApprovalTool = defineTool({
  name: "request_approval",
  endsRun: true,
  description:
    "Show the user the plan card with Approve and Cancel buttons. Nothing is placed until the user taps Approve.",
  input: z
    .object({
      plan_id: z
        .union([z.string().regex(/^[1-9]\d{0,17}$/), z.number().int().positive()])
        .describe("Copy the plan_id returned by plan_range_order."),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    const order = await untilAborted(signal, () => ctx.services.getOrder(BigInt(args.plan_id)));
    if (order?.userId !== ctx.userId) throw new ToolUserError("No such plan for this user.");
    if (order.status !== "proposed" || order.approvalExpiresAt <= new Date()) {
      throw new ToolUserError("That plan is no longer open for approval. Make a new plan.");
    }
    await ctx.card.send({ kind: "plan", order }, signal);
    return { sent: true, plan_id: order.id };
  },
});
