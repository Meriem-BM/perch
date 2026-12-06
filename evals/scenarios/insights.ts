import { usdcPerLinkToRatio } from "@perch/services/orders";
import { sqrtPriceX96OfRatio } from "@perch/uniswap";

import {
  calls,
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
