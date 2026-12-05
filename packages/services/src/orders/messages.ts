// User-facing order texts, rendered by code from stored plans and chain reads. The model never
// writes these.

import { formatEther } from "viem";

import { txUrl } from "@perch/chain";
import { type AppPage, type Button, md } from "@perch/channels";
import { formatBps, formatUtcTime, truncateDecimals } from "@perch/common";

import { APPROVAL_WINDOW_MINUTES } from "../plans/index.ts";
import { LP_PLACE_GAS, PLACE_GAS } from "./constants.ts";
import { averagePrice, rangePrices, usdcPerLink } from "./pricing.ts";
import { counterToken, formatToken, tokenAmount } from "./tokens.ts";
import type { CloseReason, Fill, Order, PlaceResult } from "./types.ts";

type Range = Pick<Order, "sellToken" | "tickLower" | "tickUpper">;
type PoolNow = { sqrtPriceX96: bigint; blockNumber: bigint };

/** Message icons, one meaning each. */
export const ICON = {
  limit: "🎯",
  liquidity: "💧",
  swap: "🔁",
  stop: "🛡",
  done: "✅",
  waiting: "⏳",
  problem: "⚠️",
  update: "📈",
} as const;

/** "up to about 0.0004 ETH", or "under 0.00001 ETH" when Sepolia gas rounds to nothing. */
export function networkFeeText(gas: bigint, maxFeePerGas: bigint): string {
  const fee = truncateDecimals(formatEther(gas * maxFeePerGas), 5);
  return fee === "0" ? "under 0.00001 ETH" : `up to about ${fee} ETH`;
}

/** Opens the mini app at a page; channels without one drop the button. */
export const appButton = (app: AppPage, label = "📊 Open dashboard"): Button => ({ label, app });

/** A labelled Etherscan link for a transaction. */
export const txLink = (label: string, hash: string) => md.link(label, txUrl(hash));

export const priceText = (price: string) => `${price} USDC per LINK`;

const approveFooter = (name: string) => md.footer(name, `approve within ${APPROVAL_WINDOW_MINUTES} minutes`);

export function fillRule(order: Range): string {
  const [low, high] = rangePrices(order);
  return order.sellToken === "LINK"
    ? `Fills as LINK rises from ${low} to ${high} USDC. Fully filled above ${high}.`
    : `Fills as LINK falls from ${high} to ${low} USDC. Fully filled below ${low}.`;
}

/** The card's short form of the fill rule. */
function fillsText(order: Range): string {
  const [low, high] = rangePrices(order);
  return order.sellToken === "LINK"
    ? `as LINK rises from ${low} to ${high} USDC`
    : `as LINK falls from ${high} to ${low} USDC`;
}

function orderTitle(order: Pick<Order, "sellToken" | "amountInRaw" | "targetPrice">): string {
  const target = order.targetPrice ?? "?";
  return order.sellToken === "LINK"
    ? `Sell ${tokenAmount("LINK", order.amountInRaw)} at ${target} USDC`
    : `Buy LINK with ${tokenAmount("USDC", order.amountInRaw)} at ${target} USDC`;
}

export function planCardText(order: Order, now: PoolNow, maxFeePerGas: bigint): string {
  if (order.strategy === "liquidity") return lpPlanCardText(order, now, maxFeePerGas);
  const buy = counterToken(order.sellToken);
  const [low, high] = rangePrices(order);
  return md.paragraphs(
    md.title(ICON.limit, orderTitle(order)),
    md.lines(
      md.field("You get", `about ${tokenAmount(buy, order.expectedOutRaw)}, plus trading fees`),
      md.field("Fills", fillsText(order)),
      md.field("Price now", priceText(usdcPerLink(now.sqrtPriceX96))),
      md.field("Open for", `${order.hours} hours after you approve`),
      md.field("Gas", networkFeeText(PLACE_GAS, maxFeePerGas)),
    ),
    md.quote(
      "If the price turns back before the order fills, the converted part converts back too. " +
        "Perch watches it and closes it once it is filled.",
    ),
    md.details(
      `Range: ${low} to ${high} USDC per LINK`,
      `Price read at block ${now.blockNumber}`,
      "Gas covers the token approval, if needed, and placing the order.",
    ),
    approveFooter(`Plan #${order.id}`),
  );
}

export function closeConfirmationText(order: Pick<Order, "id" | "sellToken" | "strategy">, fill: Fill): string {
  const buy = counterToken(order.sellToken);
  const back = `about ${tokenAmount(order.sellToken, fill.sellLeft)} + ${tokenAmount(buy, fill.bought)}`;
  if (order.strategy === "liquidity") {
    return md.paragraphs(
      md.title(ICON.liquidity, `Close LP position #${order.id}?`),
      md.field("You get back", `${back}, plus the fees it earned`),
    );
  }
  return md.paragraphs(
    md.title(ICON.limit, `Close order #${order.id}?`),
    md.lines(md.field("Filled", `${formatBps(fill.fillBps)}%`), md.field("You get back", `${back}, plus any fees`)),
  );
}

export function placementText(order: Pick<Order, "id">, result: PlaceResult, expiresAt: Date | null): string {
  if (result.status === "failed") {
    return md.paragraphs(md.title(ICON.problem, `Order #${order.id} was not placed`), result.message);
  }
  if (result.status === "uncertain") {
    return md.paragraphs(md.title(ICON.waiting, `Order #${order.id} is not confirmed yet`), result.message);
  }
  const links = [
    ...result.approveHashes.map((hash, index) =>
      txLink(result.approveHashes.length > 1 ? `Approval ${index + 1}` : "Approval", hash),
    ),
    txLink("Order", result.mintHash),
  ];
  return md.paragraphs(
    md.title(ICON.done, `Order #${order.id} is live`),
    md.lines(expiresAt && md.field("Open until", formatUtcTime(expiresAt)), 'Ask me "how is my order?" any time.'),
    md.lines(`View on Etherscan: ${links.join(" · ")}`, md.italic(`Uniswap position #${result.tokenId}`)),
  );
}

