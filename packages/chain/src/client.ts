import { createPublicClient, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

import { chainConfig } from "@perch/config";

export function publicClient(rpcUrl: string = chainConfig().rpcUrl): PublicClient {
  // cacheTime 0: always read the latest block number (status reads right after a swap).
  return createPublicClient({
    chain: sepolia,
    cacheTime: 0,
    transport: http(rpcUrl, { timeout: 20_000, retryCount: 2 }),
  });
}

export type { PublicClient };
