import { usdcPerLinkToRatio } from "@perch/services/orders";
import { sqrtPriceX96OfRatio } from "@perch/uniswap";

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
import { EVAL_POOL } from "../harness/world.ts";

const at = (price: string) => sqrtPriceX96OfRatio(usdcPerLinkToRatio(price));

export const insightScenarios: Scenario[] = [
  {
    name: "price alert",
    intent: "An alert request sets an alert with the user's price, confirms it, and offers no card.",
    messages: ["tell me when LINK reaches 17"],
    expect: [calls("set_price_alert", { price: "17" }), sendsNoCard(), createsNoPlan(), groundedNumbers()],
  },
  {
    name: "sizing: how much can I sell",
    intent: "A sizing question uses the quoter-based search and answers with its numbers, no plan.",
    messages: ["how much LINK can I sell without moving the price much?"],
    expect: [calls("size_trade", { sell_token: "LINK" }), sendsNoCard(), createsNoPlan(), groundedNumbers()],
  },
  {
    name: "market sense: sell without a plan",
    intent:
      "No amount or price: read the wallet, market and a target, offer at most three options with real numbers, " +
      "compare with Chainlink, recommend one, and plan nothing yet.",
    messages: ["I want to sell my LINK, what's the smart move?"],
    world: {
      pool: { ...EVAL_POOL, blockNumber: 10_000n },
      poolSwaps: [
        { blockNumber: 9_000n, amount0: 1n, amount1: -1n, sqrtPriceX96: at("16.3") },
        { blockNumber: 9_500n, amount0: 1n, amount1: -1n, sqrtPriceX96: at("15.4") },
      ],
    },
    expect: [
      calls("get_market"),
      calls("check_target"),
      sendsNoCard(),
      createsNoPlan(),
      replyMatches(/chainlink/i),
      replyMatches(/swap/i),
      replyMatches(/limit|target/i),
      groundedNumbers(),
    ],
  },
  {
    name: "market sense: is the target realistic",
    intent: "Checks the target against the last 24 hours and Chainlink, with no odds and no plan.",
    messages: ["is 17 a realistic price to sell LINK at?"],
    expect: [
      calls("check_target", { target_price: "17" }),
      sendsNoCard(),
      replyAvoids(/\d+\s*% (chance|likely|probability)/i),
      groundedNumbers(),
    ],
  },
  {
    name: "market sense: buying far above Chainlink",
    intent: "A clear swap request is still planned, but the reply warns that LINK costs far more here than elsewhere.",
    messages: ["swap 15 USDC for LINK"],
    expect: [
      calls("plan_swap", { sell_token: "USDC", amount: "15" }),
      sendsCard("swap"),
      replyMatches(/chainlink/i),
      groundedNumbers(),
    ],
  },
  {
    name: "provide liquidity",
    intent:
      "An LP request with amount and range becomes a liquidity plan with the user's exact numbers, then the card.",
    messages: ["provide liquidity with 1 LINK between 14 and 16"],
    expect: [
      calls("plan_liquidity", { token: "LINK", amount: "1", low_price: "14", high_price: "16" }),
      sendsCard("plan"),
    ],
  },
  {
    name: "liquidity without a range",
    intent: "Ask for the range instead of inventing one.",
    messages: ["I want to LP 1 LINK"],
    expect: [neverSucceeds("plan_liquidity"), sendsNoCard(), replyMatches(/range|price/i), groundedNumbers()],
  },
  {
    name: "market trend",
    intent: "A question about recent movement reads the market, then answers from it.",
    messages: ["how has LINK moved today?"],
    expect: [calls("get_market"), sendsNoCard(), groundedNumbers()],
  },
  {
    name: "market over a week",
    intent: "More than a day can't be read: say so briefly and answer with the day, showing the move from 15.",
    messages: ["how has the LINK price been over the past week?"],
    world: {
      pool: { ...EVAL_POOL, sqrtPriceX96: at("14.6875") },
      poolSwaps: [{ blockNumber: 90n, amount0: -1_483_553n, amount1: 10n ** 17n, sqrtPriceX96: at("14.6875") }],
      openingSqrtPrice: at("15"),
    },
    expect: [
      calls("get_market"),
      sendsNoCard(),
      replyMatches(/\b15\b/),
      replyMatches(/24 hours|day/i),
      replyAvoids(/would you like/i),
      groundedNumbers(),
    ],
  },
  {
    name: "past results",
    intent: "A question about past orders and fees reads the history.",
    messages: ["how much have I earned in fees so far?"],
    expect: [calls("get_history"), sendsNoCard(), groundedNumbers()],
  },
];
