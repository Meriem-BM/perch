// Protocol constants for the active market (@perch/contracts markets.ts). Shapes kept stable for the order logic.

import { ACTIVE_MARKET } from "@perch/contracts";

const { base, quote, uniswap, pool } = ACTIVE_MARKET;

export const UNISWAP = uniswap;

const token = (t: { address: `0x${string}`; symbol: string; decimals: number }) =>
  ({ address: t.address, symbol: t.symbol, decimals: t.decimals }) as const;

/** The order logic names the tokens; the market supplies them. */
export const TOKENS = {
  USDC: { ...token(quote), symbol: quote.symbol },
  LINK: { ...token(base), symbol: base.symbol },
} as const;

export type TokenSymbol = keyof typeof TOKENS;
export type Token = (typeof TOKENS)[TokenSymbol];

// Uniswap orders a pool's tokens by address. The order logic assumes USDC is token0.
if (BigInt(quote.address) >= BigInt(base.address)) throw new Error(`${ACTIVE_MARKET.id}: quote token must be token0`);

/** Perch's test pool: USDC/LINK at 0.05% (tick spacing 10). Created by `pnpm pool:create`. */
export const TEST_POOL = {
  token0: TOKENS.USDC,
  token1: TOKENS.LINK,
  fee: pool.fee,
  tickSpacing: pool.tickSpacing,
} as const;

/** ERC-20 balance storage slots, for test forks (anvil_setStorageAt). */
export const BALANCE_SLOT = { LINK: base.balanceSlot, USDC: quote.balanceSlot } as const;
