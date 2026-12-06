// Short progress updates on meaningful changes only: started, half, and a reversal after half.

import { md } from "@perch/channels";
import { formatBps } from "@perch/common";

import { HALF_FILL_BPS, REVERSAL_BPS } from "./constants.ts";
import { ICON, priceText } from "./messages.ts";
import type { NoticeState, Order } from "./types.ts";

/** An update and the notice state it leaves the order in. */
export type Notice = {
  /** Logged as the order event. */
  event: string;
  state: NoticeState;
  text: (order: Order, bps: number, price: string) => string;
  /** True when the card alone doesn't say what it means for the user, so the agent follows up. */
  explain: boolean;
};

const STARTED: Notice = {
  event: "started",
  state: "started",
  explain: false,
  text: (order, bps, price) =>
    md.paragraphs(
      md.title(ICON.update, `Order #${order.id} started filling`),
      md.lines(md.field("Filled", `${formatBps(bps)}%`), md.field("Price now", priceText(price))),
    ),
};
const HALF: Notice = {
  event: "half",
  state: "half",
  explain: false,
  text: (order, bps, price) =>
    md.paragraphs(
      md.title(ICON.update, `Order #${order.id} is ${formatBps(bps)}% filled`),
      md.field("Price now", priceText(price)),
    ),
};
const REVERSED: Notice = {
  event: "reversed",
  state: "reversed",
  explain: true,
  text: (order, bps, price) =>
    md.paragraphs(
      md.title(ICON.update, `Order #${order.id}: the price turned back`),
      md.lines(md.field("Filled", `${formatBps(bps)}% now`), md.field("Price now", priceText(price))),
      "If it keeps moving back, the converted part converts back too. I keep watching.",
    ),
};

export function nextNotice(order: Pick<Order, "notified">, bps: number): Notice | null {
  switch (order.notified) {
    case "none":
      return bps >= HALF_FILL_BPS ? HALF : bps > 0 ? STARTED : null;
    case "started":
      return bps >= HALF_FILL_BPS ? HALF : null;
    case "half":
      return bps < REVERSAL_BPS ? REVERSED : null;
    case "reversed":
      return bps >= HALF_FILL_BPS ? HALF : null;
    case "out_of_range": // liquidity positions only
      return null;
  }
}
