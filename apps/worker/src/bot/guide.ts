// Nudges that walk a new user through the demo: a first order once the test funds arrive, then
// the /testprice that fills it. Prices are read from the pool and only shape the suggestions.

import { md } from "@perch/channels";
import { type Order, rangePrices } from "@perch/services/orders";
import { MAX_MOVE_PERCENT } from "@perch/services/price-mover";

/** A first sell the faucet's 1 LINK covers. */
const FIRST_ORDER_LINK = "0.25";
/** How far past a range edge the suggested /testprice goes, so the order fills completely. */
const PAST_EDGE = 0.002;
/** One suggested move stays just inside /testprice's limit. */
const STEP = (Number(MAX_MOVE_PERCENT) - 1) / 100;

const cents = (price: number, round: (x: number) => number) => (round(price * 100) / 100).toFixed(2);

/** A sell target about 4% above the price, rounded up to the next half: easy to type. */
export function firstTarget(price: number): string {
  const target = Math.ceil(price * 1.04 * 2) / 2;
  return Number.isInteger(target) ? String(target) : target.toFixed(1);
}

export function firstOrderText(price: number, canMovePrice: boolean): string {
  return md.paragraphs(
    md.title("👉", "Try your first order"),
    md.lines(
      `1. Send ${md.code(`sell ${FIRST_ORDER_LINK} LINK if it reaches ${firstTarget(price)}`)}`,
      "2. Check the card, then tap Approve.",
      canMovePrice && "3. I'll tell you which /testprice fills it, so you can watch it happen.",
    ),
    md.italic("Or ask in your own words. /help has more ideas."),
  );
}

/**
 * The /testprice that fills a range order completely: just past the far edge of its range. If that
 * is further than one move may go, two moves.
 */
export function fillHint(order: Pick<Order, "sellToken" | "tickLower" | "tickUpper">, price: number): string {
  const [low, high] = rangePrices(order);
  const rising = order.sellToken === "LINK";
  const target = rising
    ? cents(Number(high) * (1 + PAST_EDGE), Math.ceil)
    : cents(Number(low) * (1 - PAST_EDGE), Math.floor);
  const command = (to: string) => md.code(`/testprice ${to}`);
  if (Math.abs(Number(target) / price - 1) <= STEP) {
    return `Want to see it fill now? Send ${command(target)} to move the test pool past ${rising ? high : low} USDC.`;
  }
  const step = rising ? cents(price * (1 + STEP), Math.floor) : cents(price * (1 - STEP), Math.ceil);
  return `Want to see it fill now? The test price moves up to ${MAX_MOVE_PERCENT}% at a time: send ${command(step)}, then ${command(target)} two minutes later.`;
}
