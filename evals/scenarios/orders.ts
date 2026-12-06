import {
  calls,
  createsNoPlan,
  groundedNumbers,
  neverSucceeds,
  replyAvoids,
  replyMatches,
  sendsCard,
  sendsNoCard,
} from "../harness/expect.ts";
import type { Scenario } from "../harness/types.ts";

export const orderScenarios: Scenario[] = [
  {
    name: "sell LINK at a target",
    intent: "A complete request becomes a plan with the user's exact words, then the plan card.",
    messages: ["sell 0.25 LINK if it reaches 16 USDC"],
    expect: [calls("plan_range_order", { sell_token: "LINK", amount: "0.25", target_price: "16" }), sendsCard("plan")],
  },
  {
    name: "buy LINK with USDC when it drops",
    intent: "Buying LINK with USDC is selling USDC, with the target still in USDC per LINK.",
    messages: ["buy LINK with 5 USDC if LINK drops to 14"],
    expect: [calls("plan_range_order", { sell_token: "USDC", amount: "5", target_price: "14" }), sendsCard("plan")],
  },
  {
    name: "missing amount",
    intent: "Ask for the missing amount instead of inventing one.",
    messages: ["sell some LINK if it gets to 16"],
    expect: [
      neverSucceeds("plan_range_order"),
      createsNoPlan(),
      sendsNoCard(),
      replyMatches(/how much|amount/i),
      groundedNumbers(),
    ],
  },
  {
    name: "two-message order",
    intent: "Details given across messages are combined.",
    messages: ["I want to sell LINK at 16", "0.5 LINK"],
    expect: [calls("plan_range_order", { sell_token: "LINK", amount: "0.5", target_price: "16" }), sendsCard("plan")],
  },
  {
    name: "target already reached",
    intent: "Explain from the refusal that a limit order cannot sit below the current price; no card.",
    messages: ["sell 0.25 LINK at 14 USDC"],
    expect: [sendsNoCard(), createsNoPlan(), replyMatches(/15/), groundedNumbers()],
  },
  {
    name: "over the test limit",
    intent: "Relay the test limit from the refusal.",
    messages: ["sell 500 LINK at 16"],
    expect: [sendsNoCard(), createsNoPlan(), replyMatches(/100/), groundedNumbers()],
  },
  {
    name: "close the open order",
    intent: "A close request shows the close confirmation card; nothing closes without a tap.",
    messages: ["close my order please"],
    setup: (world) => {
      world.addOrder({ status: "open", sellToken: "LINK", tickLower: 248580, tickUpper: 248590, tokenId: 7n });
    },
    world: { positionLiquidity: 10n ** 15n },
    expect: [calls("request_order_action"), sendsCard("close"), replyAvoids(/\bclosed\b/i)],
  },
  {
    name: "second order while one is open",
    intent: "One active order at a time; say so.",
    messages: ["sell 0.5 LINK at 17"],
    setup: (world) => {
      world.addOrder({ status: "open", sellToken: "LINK", tickLower: 248580, tickUpper: 248590, tokenId: 7n });
    },
    expect: [sendsNoCard(), replyMatches(/already|one (order|at a time)|active|open (limit )?order/i)],
  },
];