const CLOSE_REASON_TEXT: Record<CloseReason, string> = {
  filled: "filled",
  expired: "closed at its time limit",
  user: "closed",
};

export type ReceiptAmounts = { principal0: bigint; principal1: bigint; fees0: bigint; fees1: bigint };

/** The close receipt. The average price is exact integer math on the received amounts. */
export function receiptText(
  order: Pick<Order, "id" | "sellToken" | "closeReason" | "amountInRaw" | "strategy">,
  amounts: ReceiptAmounts,
  hashes: { decrease: string; collect: string },
): string {
  const why = order.closeReason ? CLOSE_REASON_TEXT[order.closeReason] : CLOSE_REASON_TEXT.user;
  const name = order.strategy === "liquidity" ? `LP position #${order.id}` : `Order #${order.id}`;
  const received = [
    amounts.principal0 > 0n ? tokenAmount("USDC", amounts.principal0) : null,
    amounts.principal1 > 0n ? tokenAmount("LINK", amounts.principal1) : null,
  ].filter((part) => part !== null);
  const average = order.strategy === "range_limit" ? averagePrice(order, amounts.principal0, amounts.principal1) : null;
  return md.paragraphs(
    md.title(ICON.done, `${name} ${why}`),
    md.lines(
      md.field("Back in your wallet", received.join(" + ") || "nothing"),
      average && md.field("Average price", priceText(average)),
      md.field(
        "Fees earned",
        `${formatToken("USDC", amounts.fees0)} USDC + ${formatToken("LINK", amounts.fees1)} LINK`,
      ),
    ),
    `View on Etherscan: ${txLink("Withdraw", hashes.decrease)} · ${txLink("Collect", hashes.collect)}`,
  );
}

export const reopenedText = (order: Pick<Order, "id">, fillBps: number) =>
  md.paragraphs(
    md.title(ICON.update, `Order #${order.id} is still open`),
    `The price moved back before I could close it. It is ${formatBps(fillBps)}% filled now, and I keep watching.`,
  );

export const closeFailedText = (order: Pick<Order, "id">, why: string) =>
  md.paragraphs(
    md.title(ICON.problem, `Order #${order.id} could not be closed`),
    "The position is still in your wallet, safe. This needs a manual look.",
    md.details(`Reason: ${why}`),
  );

export const expiryPromptText = (order: Pick<Order, "id">, fillBps: number, price: string) =>
  md.paragraphs(
    md.title(ICON.waiting, `Order #${order.id} reached its time limit`),
    md.lines(md.field("Filled", `${formatBps(fillBps)}%`), md.field("Price now", priceText(price))),
    "Close it now and take what converted, or keep it open 24 hours more?",
  );

// LP positions

/** The LP plan card: both deposits, the range, and what happens when the price leaves it. */
export function lpPlanCardText(order: Order, now: PoolNow, maxFeePerGas: bigint): string {
  const [low, high] = rangePrices(order);
  const paired = counterToken(order.sellToken);
  return md.paragraphs(
    md.title(ICON.liquidity, `Provide liquidity from ${low} to ${high} USDC`),
    md.lines(
      md.field(
        "Deposit",
        `${tokenAmount(order.sellToken, order.amountInRaw)} + up to ${tokenAmount(paired, order.pairedAmountRaw ?? 0n)}`,
      ),
      md.field("Earns", "0.05% of every trade while LINK stays in the range"),
      md.field("Price now", priceText(usdcPerLink(now.sqrtPriceX96))),
      md.field("Open for", `${order.hours} hours, then I ask you`),
      md.field("Gas", networkFeeText(LP_PLACE_GAS, maxFeePerGas)),
    ),
    md.quote(
      `Above ${high}, the position turns all USDC. Below ${low}, all LINK. Outside the range it earns nothing. ` +
        "I tell you when it leaves or comes back, and you can close it any time.",
    ),
    md.details(`Price read at block ${now.blockNumber}`, "Gas covers approving both tokens and opening the position."),
    approveFooter(`Plan #${order.id}`),
  );
}

export const lpOutOfRangeText = (order: Pick<Order, "id" | "tickLower" | "tickUpper">, _bps: number, price: string) => {
  const [low, high] = rangePrices(order);
  return md.paragraphs(
    md.title(ICON.liquidity, `LP position #${order.id} left its range`),
    md.lines(md.field("Price now", priceText(price)), md.field("Your range", `${low} to ${high} USDC`)),
    "It holds one token now and earns no fees until the price comes back. I keep watching.",
  );
};

export const lpBackInRangeText = (order: Pick<Order, "id">, _bps: number, price: string) =>
  md.paragraphs(
    md.title(ICON.liquidity, `LP position #${order.id} is back in range`),
    `${md.field("Price now", priceText(price))}\nIt is earning fees again.`,
  );

export const lpExpiryPromptText = (order: Pick<Order, "id">, price: string) =>
  md.paragraphs(
    md.title(ICON.waiting, `LP position #${order.id} reached its time limit`),
    md.field("Price now", priceText(price)),
    "Close it now and take both tokens plus fees, or keep it open 24 hours more?",
  );
