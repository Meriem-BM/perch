import type { Address, PublicClient } from "viem";

import { revertReason } from "./errors.ts";

type SimulateArgs = Parameters<PublicClient["simulateContract"]>[0];

export type RevertCheck = { reverted: boolean; reason: string };

/** Simulates a contract call from `from`. Nothing is signed or sent. */
export async function simulateFrom(
  client: PublicClient,
  from: Address,
  call: Omit<SimulateArgs, "account">,
): Promise<RevertCheck> {
  try {
    await client.simulateContract({ ...call, account: from } as SimulateArgs);
    return { reverted: false, reason: "simulation succeeded" };
  } catch (error) {
    return { reverted: true, reason: revertReason(error) };
  }
}
