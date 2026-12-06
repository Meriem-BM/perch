// Confirmation cards: code-rendered order and swap texts with buttons, sent when the agent asks for one.

import type { Card } from "@perch/agent";
import type { Conversation } from "@perch/channels";
import { untilAborted } from "@perch/common";
import { closeConfirmationText, type Order, orderButton, planCardText, strategyFor } from "@perch/services/orders";
import { priceImpactBps, type Swap, swapButton, swapCardText } from "@perch/services/swaps";
import { readPosition, readTestPool } from "@perch/uniswap";

import { BUTTON } from "./copy.ts";
import { say } from "./respond.ts";
import type { BotDeps } from "./types.ts";

export function sendCard(deps: BotDeps, to: Conversation, card: Card, signal: AbortSignal): Promise<void> {
  switch (card.kind) {
    case "plan":
      return sendPlanCard(deps, to, card.order, signal);
    case "close":
      return sendCloseCard(deps, to, card.order, signal);
    case "swap":
      return sendSwapCard(deps, to, card.swap, signal);
  }
}

export async function sendSwapCard(deps: BotDeps, to: Conversation, swap: Swap, signal: AbortSignal): Promise<void> {
  const [pool, fees] = await untilAborted(signal, () =>
    Promise.all([readTestPool(deps.client), deps.client.estimateFeesPerGas()]),
  );
  if (!pool) throw new Error("test pool unreadable");
  signal.throwIfAborted();
  // Price impact of the quote against the spot price now.
  const impact =
    swap.kind === "market" ? priceImpactBps(swap.tokenIn, swap.amountInRaw, swap.quotedOutRaw, pool) : null;
  await say(deps, to, swapCardText(swap, pool, fees.maxFeePerGas, impact), [
    swapButton("approve", BUTTON.approve, swap),
    swapButton("cancel", BUTTON.cancel, swap),
  ]);
}

export async function sendPlanCard(deps: BotDeps, to: Conversation, order: Order, signal: AbortSignal): Promise<void> {
  const [pool, fees] = await untilAborted(signal, () =>
    Promise.all([readTestPool(deps.client), deps.client.estimateFeesPerGas()]),
  );
  if (!pool) throw new Error("test pool unreadable");
  signal.throwIfAborted();
  await say(deps, to, planCardText(order, pool, fees.maxFeePerGas), [
    orderButton("approve", BUTTON.approve, order),
    orderButton("cancel", BUTTON.cancel, order),
  ]);
}

export async function sendCloseCard(deps: BotDeps, to: Conversation, order: Order, signal: AbortSignal): Promise<void> {
  const tokenId = order.tokenId;
  const pool = await untilAborted(signal, () => readTestPool(deps.client));
  if (!pool || tokenId === null) throw new Error("order or pool unreadable");
  const { liquidity } = await untilAborted(signal, () => readPosition(deps.client, tokenId, pool.blockNumber));
  signal.throwIfAborted();
  await say(deps, to, closeConfirmationText(order, strategyFor(order).fill(order, pool, liquidity)), [
    orderButton("close", BUTTON.closeOrder, order),
    orderButton("dismiss", BUTTON.keepOpen, order),
  ]);
}
