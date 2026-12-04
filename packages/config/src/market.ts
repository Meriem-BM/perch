import { ConfigError } from "@perch/common";
import { DEFAULT_MARKET, isMarketId, MARKET_IDS, type MarketId, MARKETS } from "@perch/contracts";

import { type Env, optional } from "./env.ts";

/** MARKET picks a market from @perch/contracts (default sepolia-usdc-link). */
export function marketConfig(env: Env = process.env): (typeof MARKETS)[MarketId] {
  const id = optional(env, "MARKET", DEFAULT_MARKET);
  if (!isMarketId(id)) {
    throw new ConfigError(`MARKET must be one of: ${MARKET_IDS.join(", ")}`);
  }
  return MARKETS[id];
}
