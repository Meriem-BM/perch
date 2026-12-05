import { isUniqueViolation } from "@perch/common";
import type { Db } from "@perch/db";

import { claimRefusal } from "../plans/index.ts";
import { approveSwapProposal, getSwap } from "./repository.ts";
import type { Swap, SwapClaim } from "./types.ts";

const REFUSAL = { noun: "swap", expired: "This quote expired. Ask me again for a fresh one." };

/**
 * Atomically turns a swap proposal into an approved swap, bound to the exact plan (hash prefix in
 * the button), the user who pressed it, and the approval window.
 */
export async function claimSwapApproval(db: Db, userId: bigint, id: bigint, hashPrefix: string): Promise<SwapClaim> {
  let swap: Swap | null;
  try {
    swap = await approveSwapProposal(db, userId, id, hashPrefix);
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { ok: false, message: "You already have a stop-loss armed. Revoke it first to set a new one." };
    }
    throw error;
  }
  if (swap) return { ok: true, swap };
  return { ok: false, message: claimRefusal(await getSwap(db, id), userId, hashPrefix, REFUSAL) };
}
