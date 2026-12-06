import { z } from "zod";

import { formatBps, PlanError, untilAborted } from "@perch/common";
import { defineTool, ToolUserError } from "@perch/core";
import { formatToken, MAX_AMOUNT, parseAmount, tokenAmount } from "@perch/services/orders";
import { largestWithinImpact, priceImpactBps } from "@perch/services/swaps";

import type { ToolContext } from "../context.ts";
import { requirePool, requireUserNumber, requireWallet } from "./guards.ts";

const DEFAULT_MAX_IMPACT = "1";

export const sizeTradeTool = defineTool({
  name: "size_trade",
  description:
    "How much the user can swap now before moving this thin pool's price too much: the largest amount of " +
    "sell_token whose price impact stays at or under max_impact_percent (default 1), from Uniswap's quoter, " +
    "with what it would get and the impact of selling the whole balance. Read-only: it plans nothing. " +
    "Use it for 'how much should I sell/buy' and before suggesting a large swap.",
  input: z
    .object({
      sell_token: z.enum(["LINK", "USDC"]),
      max_impact_percent: z.string().optional().describe("Only if the user named one, e.g. '0.5'"),
    })
    .strict(),
  async run(args, ctx: ToolContext, signal) {
    if (args.max_impact_percent !== undefined) requireUserNumber(ctx, args.max_impact_percent, "impact limit");
    const percent = args.max_impact_percent ?? DEFAULT_MAX_IMPACT;
    const match = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(percent.trim());
    if (!match) throw new ToolUserError(`"${percent}" is not an impact limit I can use, e.g. 0.5 or 1.`);
    const maxBps = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
    if (maxBps <= 0) throw new ToolUserError("The impact limit must be above 0.");

    const address = await requireWallet(ctx, signal);
    const pool = await requirePool(ctx, signal, "The test pool has not been created yet.");
    const balances = await untilAborted(signal, () => ctx.services.balances(address));
    const balance = args.sell_token === "LINK" ? balances.link : balances.usdc;
    let cap: bigint;
    try {
      cap = parseAmount(args.sell_token, MAX_AMOUNT[args.sell_token]);
    } catch (error) {
      if (error instanceof PlanError) throw new ToolUserError(error.message);
      throw error;
    }
    const searchUpTo = balance > 0n && balance < cap ? balance : cap;

    const quotes = new Map<bigint, bigint | null>();
    const quoteOut = async (amount: bigint) => {
      if (!quotes.has(amount)) {
        const out = await untilAborted(signal, () =>
          ctx.services.quote(args.sell_token, amount, pool.blockNumber),
        ).then(
          (quote) => quote.amountOut,
          (error: unknown) => {
            if (signal.aborted) throw error;
            return null;
          },
        );
        quotes.set(amount, out);
      }
      return quotes.get(amount) ?? null;
    };
    const impactOf = async (amount: bigint) => {
      const out = await quoteOut(amount);
      return out === null ? null : priceImpactBps(args.sell_token, amount, out, pool);
    };

    const largest = await largestWithinImpact(impactOf, searchUpTo, maxBps);
    const buyToken = args.sell_token === "LINK" ? "USDC" : "LINK";
    const largestOut = largest > 0n ? await quoteOut(largest) : null;
    const wholeImpact = balance > 0n ? await impactOf(balance) : null;
    return {
      sell_token: args.sell_token,
      max_impact_percent: formatBps(maxBps),
      largest_amount_within: tokenAmount(args.sell_token, largest),
      would_get: largestOut === null ? null : tokenAmount(buyToken, largestOut),
      impact_at_that_amount_percent: largest > 0n ? formatBps((await impactOf(largest)) ?? 0) : null,
      searched_up_to: `${formatToken(args.sell_token, searchUpTo)} ${args.sell_token} (${balance > 0n && balance < cap ? "the balance" : "the test limit"})`,
      balance: tokenAmount(args.sell_token, balance),
      whole_balance_impact_percent:
        balance === 0n ? null : wholeImpact === null ? "the pool can't fill it" : formatBps(wholeImpact),
      note:
        "Impact includes the 0.05% pool fee. Above this size, split the swap over time or use a limit order, " +
        "which fills as the price moves instead of pushing it.",
    };
  },
});
