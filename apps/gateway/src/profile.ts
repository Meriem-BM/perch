// What Telegram shows about Perch before anyone writes to it: the "/" menu and the descriptions.

import type { BotProfile } from "@perch/channel-telegram";

export const PERCH_PROFILE: BotProfile = {
  commands: [
    { command: "start", description: "Create your wallet and get free test tokens" },
    { command: "wallet", description: "Your address and balances" },
    { command: "status", description: "Which Perch worker serves you, found through perch.eth" },
    { command: "testprice", description: "Move the test pool's price, e.g. /testprice 16.05" },
    { command: "link", description: "Connect another chat account" },
    { command: "help", description: "What you can ask Perch" },
  ],
  description:
    "Set your trade on Uniswap and stop watching the chart. Tell Perch what to trade and when, check the card, " +
    "tap Approve, and Perch does it when the price gets there.\n\nSepolia testnet only: your wallet comes with " +
    "free test tokens. Press Start to try it.",
  shortDescription: "Set your trade on Uniswap. Perch watches the price and does it for you. Sepolia testnet.",
};
