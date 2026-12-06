import { z } from "zod";

import { formatUtcTime, untilAborted } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";

import type { ToolContext } from "../context.ts";
import { requireUserNumber, requireWallet } from "./guards.ts";

const PRICE = /^\d{1,6}(\.\d{1,6})?$/;
const ID = z.union([z.string().regex(/^[1-9]\d{0,17}$/), z.number().int().positive()]);

export const setPriceAlertTool = defineTool({
  name: "set_price_alert",
  description:
    "Set a price alert: Perch messages the user when LINK reaches this price (USDC per LINK), rising or falling. " +
    "It trades nothing and needs no card or approval. Pass the price exactly as the user wrote it.",
  input: z.object({ price: z.string().describe("USDC per LINK, as the user wrote it, e.g. '17'") }).strict(),
  async run(args, ctx: ToolContext, signal) {
    requireUserNumber(ctx, args.price, "price");
    const price = args.price.replaceAll(",", "").trim();
    if (!PRICE.test(price) || Number(price) <= 0)
      throw new ToolUserError(`"${args.price}" is not a price I can watch.`);
    await requireWallet(ctx, signal);
    const result = await untilAborted(signal, () => ctx.services.createAlert(ctx.userId, price));
    if (!result.ok) throw new ToolUserError(result.reason);
    return {
      alert_id: result.alert.id,
      price_usdc_per_link: result.alert.price,
      fires_when_link: result.alert.direction === "above" ? "rises to it" : "falls to it",
      lapses: formatUtcTime(result.alert.expiresAt),
      note: "Perch sends a message when it fires, then suggests what the user could do. Nothing trades by itself.",
    };
  },
});

export const listPriceAlertsTool = defineTool({
  name: "list_price_alerts",
  description: "The user's active price alerts.",
  input: z.object({}).strict(),
  async run(_args, ctx: ToolContext, signal) {
    const alerts = await untilAborted(signal, () => ctx.services.activeAlerts(ctx.userId));
    return {
      alerts: alerts.map((alert) => ({
        alert_id: alert.id,
        price_usdc_per_link: alert.price,
        fires_when_link: alert.direction === "above" ? "rises to it" : "falls to it",
        lapses: formatUtcTime(alert.expiresAt),
      })),
    };
  },
});

export const cancelPriceAlertTool = defineTool({
  name: "cancel_price_alert",
  description: "Cancel one of the user's active price alerts (see list_price_alerts for the alert_id).",
  input: z.object({ alert_id: ID }).strict(),
  async run(args, ctx: ToolContext, signal) {
    const cancelled = await untilAborted(signal, () => ctx.services.cancelAlert(ctx.userId, BigInt(args.alert_id)));
    if (!cancelled) throw new ToolUserError("No such active alert for this user.");
    return { cancelled: true, alert_id: args.alert_id };
  },
});
