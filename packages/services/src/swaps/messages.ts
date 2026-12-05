// User-facing swap texts, rendered by code from stored plans and chain reads. The model never
// writes these.

import { md } from "@perch/channels";
import { formatBps, formatUtcTime } from "@perch/common";

import { averagePrice, ICON, networkFeeText, priceText, tokenAmount, txLink, usdcPerLink } from "../orders/index.ts";
import { APPROVAL_WINDOW_MINUTES } from "../plans/index.ts";
import { SWAP_GAS } from "./constants.ts";
import type { Swap, SwapResult } from "./types.ts";

type PoolNow = { sqrtPriceX96: bigint; blockNumber: bigint };

/** Average USDC per LINK of a finished swap, from exact amounts. */
export function swapPrice(swap: Pick<Swap, "tokenIn" | "amountInRaw">, amountOutRaw: bigint): string | null {
  const [usdcBack, linkBack] = swap.tokenIn === "LINK" ? [amountOutRaw, 0n] : [0n, amountOutRaw];
  return averagePrice({ sellToken: swap.tokenIn, amountInRaw: swap.amountInRaw }, usdcBack, linkBack);
}

const swapName = (swap: Pick<Swap, "id" | "kind">) =>
  swap.kind === "stop" ? `Stop-loss #${swap.id}` : `Swap #${swap.id}`;
const direction = (swap: Pick<Swap, "tokenIn">) => (swap.tokenIn === "LINK" ? "falls" : "rises");

export function swapCardText(swap: Swap, now: PoolNow, maxFeePerGas: bigint, impactBps: number | null): string {
  const sell = tokenAmount(swap.tokenIn, swap.amountInRaw);
  const atLeast = tokenAmount(swap.tokenOut, swap.minOutRaw);
  const priceNow = md.field("Price now", priceText(usdcPerLink(now.sqrtPriceX96)));
  const gas = md.field("Gas", networkFeeText(SWAP_GAS, maxFeePerGas));
  const footer = md.footer(swapName(swap), `approve within ${APPROVAL_WINDOW_MINUTES} minutes`);
  if (swap.kind === "market") {
    return md.paragraphs(
      md.title(ICON.swap, `Swap ${sell} for ${swap.tokenOut}`),
      md.lines(
        md.field("You get", `about ${tokenAmount(swap.tokenOut, swap.quotedOutRaw)}`),
        md.field("At least", `${atLeast}, or nothing is sold`),
        priceNow,
        gas,
      ),
      md.details(
        impactBps !== null && `Price impact: ${formatBps(impactBps)}%, including the 0.05% pool fee`,
        `Max slippage: ${formatBps(swap.slippageBps)}%`,
        `Quote from the Uniswap quoter at block ${now.blockNumber}`,
        "Gas covers the token approval, if needed, and the swap.",
      ),
      footer,
    );
  }
  return md.paragraphs(
    md.title(ICON.stop, `Stop-loss: sell ${sell} if LINK ${direction(swap)} to ${swap.triggerPrice ?? "?"} USDC`),
    md.lines(
      md.field("You get at least", atLeast),
      priceNow,
      md.field("Armed until", formatUtcTime(swap.expiresAt)),
      gas,
    ),
    md.quote(
      `When LINK reaches ${swap.triggerPrice ?? "?"}, Perch sells from your wallet without asking again. ` +
        `If the pool can't pay at least ${atLeast}, nothing is sold. You can revoke it any time.`,
    ),
    md.details(
      `At least = ${swap.triggerPrice ?? "?"} USDC per LINK minus up to ${formatBps(swap.slippageBps)}% slippage`,
      `Price read at block ${now.blockNumber}`,
    ),
    footer,
  );
}

export function swapResultText(swap: Swap, result: SwapResult): string {
  const name = swapName(swap);
  if (result.status === "failed") return md.paragraphs(md.title(ICON.problem, `${name} did not run`), result.message);
  if (result.status === "uncertain") {
    return md.paragraphs(md.title(ICON.waiting, `${name} is not confirmed yet`), result.message);
  }
  const price = swapPrice(swap, result.amountOutRaw);
  return md.paragraphs(
    md.title(ICON.done, `${name} done`),
    md.lines(
      md.field("Sold", tokenAmount(swap.tokenIn, swap.amountInRaw)),
      md.field("Got", tokenAmount(swap.tokenOut, result.amountOutRaw)),
      price && md.field("Average price", priceText(price)),
    ),
    txLink("View on Etherscan", result.hash),
  );
}

export function stopTriggeredText(swap: Swap, priceNow: string): string {
  return md.paragraphs(
    md.title(ICON.stop, `Stop-loss #${swap.id} triggered`),
    md.lines(md.field("Price now", priceText(priceNow)), md.field("Your trigger", priceText(swap.triggerPrice ?? "?"))),
    `Selling ${tokenAmount(swap.tokenIn, swap.amountInRaw)} now.`,
  );
}

export const stopArmedText = (swap: Swap) =>
  md.paragraphs(
    md.title(ICON.stop, `Stop-loss #${swap.id} is armed`),
    `I'll sell ${tokenAmount(swap.tokenIn, swap.amountInRaw)} if LINK ${direction(swap)} to ${swap.triggerPrice ?? "?"} USDC.`,
    md.footer(`Armed until ${formatUtcTime(swap.expiresAt)}`),
  );

export const stopExpiredText = (swap: Swap) =>
  md.paragraphs(md.title(ICON.waiting, `Stop-loss #${swap.id} expired`), "It never triggered. Nothing was sold.");
