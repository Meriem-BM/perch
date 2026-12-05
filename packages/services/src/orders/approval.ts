import { isUniqueViolation } from "@perch/common";
import type { Db } from "@perch/db";

import { claimRefusal } from "../plans/index.ts";
import { approveProposal, getOrder } from "./repository.ts";
import type { ClaimResult } from "./types.ts";

const REFUSAL = { noun: "plan", expired: "This plan expired. Ask me again for a fresh plan at the current price." };

/**
 * Atomically turns a proposal into an approved order, bound to the exact plan (hash prefix in the
 * button), the user who pressed it, and the approval window.
 */
export async function claimApproval(db: Db, userId: bigint, orderId: bigint, hashPrefix: string): Promise<ClaimResult> {
  let approved: boolean;
  try {
    approved = await approveProposal(db, userId, orderId, hashPrefix);
  } catch (error) {
    if (isUniqueViolation(error))
      return { ok: false, message: "You already have an active order. Perch handles one order at a time." };
    throw error;
  }
  const order = await getOrder(db, orderId);
  if (approved && order) return { ok: true, order };
  return { ok: false, message: claimRefusal(order, userId, hashPrefix, REFUSAL) };
}
