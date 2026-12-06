// The markets Perch knows. Adding one is a new entry here; the order logic still speaks in
// USDC and LINK, so a market with other tokens also needs that generalized (see ARCHITECTURE.md).

import type { Address } from "viem";

import { SEPOLIA_CHAIN_ID } from "./chains.ts";

export type MarketToken = {
  address: Address;
  symbol: string;
  decimals: number;
  /** The ERC-20 balance storage slot, for test forks (anvil_setStorageAt). */
  balanceSlot: bigint;
};

/** Everything chain- and pool-specific about one place Perch trades. Pure data. */
export type Market = {
  id: string;
  chain: { id: number; name: string };
  uniswap: { factory: Address; positionManager: Address; swapRouter02: Address; quoterV2: Address };
  /** The token people sell or buy. */
  base: MarketToken;
  /** The token prices are quoted in. */
  quote: MarketToken;
  pool: { fee: number; tickSpacing: number };
  /** An outside price for the base token (a Chainlink feed in USD), to compare the pool with. */
  reference: { feed: Address; decimals: number; label: string };
};

/**
 * Ethereum Sepolia, USDC/LINK at 0.05%. Addresses verified 2026-12-03 against the Uniswap v3
 * deployments page and on chain (NPM.factory, NPM.WETH9 and SwapRouter02.factory all agree).
 * Faucets: USDC at faucet.circle.com, LINK at faucets.chain.link.
 */
export const SEPOLIA_USDC_LINK = {
  id: "sepolia-usdc-link",
  chain: { id: SEPOLIA_CHAIN_ID, name: "Sepolia" },
  uniswap: {
    factory: "0x0227628f3F023bb0B980b67D528571c95c6DaC1c",
    positionManager: "0x1238536071E1c677A632429e3655c799b22cDA52",
    swapRouter02: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
    // QuoterV2: read-only quotes (simulated swaps). Verified 2026-12-05: factory() matches.
    quoterV2: "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3",
  },
  base: { address: "0x779877A7B0D9E8603169DdbD7836e478b4624789", symbol: "LINK", decimals: 18, balanceSlot: 0n },
  quote: { address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", symbol: "USDC", decimals: 6, balanceSlot: 9n },
  pool: { fee: 500, tickSpacing: 10 },
  // Chainlink LINK/USD on Sepolia. Verified 2026-12-06 on chain: description() "LINK / USD", 8 decimals.
  reference: { feed: "0xc59E3633BAAC79493d908e63626716e204A45EdF", decimals: 8, label: "Chainlink LINK/USD" },
} as const satisfies Market;

export const MARKETS = { [SEPOLIA_USDC_LINK.id]: SEPOLIA_USDC_LINK } as const satisfies Record<string, Market>;

export type MarketId = keyof typeof MARKETS;
export const MARKET_IDS = Object.keys(MARKETS) as MarketId[];
export const DEFAULT_MARKET: MarketId = SEPOLIA_USDC_LINK.id;

export function isMarketId(id: string): id is MarketId {
  return Object.hasOwn(MARKETS, id);
}

/** The market this build trades. One today; MARKET selects among MARKETS once there are more. */
export const ACTIVE_MARKET = SEPOLIA_USDC_LINK;
