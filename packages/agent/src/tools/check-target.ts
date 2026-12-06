import { z } from "zod";

import { formatSignedBps } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";
import { DEFAULT_MARKET_HOURS, marketSummary, priceChangeBps, targetHistory } from "@perch/services/insights";
import { usdcPerLink, usdcPerLinkToRatio } from "@perch/services/orders";
import { sqrtPriceX96OfRatio } from "@perch/uniswap";

import type { ToolContext } from "../context.ts";
import { readReference, readWindow, REFERENCE_NOTE, referenceFacts } from "./market.ts";

const PRICE = /^\d{1,6}(\.\d{1,6})?$/;

export const checkTargetTool = defineTool({
  name: "check_target",
  description:
    "Facts for judging a target price in USDC per LINK, before an order or when the user asks if a price is realistic: " +
    "how far it is from the price now, whether the pool reached it in the last 24 hours and how many times it " +
    "crossed it, the 24h low and high, and how the target compares with LINK's price outside the pool " +
    "(Chainlink LINK/USD). Read-only: it plans nothing.",
  input: z
    .object({
      target_price: z.string().describe("Target in USDC per LINK, e.g. '16'"),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    const target = args.target_price.replaceAll(",", "").trim();
    if (!PRICE.test(target) || Number(target) <= 0) {
      throw new ToolUserError(`"${args.target_price}" is not a price I can check, e.g. 16 or 15.5.`);
    }
    const targetSqrt = sqrtPriceX96OfRatio(usdcPerLinkToRatio(target));
    const { pool, swaps, opening } = await readWindow(ctx, signal, DEFAULT_MARKET_HOURS);
    const summary = marketSummary(pool, swaps, opening);
    const history = targetHistory(pool, swaps, opening, targetSqrt);
    const distance = priceChangeBps(pool.sqrtPriceX96, targetSqrt);
    return {
      target_usdc_per_link: target,
      price_now_usdc_per_link: usdcPerLink(pool.sqrtPriceX96),
      distance_percent: formatSignedBps(distance),
      needs: distance > 0 ? "a rise" : distance < 0 ? "a fall" : "nothing: it is the price now",
      window_hours: DEFAULT_MARKET_HOURS,
      low: summary.low,
      high: summary.high,
      trades: summary.swaps,
      reached_in_window: history.reached,
      times_crossed: history.crossings,
      reference: referenceFacts(await readReference(ctx, signal), targetSqrt, "target_vs_reference_percent"),
      note: `${REFERENCE_NOTE} Past moves in a thin test pool don't predict the next ones: never turn these into odds.`,
    };
  },
});
