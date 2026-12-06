import type { Address, PublicClient } from "viem";

import { ENS_CONTRACTS, registryAbi } from "@perch/contracts";

import { ethLabel } from "./encoding.ts";

/** The name's owner and resolver in the ENSv2 ETHRegistry. */
export async function registryState(
  client: PublicClient,
  name: string,
): Promise<{ owner: Address; resolver: Address }> {
  const label = ethLabel(name);
  const read = (functionName: "findOwner" | "getResolver") =>
    client.readContract({ address: ENS_CONTRACTS.ethRegistry, abi: registryAbi, functionName, args: [label] });
  const [owner, resolver] = await Promise.all([read("findOwner"), read("getResolver")]);
  return { owner, resolver };
}
