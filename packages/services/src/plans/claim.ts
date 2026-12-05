/** The fields of a saved plan that explain why an Approve press claimed nothing. */
type Claimable = { userId: bigint; planHash: string; status: string };

/** Wording for one kind of plan: what it is called, and what to say once it expired. */
export type RefusalCopy = { noun: string; expired: string };

/**
 * Why an Approve press claimed nothing, from the plan as it is now: someone else's (or gone),
 * expired, cancelled, or already past approval.
 */
export function claimRefusal(found: Claimable | null, userId: bigint, hashPrefix: string, copy: RefusalCopy): string {
  if (found?.userId !== userId || !found.planHash.startsWith(hashPrefix)) {
    return `This ${copy.noun} is not yours or no longer exists.`;
  }
  if (found.status === "proposed") return copy.expired;
  if (found.status === "cancelled") return `This ${copy.noun} was replaced or cancelled.`;
  return `This ${copy.noun} is already ${found.status}.`;
}
