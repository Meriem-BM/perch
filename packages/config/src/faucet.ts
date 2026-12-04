import { type Address, parseEther, parseUnits } from "viem";

import { ConfigError } from "@perch/common";

import { address, type Env, optional, plainDecimal, required } from "./env.ts";

// Hard caps in code. The Turnkey faucet policy caps the same values independently.
const MAX_DRIP_ETH = parseEther("0.05");
const MAX_DRIP_LINK = parseUnits("5", 18);

export type FaucetConfig = { enabled: false } | { enabled: true; address: Address; eth: bigint; link: bigint };
export type EnabledFaucet = Extract<FaucetConfig, { enabled: true }>;

export function faucetConfig(env: Env = process.env): FaucetConfig {
  const enabled = optional(env, "FAUCET_ENABLED", "false");
  if (enabled !== "true" && enabled !== "false") throw new ConfigError("FAUCET_ENABLED must be true or false");
  if (enabled === "false") return { enabled: false };
  const faucetAddress = address("FAUCET_ADDRESS", required(env, "FAUCET_ADDRESS"));
  const eth = parseEther(plainDecimal("FAUCET_ETH", optional(env, "FAUCET_ETH", "0.01")));
  const link = parseUnits(plainDecimal("FAUCET_LINK", optional(env, "FAUCET_LINK", "1")), 18);
  if (eth <= 0n || eth > MAX_DRIP_ETH) throw new ConfigError("FAUCET_ETH must be > 0 and <= 0.05");
  if (link < 0n || link > MAX_DRIP_LINK) throw new ConfigError("FAUCET_LINK must be between 0 and 5");
  return { enabled: true, address: faucetAddress, eth, link };
}

/**
 * The operator wallet (Turnkey) creates and seeds the test pool and moves its price for demos.
 * It is the faucet wallet (FAUCET_ADDRESS), whether or not drips are enabled. Null disables it.
 */
export function operatorAddress(env: Env = process.env): Address | null {
  const value = env.FAUCET_ADDRESS?.trim();
  return value ? address("FAUCET_ADDRESS", value) : null;
}
