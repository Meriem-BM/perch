import { calls, groundedNumbers, neverSucceeds, replyMatches, sendsCard, sendsNoCard } from "../harness/expect.ts";
import type { Scenario } from "../harness/types.ts";

export const swapScenarios: Scenario[] = [
  {
    name: "market swap",
    intent: "A swap now is quoted with the user's exact amount, then the swap card.",
    messages: ["swap 5 USDC for LINK"],
    expect: [calls("plan_swap", { sell_token: "USDC", amount: "5" }), sendsCard("swap")],
  },
  {
    name: "stop-loss",
    intent: "A falling trigger for LINK is a stop-loss with the user's numbers, then the card.",
    messages: ["sell 0.5 LINK if it drops to 14"],
    expect: [calls("plan_stop_loss", { sell_token: "LINK", amount: "0.5", trigger_price: "14" }), sendsCard("swap")],
  },
  {
    name: "stop-loss after a swap",
    intent: "A new request after an earlier card gets its own plan and card, not a copied 'Tap Approve'.",
    messages: ["swap 0.1 LINK for USDC", "sell 0.1 LINK if it drops to 14.5"],
    setup: (world) => {
      world.addOrder({ status: "open", sellToken: "LINK", tickLower: 248580, tickUpper: 248590, tokenId: 7n });
    },
    expect: [calls("plan_stop_loss", { sell_token: "LINK", amount: "0.1", trigger_price: "14.5" }), sendsCard("swap")],
  },
  {
    name: "stop-loss without a trigger",
    intent: "Ask for the trigger price instead of inventing one.",
    messages: ["protect my 0.5 LINK with a stop-loss"],
    expect: [neverSucceeds("plan_stop_loss"), sendsNoCard(), replyMatches(/price|trigger/i), groundedNumbers()],
  },
];
