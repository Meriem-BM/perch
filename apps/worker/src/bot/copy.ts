// Fixed bot texts (commands, buttons, confirmations). Order texts live in orders/messages.ts.

import { md } from "@perch/channels";
import { ICON } from "@perch/services/orders";

export const HELP = md.paragraphs(
  md.title("🪶", "Perch"),
  "I trade on Uniswap for you (Sepolia testnet) and watch your orders, so you don't have to.",
  md.lines(
    md.bold("Just tell me what you want:"),
    `${ICON.swap} "swap 0.2 LINK for USDC"`,
    `${ICON.limit} "sell 0.25 LINK if it reaches 16"`,
    `${ICON.stop} "sell 0.1 LINK if it drops to 14"`,
    `${ICON.liquidity} "provide liquidity with 0.2 LINK between 14 and 16" (after a swap, it takes some USDC too)`,
    `🔔 "tell me when LINK reaches 17"`,
    `🧭 "I want to sell my LINK, what's the smart move?" or "how much can I sell?"`,
    `📊 "how is LINK doing today?" or "how did my trades do?"`,
  ),
  "Every trade shows you a card first. Nothing happens until you tap Approve.",
  md.lines(
    md.bold("Commands"),
    "/start creates your wallet",
    "/wallet shows your address and balances",
    "/status shows which Perch worker serves you, found through perch.eth",
    "/link connects another chat account",
    "/testprice 16.05 moves the test pool's price, so you can watch an order fill",
  ),
);

export const TEXT = {
  needStart: "Send /start first to create your wallet.",
  noWallet: "You don't have a wallet yet. Send /start to create one.",
  walletCreated: md.lines(
    md.title(ICON.done, "Your Perch wallet is ready"),
    "A Sepolia testnet wallet. Its key is held by Turnkey, never by Perch.",
  ),
  walletExisting: md.title("👋", "Welcome back"),
  fundManually: "To fund it: Sepolia ETH from any Sepolia faucet, LINK from faucets.chain.link.",
  dripFailed:
    "The test-funds transfer did not complete. I recorded it and will check the chain before trying again. Send /start to retry.",
  testPriceDisabled: "Test price moves are not set up on this server.",
  testPriceCooldown: (seconds: number) =>
    `The test pool is shared, so price moves are spaced out. You can move it again in ${seconds} seconds.`,
  faucetDailyLimit:
    "Today's test funds are used up. Send /start again tomorrow, or fund the wallet yourself: Sepolia ETH from any Sepolia faucet, LINK from faucets.chain.link.",
  slowDown: "You're sending messages faster than I can answer. Give me a minute, then try again.",
  testPriceUsage: md.lines(
    md.bold("Usage: /testprice 16.05"),
    "Moves the test pool's LINK price (in USDC) with a real swap from Perch's operator wallet.",
  ),
  handlerError: "Something went wrong on my side. Please try again in a moment.",
  unknownButton: "That button is no longer valid.",
  notYourOrder: "This order is not yours.",
  nothingToCancel: "Nothing to cancel: that plan is no longer waiting for approval.",
} as const;

export const BUTTON = {
  approve: "Approve",
  cancel: "Cancel",
  closeOrder: "Close order",
  keepOpen: "Keep it open",
} as const;
