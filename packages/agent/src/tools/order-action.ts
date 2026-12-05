import { z } from "zod";

import { untilAborted } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";

import type { ToolContext } from "../context.ts";

export const requestOrderActionTool = defineTool({
  name: "request_order_action",
  endsRun: true,
  description:
    "When the user asks to close or cancel their open order, show a confirmation card with a Close button. " +
    "Closing removes the position and returns everything (converted or not) to the user's wallet. Nothing happens until they tap it.",
  input: z.object({ action: z.literal("close") }).strict(),
  async run(_args, ctx: ToolContext, signal) {
    const order = await untilAborted(signal, () => ctx.services.currentOrder(ctx.userId));
    if (order?.status !== "open") {
      throw new ToolUserError(order ? `The current order is ${order.status}, not open.` : "The user has no order.");
    }
    await ctx.card.send({ kind: "close", order }, signal);
    return { sent: true, order_id: order.id };
  },
});
