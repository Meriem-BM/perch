import { ConfigError } from "@perch/common";

import { type Env, isLoopbackHttp, optional, url } from "./env.ts";

export type ChainConfig = { rpcUrl: string };

export function chainConfig(env: Env = process.env): ChainConfig {
  const rpcUrl = url(
    "SEPOLIA_RPC_URL",
    optional(env, "SEPOLIA_RPC_URL", "https://ethereum-sepolia-rpc.publicnode.com"),
    ["https:", "http:"],
  );
  if (rpcUrl.startsWith("http:") && !isLoopbackHttp(rpcUrl)) {
    throw new ConfigError("SEPOLIA_RPC_URL must be https unless it is a local fork");
  }
  return { rpcUrl };
}
