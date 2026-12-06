// Button presses are handled by code only. The model is never involved in approving, placing,
// closing or swapping. Every press is checked against the owner and the plan it was shown with.

import { md } from "@perch/channels";
import { EXTENSION_HOURS } from "@perch/common";
import {
  appButton,
  cancelProposal,
  claimApproval,
  closeOrder,
  type DecodedOrderAction,
  decodeOrderAction,
  extendExpiry,
  getOrder,
  ICON,
  type Order,
} from "@perch/services/orders";
import { decodeSwapAction } from "@perch/services/swaps";

import { TEXT } from "./copy.ts";
import { placeAndDescribe } from "./placement.ts";
import { say } from "./respond.ts";
import { handleSwapButton } from "./swap-buttons.ts";
import type { BotDeps, ButtonPress } from "./types.ts";

export async function handleButton(deps: BotDeps, press: ButtonPress): Promise<void> {
  const swapAction = decodeSwapAction(press.data);
  if (swapAction) return handleSwapButton(deps, press, swapAction);
  const decoded = decodeOrderAction(press.data);
  if (!decoded) return say(deps, press, TEXT.unknownButton);
  switch (decoded.action) {
    case "approve":
      return approve(deps, press, decoded);
    case "cancel":
      return cancel(deps, press, decoded);
    case "close":
    case "keep":
    case "dismiss":
      return onOpenOrder(deps, press, decoded);
  }
}

async function approve(
  deps: BotDeps,
  press: ButtonPress,
  { id: orderId, hashPrefix }: DecodedOrderAction,
): Promise<void> {
  const claim = await claimApproval(deps.db, press.userId, orderId, hashPrefix);
  if (!claim.ok) return say(deps, press, claim.message);
  await say(
    deps,
    press,
    md.lines(
      md.title(ICON.waiting, `Placing order #${orderId}`),
      "Token approval if needed, then the order. About a minute.",
    ),
  );
  await say(deps, press, await placeAndDescribe(deps, claim.order), [appButton("position")]);
}

async function cancel(
  deps: BotDeps,
  press: ButtonPress,
  { id: orderId, hashPrefix }: DecodedOrderAction,
): Promise<void> {
  const cancelled = await cancelProposal(deps.db, press.userId, orderId, hashPrefix);
  await say(
    deps,
    press,
    cancelled ? md.lines(md.bold(`Plan #${orderId} cancelled`), "Nothing was placed.") : TEXT.nothingToCancel,
  );
}

async function onOpenOrder(deps: BotDeps, press: ButtonPress, decoded: DecodedOrderAction): Promise<void> {
  const order = await ownedOrder(deps, press.userId, decoded);
  if (!order) return say(deps, press, TEXT.notYourOrder);
  if (decoded.action === "dismiss") return say(deps, press, `Kept open. Order #${order.id} stays as it is.`);
  if (decoded.action === "keep") return keepOpen(deps, press, order);

  // Pressing Close is the user's approval for closing, bound to this order and plan.
  await say(
    deps,
    press,
    md.lines(
      md.title(ICON.waiting, `Closing order #${order.id}`),
      "Removing the position, then collecting everything to your wallet. About a minute.",
    ),
  );
  const result = await closeOrder(deps, order.id, "user");
  if (result === "skipped") return say(deps, press, `Order #${order.id} is ${order.status}, nothing to close.`);
  if (result === "retry" || result === "uncertain") {
    return say(
      deps,
      press,
      md.lines(
        md.title(ICON.waiting, `Order #${order.id}: close not confirmed yet`),
        "I'll finish it from the chain and send you the receipt.",
      ),
    );
  }
  // closed, reopened, or failed: the outcome message is already in the outbox.
}

async function keepOpen(deps: BotDeps, press: ButtonPress, order: Order): Promise<void> {
  const extended = await extendExpiry(deps.db, order.id, EXTENSION_HOURS);
  await say(
    deps,
    press,
    extended
      ? `Order #${order.id} stays open ${EXTENSION_HOURS} hours more.`
      : `Order #${order.id} is ${order.status}.`,
  );
}

/** The order, if it belongs to this user and matches the plan the button was made for. */
async function ownedOrder(
  deps: BotDeps,
  userId: bigint,
  { id: orderId, hashPrefix }: DecodedOrderAction,
): Promise<Order | null> {
  const order = await getOrder(deps.db, orderId);
  return order?.userId === userId && order.planHash.startsWith(hashPrefix) ? order : null;
}
